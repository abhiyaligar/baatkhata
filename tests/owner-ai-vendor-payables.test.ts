import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

import { CHAT_LANGUAGE_PREFERENCE_IDS } from "../lib/chat-language-preference";
import { OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import { OWNER_AI_DEFAULT_FAVORITES } from "../lib/owner-ai-favorites";
import { ownerLanguageSystemAddon } from "../lib/owner-assistant-language";
import { executeConfirmedAction } from "../lib/owner-assistant-ops";
import { OWNER_VENDOR_PAYABLES_TOOLS, VENDOR_PAYABLES_SYSTEM_ADDON, tryRunVendorPayablesTool } from "../lib/owner-assistant-vendor-payables";
import { checkReplyNumbers } from "../lib/owner-money-check";
import { addCredit } from "../lib/udhaar";
import { addBill, getBalance, recordPayment } from "../lib/vendor-payables";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

let counter = 0;
async function vendor(name: string): Promise<string> {
  counter += 1;
  const rows = await sql(`INSERT INTO suppliers (shop_id, name, phone, lead_time_days) VALUES ($1, $2, $3, 2) RETURNING id`, [
    SHOP_ID,
    name,
    `98765${String(10000 + counter)}`,
  ]);
  return String(rows[0]!.id);
}

async function run(name: string, args: Record<string, unknown> = {}) {
  const call = { id: "t", type: "function" as const, function: { name, arguments: JSON.stringify(args) } };
  const out = await tryRunVendorPayablesTool(SHOP_ID, call);
  if (!out) throw new Error(`not a tool: ${name}`);
  return { out: out as typeof out & { pending?: Parameters<typeof executeConfirmedAction>[1] | null }, json: JSON.parse(out.content) as Record<string, any> };
}

beforeEach(async () => {
  await resetOrders();
  // Vendors and their append-only ledger rows persist between tests, so tests rename old AIV vendors out of the way.
  await sql(`UPDATE suppliers SET name = 'old ' || id::text WHERE shop_id = $1 AND name LIKE 'AIV %'`, [SHOP_ID]);
});

describe("registry", () => {
  const names = ["vendor_dues", "vendor_account", "add_vendor_bill", "record_vendor_payment", "payables_vs_receivables"];

  it("lists all five tools as owner-only, so counter and customer sessions never get them", () => {
    const defined = OWNER_VENDOR_PAYABLES_TOOLS.map((t) => t.function.name);
    for (const name of names) {
      expect(defined).toContain(name);
      expect(OWNER_ONLY_TOOL_NAMES).toContain(name);
    }
  });

  it("has a Payables chip and triggers in all 11 languages", () => {
    expect(OWNER_AI_DEFAULT_FAVORITES.map((f) => f.label)).toContain("Payables");
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) {
      const addon = ownerLanguageSystemAddon(id);
      expect(addon, id).toContain("vendor_dues");
      expect(addon, id).toContain("record_vendor_payment");
    }
  });

  it("keeps model-only instructions out of replies", () => {
    expect(VENDOR_PAYABLES_SYSTEM_ADDON).not.toMatch(/—/);
  });
});

describe("reads", () => {
  it("vendor_dues lists balances, totals and filters", async () => {
    const a = await vendor("AIV Sharma Traders");
    const b = await vendor("AIV Gupta Foods");
    await addBill(SHOP_ID, a, 500_000, { dueDate: "2000-01-01" });
    await addBill(SHOP_ID, b, 120_050, { dueDate: "2999-01-01" });
    const all = await run("vendor_dues", { limit: 50 });
    const mine = (all.json.vendors as Array<{ name: string }>).filter((v) => v.name.startsWith("AIV "));
    expect(mine.map((v) => v.name)).toEqual(["AIV Sharma Traders", "AIV Gupta Foods"]);
    expect(all.json.total_payable_paise).toBeGreaterThanOrEqual(620_050);
    expect(all.json.summary_sentence).toContain("in total");
    const overdue = await run("vendor_dues", { overdue_only: true, limit: 50 });
    const names = (overdue.json.vendors as Array<{ name: string }>).map((v) => v.name);
    expect(names).toContain("AIV Sharma Traders");
    expect(names).not.toContain("AIV Gupta Foods");
    expect(overdue.json.summary_sentence).toMatch(/^\d+ vendors? (has|have) overdue bills: ₹[\d.]+ overdue \(₹[\d.]+ total owed to them\)\.$/);
    expect(overdue.json.summary_sentence).toContain(`₹${((overdue.json.total_overdue_paise as number) / 100).toFixed(2)} overdue`);
    expect(overdue.json.summary_sentence).toContain(`(₹${((overdue.json.total_payable_paise as number) / 100).toFixed(2)} total owed to them)`);
    const soon = await run("vendor_dues", { due_within_days: 7, limit: 50 });
    const soonNames = (soon.json.vendors as Array<{ name: string }>).map((v) => v.name);
    expect(soonNames).toContain("AIV Sharma Traders");
    expect(soonNames).not.toContain("AIV Gupta Foods");
  });

  it("vendor_account finds by fuzzy name and asks when ambiguous", async () => {
    const a = await vendor("AIV Sharma Traders");
    await vendor("AIV Sharma Dairy");
    await addBill(SHOP_ID, a, 300_000);
    const one = await run("vendor_account", { name: "AIV Sharma Traders" });
    expect(one.json.balance_paise).toBe(300_000);
    expect(one.json.entries[0].kind).toBe("bill");
    const many = await run("vendor_account", { name: "aiv sharma" });
    expect(many.json.ambiguous).toBe(true);
    expect(many.json.question).toContain("Which vendor");
    expect(String(many.json.summary_sentence)).not.toMatch(/ask the owner/i);
    const none = await run("vendor_account", { name: "zzzzqq" });
    expect(none.out.ok).toBe(false);
  });

  it("payables_vs_receivables compares vendor payables with udhaar", async () => {
    const v = await vendor("AIV Net Vendor");
    await addBill(SHOP_ID, v, 100_000);
    const rows = await sql(`INSERT INTO customers (shop_id, name, language) VALUES ($1, 'AIV Net Customer', 'hinglish') RETURNING id`, [SHOP_ID]);
    await addCredit(SHOP_ID, String(rows[0]!.id), 40_000);
    const { json } = await run("payables_vs_receivables");
    expect(json.net_receivable_paise).toBe(json.receivables_paise - json.payables_paise);
    expect(json.payables_paise).toBeGreaterThanOrEqual(100_000);
    expect(String(json.summary_sentence)).toContain("udhaar");
  });

  it("passes the reply number post-check", async () => {
    const a = await vendor("AIV Sharma Traders");
    await addBill(SHOP_ID, a, 50_000);
    const { out } = await run("vendor_account", { name: "AIV Sharma" });
    const results = [{ name: "vendor_account", content: out.content }];
    const good = "The shop owes AIV Sharma Traders ₹500.00.";
    expect(checkReplyNumbers(good, results)).toBe(good);
    expect(checkReplyNumbers("You owe ₹999.00.", results)).not.toBe("You owe ₹999.00.");
  });
});

