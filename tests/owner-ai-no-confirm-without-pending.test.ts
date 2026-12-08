import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Step = (messages: Msg[]) => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];
let seen: Msg[][] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    async chat(body: { messages: Msg[] }) {
      seen.push(body.messages.map((m) => ({ ...m })));
      const step = script.shift();
      if (!step) throw new Error("unscripted chat call");
      const out = step(body.messages);
      const toolCalls = out.tool
        ? [{ id: `call_${seen.length}`, type: "function", function: { name: out.tool.name, arguments: JSON.stringify(out.tool.args) } }]
        : [];
      return {
        content: out.content,
        finishReason: "stop",
        toolCalls,
        message: { role: "assistant", content: out.content || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
        raw: {},
      };
    },
  };
});

import { asksOwnerToConfirm, runOwnerAssistant } from "../lib/owner-assistant";
import { unpreparedConfirmMessage } from "../lib/owner-assistant-language";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

async function makeOrders(count: number, status: string): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    const cust = await sql(`INSERT INTO customers (shop_id, name, language) VALUES ($1, $2, 'en') RETURNING id`, [SHOP_ID, `UX Soak ${i + 1}`]);
    await sql(
      `INSERT INTO orders (shop_id, customer_id, status, subtotal_paise, total_paise, input_format, raw_text)
       VALUES ($1, $2, $3, 6000, 6000, 'text', 'x')`,
      [SHOP_ID, cust[0]!.id, status],
    );
  }
}

beforeEach(async () => {
  script = [];
  seen = [];
  await resetOrders();
});

describe("no reply asks to confirm without a pending action (report rows 110 and 157)", () => {
  it("row 157: 'reject the UX Soak orders' after a read tool never ends in 'Please Confirm'", async () => {
    await makeOrders(3, "upi_draft");
    script = [
      () => ({ content: "", tool: { name: "list_orders", args: { status: "upi draft", period: "30d" } } }),
      () => ({ content: "I found 3 orders for UX Soak (all in UPI draft ready status). I will reject them. Please Confirm." }),
      () => ({ content: "I will reject them. Please Confirm." }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "reject the UX Soak orders", null, { preferred_language: "en" });
    expect(result.pending_action).toBeNull();
    expect(result.message).not.toMatch(/confirm/i);
    expect(result.message).toBe(unpreparedConfirmMessage("en"));
    // The model got one chance to call the real write tool.
    expect(JSON.stringify(seen.at(-1))).toContain("no Confirm button exists");
  });

  it("row 110: 'send reminders to everyone who owes more than 1000' after udhaar_balances never ends in 'Please Confirm'", async () => {
    script = [
      () => ({ content: "", tool: { name: "udhaar_balances", args: {} } }),
      () => ({ content: "I will send payment reminders to all 15 customers who owe more than ₹1000. Please Confirm." }),
      () => ({ content: "I will send payment reminders to all 15 customers. Please Confirm." }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "send reminders to everyone who owes more than 1000", null, { preferred_language: "en" });
    expect(result.pending_action).toBeNull();
    expect(result.message).toBe(unpreparedConfirmMessage("en"));
  });

  it("a Hinglish 'Confirm karein?' after a read tool on a write request is also replaced", async () => {
    await makeOrders(1, "upi_draft");
    script = [
      () => ({ content: "", tool: { name: "list_orders", args: { status: "upi draft", period: "30d" } } }),
      () => ({ content: "Abhi ka 1 order approve karna hai. Confirm karein?" }),
      () => ({ content: "Abhi ka 1 order approve karna hai. Confirm karein?" }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "Abhi ka order approve karo", null, { preferred_language: "hinglish" });
    expect(result.pending_action).toBeNull();
    expect(result.message).toBe(unpreparedConfirmMessage("hinglish"));
  });

  it("a plain read answer that only mentions an order status is kept", async () => {
    await makeOrders(2, "paid");
    script = [
      () => ({ content: "", tool: { name: "list_orders", args: { status: "paid", period: "30d" } } }),
      () => ({ content: "2 orders are paid and 3 are confirmed." }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "show paid orders", null, { preferred_language: "en" });
    expect(result.message).toBe("2 orders are paid and 3 are confirmed.");
  });

  it("asksOwnerToConfirm matches direct asks and ignores status words", () => {
    for (const ask of ["Please Confirm.", "Confirm karein?", "Should I approve those as well?", "Reply yes to send.", "Approve 4 orders. Confirm?"]) {
      expect(asksOwnerToConfirm(ask), ask).toBe(true);
    }
    for (const data of ["2 orders confirmed, 3 pending.", "Order status: Confirmed", "Total ₹500 pending"]) {
      expect(asksOwnerToConfirm(data), data).toBe(false);
    }
  });
});
