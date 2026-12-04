import { beforeEach, describe, expect, it, vi } from "vitest";

const chat = vi.hoisted(() => vi.fn());

vi.mock("../lib/sie", () => {
  class SieAuthError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.name = "SieAuthError";
      this.status = status;
    }
  }
  class SieConfigError extends Error {
    constructor(message = "SIE_API_KEY is not set. Refusing to call SIE.") {
      super(message);
      this.name = "SieConfigError";
    }
  }
  return { chat, SieAuthError, SieConfigError };
});

import { composeReply, type ReplyFacts } from "../lib/agent/reply";
import { models } from "../lib/config/models";
import { SieAuthError } from "../lib/sie";

const payment: ReplyFacts = {
  language: "hinglish",
  purpose: "payment_choice",
  totalPaise: 1000,
  lines: [
    {
      rawPhrase: "biscuit",
      sku: "BISCUIT",
      name: "Parle-G",
      qty: 1,
      fulfilledQty: 1,
      pricePaise: 1000,
      lineTotalPaise: 1000,
      decision: "accept",
    },
  ],
};

const nameAsk: ReplyFacts = { ...payment, purpose: "needs_name", lines: [], totalPaise: 0 };

function safeGuard() {
  return { content: "Safety: Safe\nCategories: None", finishReason: "stop", raw: {} };
}

describe("composeReply skips the chat model", () => {
  beforeEach(() => {
    chat.mockReset();
  });

  it("sends the payment template after one short guard call", async () => {
    chat.mockResolvedValue(safeGuard());
    const reply = await composeReply(payment);
    expect(reply.sent.body).toBe(
      "1 Parle-G ₹10.00 each, line ₹10.00. Total ₹10.00. Counter pe doge ya UPI? Add/remove, qty change, OOS skip, ya \"uske jagah …\" substitute likh do.",
    );
    expect(reply.sent.blocked).toBe(false);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(chat.mock.calls[0][0].model).toBe(models.guard);
    expect(chat.mock.calls[0][1]).toEqual({ timeoutMs: 8000, retry: false });
  });

  it("asks for the name without the chat model", async () => {
    chat.mockResolvedValue(safeGuard());
    const reply = await composeReply(nameAsk);
    expect(reply.sent.body).toBe("Namaste! Order ke liye aapko kya naam se bulaun?");
    expect(reply.sent.blocked).toBe(false);
    expect(chat.mock.calls[0][0].model).toBe(models.guard);
  });

  it("keeps the template when the guard times out", async () => {
    chat.mockRejectedValue(new Error("SIE request timed out."));
    const reply = await composeReply(payment);
    expect(reply.sent.body).toContain("Counter pe doge ya UPI?");
    expect(reply.sent.blocked).toBe(false);
    expect(reply.sent.verdict.label).toBe("unavailable");
  });

  it("does not present an unsafe template as the cleared sentence", async () => {
    chat.mockResolvedValue({ content: "Safety: Unsafe\nCategories: Violent", finishReason: "stop", raw: {} });
    const reply = await composeReply(payment);
    expect(reply.blocked).toHaveLength(1);
    expect(reply.blocked[0].blocked).toBe(true);
    expect(reply.sent.blocked).toBe(false);
    expect(reply.sent.body).toContain("Total ₹10.00");
  });

  it("still refuses a missing guard key", async () => {
    chat.mockRejectedValue(new SieAuthError("bad key", 401));
    await expect(composeReply(payment)).rejects.toBeInstanceOf(SieAuthError);
  });
});