describe("confirm-then-act writes", () => {
  it("add_vendor_bill writes nothing until confirmed", async () => {
    const id = await vendor("AIV Sharma Traders");
    const { out, json } = await run("add_vendor_bill", { vendor: "AIV Sharma", amount_rupees: 5000, bill_no: "B-77", credit_days: 15 });
    expect(json.needs_confirmation).toBe(true);
    expect(out.pending?.steps[0]?.tool).toBe("add_vendor_bill");
    expect(out.pending?.steps[0]?.args.amount_paise).toBe(500_000);
    expect(String(out.pending?.steps[0]?.args.due_date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(0);
    const done = await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(done.ok).toBe(true);
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(500_000);
  });

  it("add_vendor_bill rejects bad amounts, unknown or ambiguous vendors", async () => {
    await vendor("AIV Sharma Traders");
    await vendor("AIV Sharma Dairy");
    expect((await run("add_vendor_bill", { vendor: "AIV Sharma Traders", amount_rupees: 0 })).out.ok).toBe(false);
    expect((await run("add_vendor_bill", { vendor: "AIV Sharma Traders", amount_rupees: 10.005 })).out.ok).toBe(false);
    expect((await run("add_vendor_bill", { vendor: "Nobody Here", amount_rupees: 5 })).out.ok).toBe(false);
    expect((await run("add_vendor_bill", { vendor: "AIV Sharma Traders", amount_rupees: 5, due_date: "31-12-2026" })).out.ok).toBe(false);
    const amb = await run("add_vendor_bill", { vendor: "AIV Sharma", amount_rupees: 5 });
    expect(amb.json.ambiguous).toBe(true);
    expect(amb.out.pending ?? null).toBeNull();
  });

  it("record_vendor_payment needs a method, refuses overpay and writes only after confirm", async () => {
    const id = await vendor("AIV Sharma Traders");
    await addBill(SHOP_ID, id, 300_000);
    expect((await run("record_vendor_payment", { vendor: "AIV Sharma", amount_rupees: 100 })).out.ok).toBe(false);
    const over = await run("record_vendor_payment", { vendor: "AIV Sharma", amount_rupees: 5000, method: "upi" });
    expect(over.out.ok).toBe(false);
    expect(String(over.json.error)).toContain("₹3000.00");
    const { out, json } = await run("record_vendor_payment", { vendor: "AIV Sharma", amount_rupees: 1000, method: "upi", reference: "UTR1" });
    expect(json.needs_confirmation).toBe(true);
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(300_000);
    const done = await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(done.ok).toBe(true);
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(200_000);
  });

  it("allows paying more than owed only when the owner says it is an advance", async () => {
    const id = await vendor("AIV Sharma Traders");
    await addBill(SHOP_ID, id, 100_000);
    const adv = await run("record_vendor_payment", { vendor: "AIV Sharma", amount_rupees: 1500, method: "cash", advance: true });
    expect(adv.out.ok).toBe(true);
    expect(adv.out.pending?.steps[0]?.args.advance).toBe(true);
    const done = await executeConfirmedAction(SHOP_ID, adv.out.pending!);
    expect(done.ok).toBe(true);
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(-50_000);
  });

  it("a confirmed payment that became an overpay in the meantime is refused", async () => {
    const id = await vendor("AIV Sharma Traders");
    await addBill(SHOP_ID, id, 100_000);
    const { out } = await run("record_vendor_payment", { vendor: "AIV Sharma", amount_rupees: 800, method: "cash" });
    await recordPayment(SHOP_ID, id, 90_000, "cash");
    const done = await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(done.ok).toBe(false);
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(10_000);
  });
});
