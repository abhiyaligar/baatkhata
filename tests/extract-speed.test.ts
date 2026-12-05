import { beforeEach, describe, expect, it, vi } from "vitest";

const chat = vi.hoisted(() => vi.fn());

vi.mock("../lib/sie", () => {
  class SieRequestError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.name = "SieRequestError";
      this.status = status;
    }
  }
  return { chat, SieRequestError };
});

import { EXTRACT_CALL, EXTRACT_INSTRUCTION, extractOrder } from "../lib/agent/extract";
import { ITEMS_STATUS, STILL_READING_STATUS } from "../lib/inbound-stream";
import { models } from "../lib/config/models";
import { SieRequestError } from "../lib/sie";

describe("extractOrder latency guards", () => {
  beforeEach(() => {
    chat.mockReset();
  });

  it("uses a short prompt, schema-only response_format, and a bounded timeout", async () => {
    chat.mockResolvedValue({
      content: JSON.stringify({
        customer_name: "chotu",
        lines: [{ phrase: "2 biscuits", gloss: "biscuits", qty: 2, unit: "pcs" }],
      }),
      finishReason: "stop",
      raw: {},
    });
    const statuses: string[] = [];
    const result = await extractOrder("chotu mere liye 2 biscuits kya hai", {
      onStatus: (text) => statuses.push(text),
    });
    expect(result.customer_name).toBe("chotu");
    expect(result.lines).toHaveLength(1);
    expect(statuses[0]).toBe(ITEMS_STATUS);
    expect(chat).toHaveBeenCalledTimes(1);
    const [body, options] = chat.mock.calls[0];
    expect(body.model).toBe(models.chat);
    expect(body.response_format.json_schema.schema.properties.lines.items.required).toContain("normalized");
    expect(body.messages[0].content).toBe(EXTRACT_INSTRUCTION);
    expect(body.messages[0].content.length).toBeLessThan(1300);
    expect(body.messages[0].content).not.toContain("Required JSON schema");
    expect(body.max_tokens).toBe(500);
    expect(body.response_format.json_schema.schema).toBeTruthy();
    expect(options).toEqual(EXTRACT_CALL);
    expect(EXTRACT_CALL.timeoutMs).toBeLessThanOrEqual(20_000);
    expect(EXTRACT_CALL.retry).toBe(false);
  });

  it("retries once after a timeout and keeps progress moving", async () => {
    chat
      .mockRejectedValueOnce(new SieRequestError("SIE request timed out.", 504))
      .mockResolvedValueOnce({
        content: JSON.stringify({
          customer_name: null,
          lines: [{ phrase: "1 colgate", gloss: "colgate", qty: 1, unit: "pcs" }],
        }),
        finishReason: "stop",
        raw: {},
      });
    const statuses: string[] = [];
    const result = await extractOrder("kya 1 colgate hai", { onStatus: (text) => statuses.push(text) });
    expect(result.lines[0]?.gloss).toBe("colgate");
    expect(chat).toHaveBeenCalledTimes(2);
    expect(statuses).toContain(ITEMS_STATUS);
    expect(statuses).toContain(STILL_READING_STATUS);
  });
});
