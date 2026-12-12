import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
let signedIn = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));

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

import { readFileSync } from "node:fs";
import path from "node:path";
import { OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import { ownerLanguageSystemAddon } from "../lib/owner-assistant-language";
import { CHAT_LANGUAGE_PREFERENCE_IDS } from "../lib/chat-language-preference";
import { OWNER_WRITE_TOOL_NAMES, runOwnerAssistant } from "../lib/owner-assistant";
import { recordCounterPurchaseTool } from "../lib/owner-assistant-counter-purchase";
import { withExpenseSource } from "../lib/owner-assistant-expenses";
import { createCounterPurchase, parseCounterPurchaseBody, type CounterPurchaseInput } from "../lib/owner-counter-purchase";
import { pathRequiresOwnerAuth } from "../lib/owner-auth";
import { getBalance } from "../lib/vendor-payables";
import { OWNER_BOT_COMMANDS } from "../lib/telegram-connect";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const ROOT = path.join(__dirname, "..");
const VENDOR = "22222222-2222-4222-8222-222222222222"; // Sharma Wholesale
// Far apart names, so the fuzzy vendor match in the AI tool never takes one test vendor for another.
const FRESH_NAMES = ["Quillfeather Mart", "Zorbex Distributors", "Himalayan Grain Co", "Oldtown Kirana Supply", "Velvet Ocean Traders", "Pixel Basket", "Rustic Barrow Stores", "Nimbus Provisions", "Tangerine Hall", "Umber Lane Foods"];
let uniq = 0;
const freshName = () => FRESH_NAMES[uniq++ % FRESH_NAMES.length]!;

async function product(sku: string) {
  return (await sql(`SELECT id, on_hand::float AS on_hand, cost_paise, cost_is_placeholder FROM products WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, sku]))[0]!;
}
async function ledgerFor(vendorId: string) {
  return sql(`SELECT kind, sign, amount_paise, method, note FROM vendor_ledger WHERE vendor_id = $1 ORDER BY created_at, id`, [vendorId]);
}
const purchase = (over: Partial<CounterPurchaseInput> = {}): CounterPurchaseInput => ({
  vendorId: VENDOR,
  supplierName: "",
  addToVendorList: true,
  payment: "credit",
  lines: [{ sku: "BISC-MONACO", qty: 10, unitCostPaise: 2300 }],
  createdBy: "web",
  ...over,
});

beforeEach(async () => {
  signedIn = true;
  script = [];
  await resetOrders();
  await sql(`UPDATE products SET on_hand = 0 WHERE sku IN ('BISC-MONACO', 'BISC-KRACKJACK')`);
  await sql(`DELETE FROM stock_ledger WHERE product_id IN (SELECT id FROM products WHERE sku IN ('BISC-MONACO', 'BISC-KRACKJACK'))`);
  await sql(`DELETE FROM counter_purchases`);
});

describe("migration 038", () => {
  const migration = readFileSync(path.join(ROOT, "db/migrations/038_counter_purchases.sql"), "utf8");

  it("creates the purchase and item tables and allows the counter_purchase stock reason", async () => {
    const cols = await sql(`SELECT column_name FROM information_schema.columns WHERE table_name = 'counter_purchases'`);
    expect(cols.map((c) => c.column_name).sort()).toEqual(
      ["created_at", "created_by", "id", "payment", "shop_id", "supplier_name", "total_paise", "vendor_id", "vendor_ledger_ids"].sort(),
    );
    const items = await sql(`SELECT column_name FROM information_schema.columns WHERE table_name = 'counter_purchase_items'`);
    expect(items.map((c) => c.column_name)).toEqual(expect.arrayContaining(["purchase_id", "product_id", "qty", "unit_cost_paise", "line_total_paise"]));
    const p = await product("BISC-MONACO");
    await sql(`INSERT INTO stock_ledger (product_id, delta, reason) VALUES ($1, 0, 'counter_purchase')`, [p.id]);
    await expect(sql(`INSERT INTO stock_ledger (product_id, delta, reason) VALUES ($1, 0, 'nonsense')`, [p.id])).rejects.toThrow();
  });

  it("is idempotent and keeps the earlier reasons", async () => {
    const { database } = await import("./helpers/transcript");
    const db = await database();
    await db.exec(migration);
    await db.exec(migration);
    const p = await product("BISC-MONACO");
    for (const reason of ["order_hold", "seed", "delivery", "owner_adjust", "order_cancel"]) {
      await sql(`INSERT INTO stock_ledger (product_id, delta, reason) VALUES ($1, 0, $2)`, [p.id, reason]);
    }
  });

  it("refuses bad rows at the database", async () => {
    const insert = (payment: string, by: string, total: number) =>
      sql(`INSERT INTO counter_purchases (shop_id, supplier_name, payment, total_paise, created_by) VALUES ($1, 'X', $2, $3, $4)`, [SHOP_ID, payment, total, by]);
    await expect(insert("card", "web", 100)).rejects.toThrow();
    await expect(insert("cash", "robot", 100)).rejects.toThrow();
    await expect(insert("cash", "web", -1)).rejects.toThrow();
    await insert("upi", "telegram", 100);
  });
});

describe("createCounterPurchase", () => {
  it("credit: raises stock, sets the cost, writes stock_ledger and one vendor bill, so dues go up", async () => {
    const before = (await getBalance(SHOP_ID, VENDOR)).balance_paise;
    const done = await createCounterPurchase(SHOP_ID, purchase());
    expect(done.total_paise).toBe(23000);
    expect(done.vendor_balance_paise).toBe(before + 23000);
    expect((await getBalance(SHOP_ID, VENDOR)).balance_paise).toBe(before + 23000);
    const p = await product("BISC-MONACO");
    expect(p.on_hand).toBe(10);
    expect(p.cost_paise).toBe(2300);
    expect(p.cost_is_placeholder).toBe(false);
    const stock = await sql(`SELECT delta::float AS delta FROM stock_ledger WHERE reason = 'counter_purchase' AND product_id = $1`, [p.id]);
    expect(stock).toEqual([{ delta: 10 }]);
    const ledger = (await ledgerFor(VENDOR)).filter((row) => String(row.note) === `Counter purchase ${done.id}`);
    expect(ledger).toEqual([{ kind: "bill", sign: 1, amount_paise: 23000, method: null, note: `Counter purchase ${done.id}` }]);
    const saved = (await sql(`SELECT payment, total_paise::int AS total, vendor_id, created_by, vendor_ledger_ids FROM counter_purchases WHERE id = $1`, [done.id]))[0]!;
    expect(saved).toMatchObject({ payment: "credit", total: 23000, vendor_id: VENDOR, created_by: "web" });
    expect(saved.vendor_ledger_ids).toEqual(done.vendor_ledger_ids);
    expect(done.vendor_ledger_ids).toHaveLength(1);
    expect(await sql(`SELECT 1 FROM counter_purchase_items WHERE purchase_id = $1 AND qty = 10 AND unit_cost_paise = 2300`, [done.id])).toHaveLength(1);
    expect(await sql(`SELECT 1 FROM action_log WHERE action = 'owner_counter_purchase' AND detail->>'purchase_id' = $1`, [done.id])).toHaveLength(1);
  });

  it.each(["cash", "upi"] as const)("paid now by %s: writes a bill and a payment and leaves the dues unchanged", async (method) => {
    const before = (await getBalance(SHOP_ID, VENDOR)).balance_paise;
    const done = await createCounterPurchase(SHOP_ID, purchase({ payment: method, lines: [{ sku: "BISC-MONACO", qty: 4, unitCostPaise: 1000 }] }));
    expect((await getBalance(SHOP_ID, VENDOR)).balance_paise).toBe(before);
    expect(done.vendor_balance_paise).toBe(before);
    const ledger = (await ledgerFor(VENDOR)).filter((row) => String(row.note) === `Counter purchase ${done.id}`);
    expect(ledger.map((row) => [row.kind, row.sign, row.amount_paise, row.method])).toEqual([
      ["bill", 1, 4000, null],
      ["payment", -1, 4000, method],
    ]);
    expect(done.vendor_ledger_ids).toHaveLength(2);
    expect((await product("BISC-MONACO")).on_hand).toBe(4);
  });

  it("the latest unit cost replaces the old cost, not an average, and repeated SKUs merge", async () => {
    await createCounterPurchase(SHOP_ID, purchase({ lines: [{ sku: "BISC-MONACO", qty: 2, unitCostPaise: 900 }] }));
    expect((await product("BISC-MONACO")).cost_paise).toBe(900);
    const done = await createCounterPurchase(
      SHOP_ID,
      purchase({ lines: [{ sku: "bisc-monaco", qty: 1, unitCostPaise: 1000 }, { sku: "BISC-MONACO", qty: 3, unitCostPaise: 1200 }] }),
    );
    const p = await product("BISC-MONACO");
    expect(p.on_hand).toBe(6);
    expect(p.cost_paise).toBe(1150);
    expect(done.lines).toHaveLength(1);
    expect(done.lines[0]!.unit_cost_paise).toBe(1150);
    expect(done.total_paise).toBe(1000 + 3600);
  });

  it("refuses a zero or rounded-to-zero unit cost and leaves the product cost alone", async () => {
    const before = (await product("BISC-MONACO")).cost_paise;
    await expect(createCounterPurchase(SHOP_ID, purchase({ lines: [{ sku: "BISC-MONACO", qty: 1, unitCostPaise: 500 }, { sku: "BISC-KRACKJACK", qty: 2, unitCostPaise: 0 }] }))).rejects.toThrow(/cost must be above 0/);
    await expect(createCounterPurchase(SHOP_ID, purchase({ lines: [{ sku: "BISC-MONACO", qty: 10, unitCostPaise: 0, lineTotalPaise: 1 }] }))).rejects.toThrow(/cost must be above 0/);
    expect((await product("BISC-MONACO")).cost_paise).toBe(before);
    expect(await sql(`SELECT 1 FROM counter_purchases`)).toHaveLength(0);
  });

  it("locks on the supplier name before looking it up, so concurrent new-supplier purchases cannot both insert", () => {
    // The test database is one PGlite connection, so a real race cannot run here. Check the lock comes before the lookup and insert.
    const src = readFileSync(path.join(ROOT, "lib/owner-counter-purchase.ts"), "utf8");
    const lock = src.indexOf("pg_advisory_xact_lock");
    expect(lock).toBeGreaterThan(0);
    expect(lock).toBeLessThan(src.indexOf("lower(name) = lower($2)"));
    expect(lock).toBeLessThan(src.indexOf("INSERT INTO suppliers"));
  });

  it("keeps an exact line total when the unit cost is rounded", async () => {
    const done = await createCounterPurchase(SHOP_ID, purchase({ lines: [{ sku: "BISC-MONACO", qty: 3, unitCostPaise: 3333, lineTotalPaise: 10000 }] }));
    expect(done.total_paise).toBe(10000);
    expect((await product("BISC-MONACO")).cost_paise).toBe(3333);
  });

  it("adds a typed new supplier to the vendor list only when asked", async () => {
    const on = freshName();
    const added = await createCounterPurchase(SHOP_ID, purchase({ vendorId: null, supplierName: on, addToVendorList: true, payment: "credit" }));
    expect(added.vendor_created).toBe(true);
    const vendor = await sql(`SELECT id FROM suppliers WHERE shop_id = $1 AND name = $2`, [SHOP_ID, on]);
    expect(vendor).toHaveLength(1);
    expect(added.vendor_id).toBe(vendor[0]!.id);
    expect((await getBalance(SHOP_ID, String(vendor[0]!.id))).balance_paise).toBe(23000);

    const off = freshName();
    const kept = await createCounterPurchase(SHOP_ID, purchase({ vendorId: null, supplierName: off, addToVendorList: false, payment: "cash" }));
    expect(kept.vendor_created).toBe(false);
    expect(kept.vendor_id).toBeNull();
    expect(kept.vendor_ledger_ids).toEqual([]);
    expect(await sql(`SELECT 1 FROM suppliers WHERE shop_id = $1 AND name = $2`, [SHOP_ID, off])).toHaveLength(0);
    expect((await sql(`SELECT supplier_name, vendor_id FROM counter_purchases WHERE id = $1`, [kept.id]))[0]).toEqual({ supplier_name: off, vendor_id: null });
    expect((await product("BISC-MONACO")).on_hand).toBe(20);
  });

  it("a typed name that is already a vendor uses that vendor and creates nothing", async () => {
    const before = await sql(`SELECT count(*)::int AS n FROM suppliers WHERE shop_id = $1`, [SHOP_ID]);
    const done = await createCounterPurchase(SHOP_ID, purchase({ vendorId: null, supplierName: "sharma wholesale", addToVendorList: true }));
    expect(done.vendor_id).toBe(VENDOR);
    expect(done.vendor_created).toBe(false);
    expect(await sql(`SELECT count(*)::int AS n FROM suppliers WHERE shop_id = $1`, [SHOP_ID])).toEqual(before);
  });

  it("refuses credit for a supplier that is not on the list, and writes nothing", async () => {
    const name = freshName();
    await expect(createCounterPurchase(SHOP_ID, purchase({ vendorId: null, supplierName: name, addToVendorList: false, payment: "credit" }))).rejects.toThrow(/vendor list/);
    expect(await sql(`SELECT 1 FROM counter_purchases`)).toHaveLength(0);
    expect(await sql(`SELECT 1 FROM suppliers WHERE name = $1`, [name])).toHaveLength(0);
    expect((await product("BISC-MONACO")).on_hand).toBe(0);
  });

  it("rolls everything back when a later line fails", async () => {
    const name = freshName();
    const dues = (await getBalance(SHOP_ID, VENDOR)).balance_paise;
    await expect(
      createCounterPurchase(SHOP_ID, purchase({ vendorId: null, supplierName: name, lines: [{ sku: "BISC-MONACO", qty: 5, unitCostPaise: 500 }, { sku: "NO-SUCH-SKU", qty: 1, unitCostPaise: 100 }] })),
    ).rejects.toThrow(/not in the catalogue/);
    const p = await product("BISC-MONACO");
    expect(p.on_hand).toBe(0);
    expect(await sql(`SELECT 1 FROM counter_purchases`)).toHaveLength(0);
    expect(await sql(`SELECT 1 FROM suppliers WHERE name = $1`, [name])).toHaveLength(0);
    expect(await sql(`SELECT 1 FROM stock_ledger WHERE reason = 'counter_purchase'`)).toHaveLength(0);
    expect((await getBalance(SHOP_ID, VENDOR)).balance_paise).toBe(dues);
  });

  it("rolls back stock, cost and the new vendor when the vendor ledger step fails", async () => {
    const name = freshName();
    const before = await product("BISC-MONACO");
    // 100_000_001 paise passes the line checks of a single line but the total exceeds the ledger limit.
    await expect(createCounterPurchase(SHOP_ID, purchase({ vendorId: null, supplierName: name, lines: [{ sku: "BISC-MONACO", qty: 1, unitCostPaise: 9_000_000 }, { sku: "BISC-KRACKJACK", qty: 1000, unitCostPaise: 9_999_999 }] }))).rejects.toThrow();
    expect(await product("BISC-MONACO")).toEqual(before);
    expect(await sql(`SELECT 1 FROM suppliers WHERE name = $1`, [name])).toHaveLength(0);
    expect(await sql(`SELECT 1 FROM counter_purchases`)).toHaveLength(0);
  });

  it("validates the body without raw errors", () => {
    const ok = { shop_id: SHOP_ID, vendor_id: VENDOR, payment: "credit", lines: [{ sku: "BISC-MONACO", qty: 1, unit_cost_paise: 100 }] };
    expect(parseCounterPurchaseBody(ok).payment).toBe("credit");
    const bad: Array<Record<string, unknown>> = [
      { ...ok, payment: "card" },
      { ...ok, vendor_id: "nope" },
      { ...ok, vendor_id: undefined },
      { ...ok, lines: [] },
      { ...ok, lines: [{ sku: "", qty: 1, unit_cost_paise: 100 }] },
      { ...ok, lines: [{ sku: "A", qty: 0, unit_cost_paise: 100 }] },
      { ...ok, lines: [{ sku: "A", qty: 1.0005, unit_cost_paise: 100 }] },
      { ...ok, lines: [{ sku: "A", qty: 1, unit_cost_paise: -1 }] },
      { ...ok, lines: [{ sku: "A", qty: 1, unit_cost_paise: 1.5 }] },
      { ...ok, lines: [{ sku: "A", qty: 1 }] },
      { ...ok, add_to_vendor_list: "yes" },
    ];
    for (const body of bad) expect(() => parseCounterPurchaseBody(body), JSON.stringify(body)).toThrow();
  });
});

describe("owner counter purchase API", () => {
  const post = (body: unknown) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const route = () => import("../app/api/owner/counter-purchase/route");
  const body = (over: Record<string, unknown> = {}) => ({
    shop_id: SHOP_ID,
    vendor_id: VENDOR,
    payment: "credit",
    lines: [{ sku: "BISC-MONACO", qty: 2, unit_cost_paise: 1500 }],
    ...over,
  });

  it("is owner-only", async () => {
    expect(pathRequiresOwnerAuth("/api/owner/counter-purchase", new URLSearchParams())).toBe(true);
    signedIn = false;
    expect((await (await route()).POST(post(body()))).status).toBe(401);
    expect((await product("BISC-MONACO")).on_hand).toBe(0);
    expect(await sql(`SELECT 1 FROM counter_purchases`)).toHaveLength(0);
  });

  it("saves a purchase from the web and records source web", async () => {
    const res = await (await route()).POST(post(body()));
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.purchase.total_paise).toBe(3000);
    expect((await sql(`SELECT created_by FROM counter_purchases WHERE id = $1`, [json.purchase.id]))[0]).toEqual({ created_by: "web" });
    expect((await product("BISC-MONACO")).on_hand).toBe(2);
  });

  it("rejects bad input and unknown items without a raw error", async () => {
    for (const bad of [
      { payment: "card" },
      { lines: [] },
      { lines: [{ sku: "NO-SUCH-SKU", qty: 1, unit_cost_paise: 100 }] },
      { vendor_id: "33333333-3333-4333-8333-333333333333" },
      { shop_id: undefined },
    ]) {
      const res = await (await route()).POST(post(body(bad)));
      expect(res.status, JSON.stringify(bad)).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(JSON.stringify(await res.json())).not.toMatch(/violates|syntax|stack/i);
    }
    expect(await sql(`SELECT 1 FROM counter_purchases`)).toHaveLength(0);
  });
});

describe("Owner AI: record_counter_purchase", () => {
  it("is an owner-only write with triggers in all 11 languages", () => {
    expect(OWNER_WRITE_TOOL_NAMES).toContain("record_counter_purchase");
    expect(OWNER_ONLY_TOOL_NAMES).toContain("record_counter_purchase");
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) expect(ownerLanguageSystemAddon(id), id).toContain("record_counter_purchase");
  });

  it("proposes a plan and writes nothing until Confirm, then saves with source ai", async () => {
    const dues = (await getBalance(SHOP_ID, VENDOR)).balance_paise;
    script = [
      () => ({ content: "", tool: { name: "record_counter_purchase", args: { vendor: "Sharma Wholesale", items: [{ product: "BISC-MONACO", qty: 10, total_rupees: 230 }], payment: "credit" } } }),
      () => ({ content: "Confirm to save." }),
      () => ({ content: "Confirm to save." }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "Sharma se 10 monaco 230 mein liya, udhaar", null, { preferred_language: "en" });
    expect(planned.pending_action).not.toBeNull();
    expect(planned.pending_action!.tool).toBe("record_counter_purchase");
    // 230 for 10 is a line total: the plan shows the unit cost of 23.00 it works out to.
    expect(planned.pending_action!.summary).toContain("10 x ");
    expect(planned.pending_action!.summary).toContain("₹23.00 each");
    expect(planned.pending_action!.summary).toContain("total ₹230.00");
    expect(planned.pending_action!.summary).toContain("on credit");
    expect(await sql(`SELECT 1 FROM counter_purchases`)).toHaveLength(0);
    expect(await sql(`SELECT 1 FROM stock_ledger WHERE reason = 'counter_purchase'`)).toHaveLength(0);
    expect((await product("BISC-MONACO")).on_hand).toBe(0);
    expect((await getBalance(SHOP_ID, VENDOR)).balance_paise).toBe(dues);

    script = [() => ({ content: "Saved." })];
    const done = await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    expect(done.activity_lines?.join(" ")).toContain("Recorded a ₹230.00 counter purchase");
    expect((await product("BISC-MONACO")).on_hand).toBe(10);
    expect((await product("BISC-MONACO")).cost_paise).toBe(2300);
    expect((await getBalance(SHOP_ID, VENDOR)).balance_paise).toBe(dues + 23000);
    expect((await sql(`SELECT created_by, payment FROM counter_purchases`))[0]).toEqual({ created_by: "ai", payment: "credit" });
  });

  it("a Telegram confirm saves the purchase with source telegram", async () => {
    script = [
      () => ({ content: "", tool: { name: "record_counter_purchase", args: { vendor: "Sharma Wholesale", items: [{ product: "BISC-MONACO", qty: 2, unit_cost_rupees: 15 }], payment: "upi" } } }),
      () => ({ content: "Please confirm." }),
      () => ({ content: "Please confirm." }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "/buy 2 monaco 15 each from Sharma upi", null, { preferred_language: "en" });
    script = [() => ({ content: "Saved." })];
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: withExpenseSource(planned.pending_action, "telegram") });
    expect((await sql(`SELECT created_by, payment, total_paise::int AS total FROM counter_purchases`))[0]).toEqual({ created_by: "telegram", payment: "upi", total: 3000 });
  });

  it("asks instead of guessing: total or unit, payment, unknown product, ambiguous vendor", async () => {
    const run = (args: Record<string, unknown>) => recordCounterPurchaseTool(SHOP_ID, args);
    const item = { product: "BISC-MONACO", qty: 10 };
    for (const args of [
      { vendor: "Sharma Wholesale", items: [item], payment: "credit" },
      { vendor: "Sharma Wholesale", items: [{ ...item, unit_cost_rupees: 23, total_rupees: 230 }], payment: "credit" },
      { vendor: "Sharma Wholesale", items: [{ ...item, total_rupees: 230 }] },
      { vendor: "Sharma Wholesale", items: [{ product: "zzzz nothing", qty: 1, total_rupees: 5 }], payment: "cash" },
      { vendor: "Sharma Wholesale", items: [{ ...item, qty: 0, total_rupees: 230 }], payment: "cash" },
      { items: [{ ...item, total_rupees: 230 }], payment: "cash" },
      { vendor: "Sharma Wholesale", items: [], payment: "cash" },
    ]) {
      const result = await run(args as Record<string, unknown>);
      expect(result.ok, JSON.stringify(args)).toBe(false);
      expect(result.pending ?? null).toBeNull();
    }
    expect(await sql(`SELECT 1 FROM counter_purchases`)).toHaveLength(0);
  });

  it("states a new supplier will be added, and refuses credit to an unlisted supplier that is not added", async () => {
    const name = freshName();
    const item = { product: "BISC-MONACO", qty: 2, unit_cost_rupees: 10 };
    const added = await recordCounterPurchaseTool(SHOP_ID, { vendor: name, items: [item], payment: "cash" });
    expect(added.pending!.summary).toContain("will be added");
    const kept = await recordCounterPurchaseTool(SHOP_ID, { vendor: name, items: [item], payment: "cash", add_to_vendor_list: false });
    expect(kept.pending!.summary).toContain("kept by name only");
    const refused = await recordCounterPurchaseTool(SHOP_ID, { vendor: name, items: [item], payment: "credit", add_to_vendor_list: false });
    expect(refused.ok).toBe(false);
    expect(await sql(`SELECT 1 FROM suppliers WHERE name = $1`, [name])).toHaveLength(0);
  });
});

describe("Telegram menu and desk wiring", () => {
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

  it("lists /buy in the owner bot menu and the help text", () => {
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("buy");
    expect(read("lib/owner-telegram.ts")).toContain("/buy  record stock bought at the counter");
  });

  it("adds a Buy at counter button next to Sell at counter with the supplier, vendor-list checkbox and payment options", () => {
    const desk = read("app/owner/OrdersDesk.tsx");
    expect(desk).toContain("BuyAtCounterDialog");
    expect(desk.indexOf("Buy at counter")).toBeGreaterThan(desk.indexOf("Sell at counter"));
    const dialog = read("app/owner/BuyAtCounterDialog.tsx");
    expect(dialog).toMatch(/\/api\/owner\/counter-purchase/);
    expect(dialog).toMatch(/Add to vendor list/);
    expect(dialog).toMatch(/useState\(true\)/);
    for (const label of ["Paid now (cash)", "Paid now (UPI)", "On credit"]) expect(dialog).toContain(label);
    expect(dialog).toMatch(/Purchase total/);
  });
});
