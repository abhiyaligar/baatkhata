import { describe, expect, it } from "vitest";
import { READING_STATUS, openInboundStream, readInboundStream, takeSseEvents } from "../lib/inbound-stream";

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

  it("surfaces a failed read as an error", async () => {
    const response = openInboundStream(async () => {
      throw new Error("Could not read the list.");
    });
    await expect(readInboundStream(response, () => undefined)).rejects.toThrow("Could not read the list.");
  });
});
