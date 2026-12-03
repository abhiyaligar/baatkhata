import { describe, expect, it, vi } from "vitest";
import {
  ITEMS_STATUS,
  MATCHING_STATUS,
  READING_STATUS,
  REPLY_STATUS,
  STILL_READING_STATUS,
  openInboundStream,
  readInboundStream,
  takeSseEvents,
  withStatusTicks,
} from "../lib/inbound-stream";

describe("inbound stream", () => {
  it("keeps a partial frame until the blank line arrives", () => {
    const first = takeSseEvents('event: status\ndata: {"text":"Reading');
    expect(first.events).toEqual([]);
    const second = takeSseEvents(`${first.rest} the list…"}\n\n`);
    expect(second.events).toHaveLength(1);
    expect(second.events[0].event).toBe("status");
    expect(JSON.parse(second.events[0].data).text).toContain("Reading");
  });

  it("emits the reading status before the result is ready", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const response = openInboundStream(async () => {
      await gate;
      return { order_id: "abc", message: "Aapka naam kya hai?" };
    });
    let sawStatus = false;
    const pending = readInboundStream(response, (text) => {
      expect(text).toBe(READING_STATUS);
      sawStatus = true;
    });
    try {
      const deadline = Date.now() + 1000;
      while (!sawStatus && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(sawStatus).toBe(true);
    } finally {
      release();
    }
    await expect(pending).resolves.toEqual({ order_id: "abc", message: "Aapka naam kya hai?" });
  });

  it("forwards mid-work progress events from the worker", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const response = openInboundStream(async (emitStatus) => {
      emitStatus(ITEMS_STATUS);
      emitStatus(MATCHING_STATUS);
      emitStatus(REPLY_STATUS);
      await gate;
      return { order_id: "xyz", message: "ok" };
    });
    const seen: string[] = [];
    const pending = readInboundStream(response, (text) => {
      seen.push(text);
    });
    try {
      const deadline = Date.now() + 1000;
      while (seen.length < 4 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(seen).toEqual([READING_STATUS, ITEMS_STATUS, MATCHING_STATUS, REPLY_STATUS]);
    } finally {
      release();
    }
    await expect(pending).resolves.toEqual({ order_id: "xyz", message: "ok" });
  });

  it("surfaces a failed read as an error", async () => {
    const response = openInboundStream(async () => {
      throw new Error("Could not read the list.");
    });
    await expect(readInboundStream(response, () => undefined)).rejects.toThrow("Could not read the list.");
  });

  it("advances status ticks while work is still running", async () => {
    vi.useFakeTimers();
    try {
      const seen: string[] = [];
      const work = withStatusTicks(
        (text) => {
          seen.push(text);
        },
        [ITEMS_STATUS, STILL_READING_STATUS],
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 16_000));
          return "done";
        },
        8_000,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(seen).toEqual([ITEMS_STATUS]);
      await vi.advanceTimersByTimeAsync(8_000);
      expect(seen).toEqual([ITEMS_STATUS, STILL_READING_STATUS]);
      await vi.advanceTimersByTimeAsync(8_000);
      await expect(work).resolves.toBe("done");
      expect(seen.at(-1)).toBe(STILL_READING_STATUS);
    } finally {
      vi.useRealTimers();
    }
  });
});
