import { beforeEach, describe, expect, it, vi } from "vitest";
import { paymentChoiceTtlMinutes } from "../lib/config/thresholds";
import { duplicatePhoneIds } from "../lib/customer-contact";
import { pathRequiresOwnerAuth } from "../lib/owner-auth";
import {
  availableOwnerActions,
  canOwnerAct,
  holdsStock,
  parseOwnerAction,
  paymentChoiceWait,
} from "../lib/rules/order-lifecycle";
import { describeHorizon, planReorder } from "../lib/rules/reorder";

describe("owner order transitions", () => {
  it("lets the owner mark a UPI draft or counter hold as paid", () => {
    expect(canOwnerAct("upi_draft", "mark_paid")).toBe(true);
    expect(canOwnerAct("held_for_counter", "mark_paid")).toBe(true);
    expect(canOwnerAct("awaiting_payment_choice", "mark_paid")).toBe(false);
    expect(canOwnerAct("paid", "mark_paid")).toBe(false);
  });

  it("does not allow cancelling a paid or already cancelled order", () => {
    expect(canOwnerAct("paid", "cancel")).toBe(false);
    expect(canOwnerAct("cancelled", "cancel")).toBe(false);
    expect(availableOwnerActions("awaiting_payment_choice")).toEqual(["put_on_credit", "cancel"]);
  });

  it("knows which statuses hold stock", () => {
    expect(holdsStock("held_for_counter")).toBe(true);
    expect(holdsStock("awaiting_payment_choice")).toBe(false);
  });

  it("parses only known actions", () => {
    expect(parseOwnerAction("mark_paid")).toBe("mark_paid");
    expect(parseOwnerAction("delete")).toBeNull();
  });

  it("protects the owner order routes", () => {
    expect(pathRequiresOwnerAuth("/api/owner/orders/abc", new URLSearchParams())).toBe(true);
    expect(pathRequiresOwnerAuth("/api/owner/orders/abc/message", new URLSearchParams())).toBe(true);
  });
});

describe("payment choice expiry", () => {
  const created = new Date("2025-01-01T10:00:00Z");
  const at = (minutes: number) => new Date(created.getTime() + minutes * 60000);

  it("reminds at half the TTL and expires at the TTL", () => {
    expect(paymentChoiceWait(created, at(10), 60, false)).toBe("fresh");
    expect(paymentChoiceWait(created, at(30), 60, false)).toBe("remind");
    expect(paymentChoiceWait(created, at(30), 60, true)).toBe("fresh");
    expect(paymentChoiceWait(created, at(60), 60, true)).toBe("expired");
  });

  it("reads the TTL from the environment with a safe default", () => {
    expect(paymentChoiceTtlMinutes({})).toBe(60);
    expect(paymentChoiceTtlMinutes({ PAYMENT_CHOICE_TTL_MINUTES: "90" })).toBe(90);
    expect(paymentChoiceTtlMinutes({ PAYMENT_CHOICE_TTL_MINUTES: "1" })).toBe(60);
    expect(paymentChoiceTtlMinutes({ PAYMENT_CHOICE_TTL_MINUTES: "abc" })).toBe(60);
  });
});

describe("reorder horizon wording", () => {
  it("shows vendor lead time and safety separately in the draft explanation", () => {
    const plan = planReorder({
      onHand: 4,
      dailyQty: Array.from({ length: 7 }, () => ({ qty: 2, isObserved: true })),
      leadTimeDays: 2,
      safetyDays: 5,
      unitPricePaise: 1000,
    });
    expect(describeHorizon(2, 5)).toBe("7 days (2 days vendor lead time plus 5 days safety)");
    expect(plan.explanation).toContain("below 7 days (2 days vendor lead time plus 5 days safety)");
  });
});

describe("duplicate customer phones", () => {
  it("flags rows that share a number across formats", () => {
    const ids = duplicatePhoneIds([
      { id: "a", phone: "9876543210" },
      { id: "b", phone: "+91 98765 43210" },
      { id: "c", phone: "9123456780" },
      { id: "d", phone: null },
    ]);
    expect([...ids].sort()).toEqual(["a", "b"]);
  });
});

const calls: Array<{ sql: string; params: unknown[] }> = [];
let orderStatus = "held_for_counter";

vi.mock("../lib/db", () => ({
  getPool: () => ({
    connect: async () => ({
      release: () => undefined,
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (/FROM orders WHERE id = \$1 FOR UPDATE/.test(sql)) {
          return {
            rows: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                shop_id: "22222222-2222-4222-8222-222222222222",
                status: orderStatus,
                language: "hinglish",
                customer_id: "33333333-3333-4333-8333-333333333333",
                chat_thread_id: "44444444-4444-4444-8444-444444444444",
              },
            ],
          };
        }
        if (/FROM order_lines/.test(sql)) return { rows: [{ product_id: "p1", qty: "3" }] };
        return { rows: [] };
      },
    }),
  }),
}));

describe("applyOwnerOrderAction", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  beforeEach(() => {
    calls.length = 0;
    orderStatus = "held_for_counter";
  });

  it("returns held stock through the ledger when the owner cancels", async () => {
    const { applyOwnerOrderAction } = await import("../lib/order-actions");
    const result = await applyOwnerOrderAction(id, "cancel");
    expect(result.status).toBe("cancelled");
    expect(calls.some((c) => /UPDATE products SET on_hand = on_hand \+/.test(c.sql))).toBe(true);
    expect(calls.some((c) => /INSERT INTO stock_ledger/.test(c.sql) && c.params.includes(3))).toBe(true);
    expect(calls.some((c) => /INSERT INTO messages/.test(c.sql))).toBe(true);
    expect(calls.at(-1)?.sql).toBe("COMMIT");
  });

  it("does not touch stock when cancelling an order stuck at Choose payment", async () => {
    orderStatus = "awaiting_payment_choice";
    const { applyOwnerOrderAction } = await import("../lib/order-actions");
    await applyOwnerOrderAction(id, "cancel");
    expect(calls.some((c) => /stock_ledger/.test(c.sql))).toBe(false);
  });

  it("marks a UPI draft paid and rolls back on an illegal move", async () => {
    const { applyOwnerOrderAction } = await import("../lib/order-actions");
    orderStatus = "upi_draft";
    expect((await applyOwnerOrderAction(id, "mark_paid")).status).toBe("paid");
    calls.length = 0;
    orderStatus = "paid";
    await expect(applyOwnerOrderAction(id, "mark_paid")).rejects.toThrow(/Cannot mark paid/);
    expect(calls.some((c) => c.sql === "ROLLBACK")).toBe(true);
  });
});
