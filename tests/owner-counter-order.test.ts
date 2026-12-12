/** Owner AI create_counter_order: proposes a sale, writes nothing until Confirm, then uses the Sell at counter save. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
const sendMail = vi.fn();
vi.mock("../lib/mail", async (orig) => ({ ...(await orig<Record<string, unknown>>()), sendMail: (m: unknown) => sendMail(m) }));

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Step = (messages: Msg[]) => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  const base = (await import("./helpers/transcript")).sieMock(actual);
  return {
    ...base,
    async chat() {
      const step = script.shift();
      if (!step) throw new Error("unscripted chat call");
      const out = step([]);
      const toolCalls = out.tool
        ? [{ id: `call_${script.length}`, type: "function", function: { name: out.tool.name, arguments: JSON.stringify(out.tool.args) } }]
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

import { OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import { CHAT_LANGUAGE_PREFERENCE_IDS } from "../lib/chat-language-preference";
import { ownerLanguageSystemAddon } from "../lib/owner-assistant-language";
import { OWNER_WRITE_TOOL_NAMES, runOwnerAssistant } from "../lib/owner-assistant";
import { OWNER_TOOL_PHRASES } from "../lib/owner-progress";
import { OWNER_BOT_COMMANDS } from "../lib/telegram-connect";
import { OWNER_TOOL_GROUPS } from "../lib/owner-ai-tools-catalogue";
import { createProduct } from "../lib/products";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const VENDOR = "22222222-2222-4222-8222-222222222222";
const RAVI = "+919876543210";

async function stock(sku: string): Promise<number> {
  return Number((await sql(`SELECT on_hand::float AS n FROM products WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, sku]))[0]!.n);
}
async function orderCount(): Promise<number> {
  return Number((await sql(`SELECT count(*)::int AS n FROM orders WHERE source = 'owner'`))[0]!.n);
}

const ravi = (payment: string, extra: Record<string, unknown> = {}) => ({
  customer_name: "Ravi",
  phone: "98765 43210",
  items: [
    { product: "PARLE-G", qty: 2 },
    { product: "ATTA-5KG", qty: 1 },
  ],
  payment,
  ...extra,
});

async function plan(args: Record<string, unknown>, text = "Ravi ko 2 Parle-G aur 1 Aashirvaad Atta 5kg becha") {
  script = [() => ({ content: "", tool: { name: "create_counter_order", args } }), () => ({ content: "Confirm to save." }), () => ({ content: "Confirm to save." })];
  return runOwnerAssistant(SHOP_ID, [], text, null, { preferred_language: "en" });
}
async function confirm(pending: unknown) {
  script = [() => ({ content: "Saved." })];
  return runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: pending as never });
}

beforeEach(async () => {
  script = [];
  sendMail.mockReset();
  sendMail.mockResolvedValue({ ok: true, provider: "resend", id: "m1" });
  await resetOrders();
  await sql(`DELETE FROM stock_ledger WHERE product_id IN (SELECT id FROM products WHERE sku IN ('PARLE-G', 'ATTA-5KG'))`);
  await sql(`DELETE FROM sales_daily WHERE product_id IN (SELECT id FROM products WHERE sku IN ('PARLE-G', 'ATTA-5KG'))`);
  await sql(`DELETE FROM stock_ledger WHERE product_id IN (SELECT id FROM products WHERE sku = 'PARLE-G-BIG')`);
  await sql(`DELETE FROM products WHERE sku IN ('PARLE-G', 'ATTA-5KG', 'PARLE-G-BIG')`);
  await sql(`DELETE FROM customers WHERE phone LIKE '%9876543210' OR phone LIKE '%9123456780' OR email = 'new@shop-mail.in'`);
  await createProduct(SHOP_ID, { sku: "PARLE-G", name: "Parle-G", unit: "pack", price_rupees: 20, on_hand: 20, safety_days: 3, supplier_id: VENDOR });
  await createProduct(SHOP_ID, { sku: "ATTA-5KG", name: "Aashirvaad Atta 5kg", unit: "pack", price_rupees: 250, on_hand: 10, safety_days: 3, supplier_id: VENDOR });
  await sql(`INSERT INTO customers (shop_id, name, phone, language) VALUES ($1, 'Ravi', $2, 'hinglish')`, [SHOP_ID, RAVI]);
});

describe("create_counter_order registration", () => {
  it("is an owner-only write with a catalogue entry, progress label, Telegram command and triggers in every language", () => {
    expect(OWNER_WRITE_TOOL_NAMES).toContain("create_counter_order");
    expect(OWNER_ONLY_TOOL_NAMES).toContain("create_counter_order");
    expect(OWNER_TOOL_PHRASES.create_counter_order).toBeTruthy();
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("sell");
    expect(OWNER_TOOL_GROUPS.flatMap((g: { tools: readonly string[] }) => g.tools)).toContain("create_counter_order");
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) expect(ownerLanguageSystemAddon(id), id).toContain("create_counter_order");
  });
});

describe("create_counter_order", () => {
  it("proposes the sale, writes nothing, and Confirm saves a paid owner order", async () => {
    const planned = await plan(ravi("paid_cash"), "Ravi ko 2 Parle-G aur 1 Aashirvaad Atta 5kg becha, cash diya");
    const action = planned.pending_action!;
    expect(action.tool).toBe("create_counter_order");
    expect(action.summary).toBe("Sell to Ravi (+91******3210): 2 × Parle-G ₹20.00, 1 × Aashirvaad Atta 5kg ₹250.00 · total ₹290.00 · Paid in cash");
    expect(await orderCount()).toBe(0);
    expect(await stock("PARLE-G")).toBe(20);
    expect(await sql(`SELECT 1 FROM stock_ledger WHERE reason = 'order_hold'`)).toHaveLength(0);
    expect(await sql(`SELECT 1 FROM action_log WHERE action = 'owner_counter_sale'`)).toHaveLength(0);

    const done = await confirm(action);
    expect(done.activity_lines?.join(" ")).toContain("Recorded the counter sale of ₹290.00");
    const order = (await sql(`SELECT source, status, total_paise::int AS t FROM orders WHERE source = 'owner'`))[0]!;
    expect(order).toEqual({ source: "owner", status: "paid", t: 29000 });
    expect(await stock("PARLE-G")).toBe(18);
    expect(await stock("ATTA-5KG")).toBe(9);
    expect(Number((await sql(`SELECT sum(qty)::float AS q FROM sales_daily WHERE product_id = (SELECT id FROM products WHERE sku = 'PARLE-G')`))[0]!.q)).toBe(2);
    expect(await sql(`SELECT 1 FROM customers WHERE phone = $1`, [RAVI])).toHaveLength(1);
  });

  it("cash on delivery is held for the counter", async () => {
    const planned = await plan(ravi("cash_on_delivery"));
    expect(planned.pending_action!.summary).toContain("Cash on delivery");
    await confirm(planned.pending_action);
    expect((await sql(`SELECT status FROM orders WHERE source = 'owner'`))[0]!.status).toBe("held_for_counter");
  });

  it("udhaar is on credit and adds a ledger credit", async () => {
    const planned = await plan(ravi("udhaar"));
    expect(planned.pending_action!.summary).toContain("On udhaar");
    expect(await sql(`SELECT 1 FROM customer_ledger WHERE kind = 'credit' AND created_by = 'owner'`)).toHaveLength(0);
    await confirm(planned.pending_action);
    expect((await sql(`SELECT status FROM orders WHERE source = 'owner'`))[0]!.status).toBe("on_credit");
    const ledger = await sql(`SELECT kind, sign, amount_paise::int AS a FROM customer_ledger WHERE kind = 'credit' AND created_by = 'owner'`);
    expect(ledger).toEqual([{ kind: "credit", sign: 1, a: 29000 }]);
  });

  it("UPI is paid and a price override is used", async () => {
    const planned = await plan({ ...ravi("paid_upi"), items: [{ product: "PARLE-G", qty: 3, unit_price_rupees: 15 }] });
    expect(planned.pending_action!.summary).toContain("3 × Parle-G ₹15.00 · total ₹45.00 · Paid by UPI");
    await confirm(planned.pending_action);
    expect((await sql(`SELECT status, pay_method, total_paise::int AS t FROM orders WHERE source = 'owner'`))[0]).toEqual({ status: "paid", pay_method: "upi", t: 4500 });
  });

  it("finds a saved customer by name when no phone is given", async () => {
    const planned = await plan({ ...ravi("paid_cash"), phone: undefined });
    expect(planned.pending_action!.summary).toContain("Sell to Ravi (+91******3210)");
  });

  it("asks when the payment method is missing and creates no plan", async () => {
    const planned = await plan({ ...ravi("paid_cash"), payment: undefined });
    expect(planned.pending_action).toBeNull();
    const { createCounterOrderTool } = await import("../lib/owner-assistant-counter-order");
    const result = await createCounterOrderTool(SHOP_ID, { ...ravi("paid_cash"), payment: "later" });
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/cash, pay by UPI, take it as cash on delivery, or is it udhaar/);
    expect(await orderCount()).toBe(0);
  });

  it("asks for a name and phone when neither is given, and for a phone for an unknown name", async () => {
    const { createCounterOrderTool } = await import("../lib/owner-assistant-counter-order");
    const none = await createCounterOrderTool(SHOP_ID, { ...ravi("paid_cash"), customer_name: undefined, phone: undefined });
    expect(none.ok).toBe(false);
    expect(none.summary).toMatch(/name and a phone/);
    const unknown = await createCounterOrderTool(SHOP_ID, { ...ravi("paid_cash"), customer_name: "Zubin Qwerty", phone: undefined });
    expect(unknown.ok).toBe(false);
    expect(unknown.summary).toMatch(/phone number/);
    const noName = await createCounterOrderTool(SHOP_ID, { ...ravi("paid_cash"), customer_name: undefined, phone: "9123456780" });
    expect(noName.ok).toBe(false);
    expect(noName.summary).toMatch(/name/);
  });

  it("says when stock is short at proposal, and again at Confirm if stock changed", async () => {
    const { createCounterOrderTool } = await import("../lib/owner-assistant-counter-order");
    const short = await createCounterOrderTool(SHOP_ID, { ...ravi("paid_cash"), items: [{ product: "ATTA-5KG", qty: 11 }] });
    expect(short.ok).toBe(false);
    expect(short.summary).toMatch(/Not enough stock for Aashirvaad Atta 5kg: 11 asked, 10 in stock/);

    const planned = await plan(ravi("paid_cash"));
    await sql(`UPDATE products SET on_hand = 0 WHERE sku = 'ATTA-5KG'`);
    const done = await confirm(planned.pending_action);
    expect(JSON.stringify(done)).toMatch(/Not enough stock for Aashirvaad Atta 5kg/);
    expect(await orderCount()).toBe(0);
    expect(await stock("PARLE-G")).toBe(20);
  });

  it("an existing customer matched by phone gets no welcome email; a new customer with an email gets one once", async () => {
    const existing = await plan(ravi("paid_cash", { email: "ravi@shop-mail.in" }));
    expect(existing.pending_action!.summary).toContain("already a customer");
    await confirm(existing.pending_action);
    expect(sendMail).not.toHaveBeenCalled();

    const fresh = await plan({ ...ravi("cash_on_delivery"), customer_name: "Meena", phone: "9123456780", email: "new@shop-mail.in" });
    expect(fresh.pending_action!.summary).toContain("Sell to Meena (+91******6780)");
    expect(fresh.pending_action!.summary).toContain("new customer and a welcome email goes to new@shop-mail.in");
    expect(sendMail).not.toHaveBeenCalled();
    await confirm(fresh.pending_action);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect((sendMail.mock.calls[0]![0] as { to: string }).to).toBe("new@shop-mail.in");

    const again = await plan({ ...ravi("paid_cash"), customer_name: "Meena", phone: "9123456780" });
    await confirm(again.pending_action);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("an ambiguous product asks which one and nothing is proposed", async () => {
    await createProduct(SHOP_ID, { sku: "PARLE-G-BIG", name: "Parle-G Big", unit: "pack", price_rupees: 40, on_hand: 5, safety_days: 3, supplier_id: VENDOR });
    const { createCounterOrderTool } = await import("../lib/owner-assistant-counter-order");
    const result = await createCounterOrderTool(SHOP_ID, { ...ravi("paid_cash"), items: [{ product: "parle", qty: 1 }] });
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/Several products match/);
    await sql(`DELETE FROM stock_ledger WHERE product_id IN (SELECT id FROM products WHERE sku = 'PARLE-G-BIG')`);
    await sql(`DELETE FROM products WHERE sku = 'PARLE-G-BIG'`);
  });
});
