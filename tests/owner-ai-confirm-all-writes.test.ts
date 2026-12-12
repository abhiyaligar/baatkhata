/**
 * Incident: "rename Parle-G alias to parleg test" made update_sku save at once and replaced 15 aliases.
 * Every owner AI tool that writes must return a pending action and change nothing until Confirm.
 * This file walks the whole tool registry, so a new write tool cannot ship without a confirm step.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Step = (messages: Msg[]) => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  const base = (await import("./helpers/transcript")).sieMock(actual);
  return {
    ...base,
    async chat(body: { messages: Msg[] }) {
      const step = script.shift();
      if (!step) throw new Error("unscripted chat call");
      const out = step(body.messages);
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

import { OWNER_ALL_TOOLS, OWNER_WRITE_TOOL_NAMES, runOwnerAssistant } from "../lib/owner-assistant";
import { createProduct } from "../lib/products";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

/** Tools that only read. A tool that is in neither this list nor OWNER_WRITE_TOOL_NAMES fails the registry test. */
const READ_ONLY_TOOLS = [
  "list_skus", "search_products", "get_sku", "list_vendors", "list_stock_alerts", "daily_sales", "list_recent_orders",
  "compare_sales_days", "weekly_sku_sales", "explain_sku_sales", "margin_report", "top_customers", "customer_history",
  "sales_by_hour", "sales_period", "slow_movers", "get_vendor", "list_orders", "udhaar_balances", "customer_udhaar",
  "estimate_reorder_cost", "vendor_dues", "vendor_account", "payables_vs_receivables", "best_margin_items",
  "suggest_price", "clearance_suggestions", "get_daily_brief", "export_data", "export_tally", "expense_report",
];

const VENDOR = "22222222-2222-4222-8222-222222222222";

/** One scripted call per write tool, using seeded SKUs MILK/ATTA and Sharma Wholesale. */
const WRITE_CASES: Record<string, Record<string, unknown>> = {
  create_sku: { sku: "NEW-GUARD-1", name: "Guard Biscuit", unit: "pack", price_rupees: 10, on_hand: 5, safety_days: 3, supplier_id: VENDOR },
  update_sku: { sku: "BISC-MONACO", aliases: ["only one"] },
  bulk_retire_skus: { skus: ["BISC-MONACO", "BISC-KRACKJACK"] },
  bulk_update_aliases: { updates: [{ sku: "BISC-MONACO", aliases: ["monaco x"] }] },
  bulk_set_substitute_groups: { updates: [{ sku: "BISC-MONACO", substitute_group: "guard-group" }] },
  bulk_import_skus: { items: [{ sku: "NEW-GUARD-2", name: "Guard Two", unit: "pack", price_rupees: 20, on_hand: 1, safety_days: 2, supplier_id: VENDOR }] },
  link_vendor_sku: { sku: "BISC-MONACO", supplier_id: VENDOR },
  undo_last_change: {},
  adjust_stock: { sku: "BISC-MONACO", on_hand: 99 },
  restock_sku: { sku: "BISC-MONACO", qty: 12 },
  create_purchase_order: { sku: "BISC-MONACO", qty: 12 },
  restock_matching: { query: "Monaco" },
  bulk_price_change: { query: "Monaco", percent: 5 },
  draft_vendor_email: { sku: "BISC-MONACO", qty: 12, send: true },
  send_owner_summary: {},
  add_udhaar: { name: "Guard Customer", amount_rupees: 100 },
  record_udhaar_payment: { name: "Guard Customer", amount_rupees: 50, method: "cash" },
  send_udhaar_reminder: { name: "Guard Customer" },
  add_vendor_bill: { vendor: "Sharma Wholesale", amount_rupees: 500, bill_no: "G-1" },
  record_vendor_payment: { vendor: "Sharma Wholesale", amount_rupees: 100, method: "cash" },
  add_expense: { amount_rupees: 50, category: "tea_snacks", note: "guard chai" },
  record_counter_purchase: { vendor: "Sharma Wholesale", items: [{ product: "BISC-MONACO", qty: 10, total_rupees: 230 }], payment: "credit" },
  create_counter_order: { customer_name: "Guard Sale", phone: "9876501234", items: [{ product: "BISC-KRACKJACK", qty: 1 }], payment: "paid_cash" },
  approve_orders: { status: "held at counter" },
};

/** Row count and content hash of every public table, so any write anywhere shows up. */
async function snapshot(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const tables = await sql(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`);
  for (const { tablename } of tables) {
    const rows = await sql(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h, count(*)::int AS n FROM "${String(tablename)}" t`);
    out[String(tablename)] = `${rows[0]!.n}:${rows[0]!.h}`;
  }
  return out;
}

async function seedFixtures(): Promise<void> {
  await sql(`DELETE FROM action_log`);
  await sql(`DELETE FROM stock_ledger WHERE product_id IN (SELECT id FROM products WHERE sku IN ('PARLE-G', 'NEW-GUARD-1'))`);
  await sql(`DELETE FROM products WHERE sku IN ('PARLE-G', 'NEW-GUARD-1')`);
  const cust = await sql(`INSERT INTO customers (shop_id, name, language, telegram_chat_id) VALUES ($1, 'Guard Customer', 'en', '99999') RETURNING id`, [SHOP_ID]);
  const customerId = cust[0]!.id;
  await sql(
    `INSERT INTO orders (shop_id, customer_id, status, subtotal_paise, total_paise, input_format, raw_text)
     VALUES ($1, $2, 'held_for_counter', 10000, 10000, 'text', 'x')`,
    [SHOP_ID, customerId],
  );
  await sql(
    `INSERT INTO customer_ledger (shop_id, customer_id, kind, sign, amount_paise, created_by) VALUES ($1, $2, 'credit', 1, 20000, 'owner')`,
    [SHOP_ID, customerId],
  );
  // Ledgers are append-only, so the vendor bill the payment test needs is added once.
  if ((await sql(`SELECT 1 FROM vendor_ledger WHERE note = 'guard fixture'`)).length === 0) {
    await sql(
      `INSERT INTO vendor_ledger (shop_id, vendor_id, kind, sign, amount_paise, created_by, note) VALUES ($1, $2, 'bill', 1, 90000, 'owner', 'guard fixture')`,
      [SHOP_ID, VENDOR],
    );
  }
  await sql(`DELETE FROM shop_channels WHERE shop_id = $1`, [SHOP_ID]);
  await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id) VALUES ($1, 'telegram', '12345')`, [SHOP_ID]);
  await sql(`UPDATE products SET on_hand = 0 WHERE sku = 'BISC-MONACO'`);
  await sql(`UPDATE products SET aliases = ARRAY['monaco','parle monaco','monaco biscuit','parle monaco 100g'] WHERE sku = 'BISC-MONACO'`);
}

beforeEach(async () => {
  process.env.TELEGRAM_BOT_TOKEN = "test-token";
  script = [];
  await resetOrders();
  await seedFixtures();
});

describe("owner AI: every write waits for Confirm", () => {
  it("every registered tool is classified as a write or as read-only", () => {
    const names = OWNER_ALL_TOOLS.map((tool) => tool.function.name);
    const unclassified = names.filter((name) => !OWNER_WRITE_TOOL_NAMES.includes(name) && !READ_ONLY_TOOLS.includes(name));
    expect(unclassified).toEqual([]);
    const unknown = OWNER_WRITE_TOOL_NAMES.filter((name) => !names.includes(name));
    expect(unknown).toEqual([]);
    expect(Object.keys(WRITE_CASES).sort()).toEqual([...OWNER_WRITE_TOOL_NAMES].sort());
  });

  for (const tool of OWNER_WRITE_TOOL_NAMES) {
    it(`${tool}: returns a pending action and changes nothing before Confirm`, async () => {
      // undo needs something to undo
      if (tool === "undo_last_change") {
        const { updateProduct } = await import("../lib/products");
        await updateProduct(SHOP_ID, "BISC-MONACO", { price_paise: 4321 }, { source: "owner_ai_ops" });
      }
      const before = await snapshot();
      script = [
        () => ({ content: "", tool: { name: tool, args: WRITE_CASES[tool]! } }),
        () => ({ content: "Please confirm." }),
        () => ({ content: "Please press Confirm to go ahead." }),
      ];
      const result = await runOwnerAssistant(SHOP_ID, [], `please run ${tool}`, null, { preferred_language: "en" });
      expect(result.pending_action, `${tool} must return a pending action: ${JSON.stringify(result.tool_trace)}`).not.toBeNull();
      expect(result.pending_action!.summary.length).toBeGreaterThan(10);
      expect(result.activity_lines ?? []).toEqual([]);
      expect(await snapshot()).toEqual(before);
    });
  }
});

describe("catalogue writes run on Confirm", () => {
  it("create_sku, bulk_retire_skus and link_vendor_sku apply the planned change after Confirm", async () => {
    const confirm = async (tool: string, args: Record<string, unknown>) => {
      script = [() => ({ content: "", tool: { name: tool, args } }), () => ({ content: "Please confirm." }), () => ({ content: "Please confirm." })];
      const planned = await runOwnerAssistant(SHOP_ID, [], `run ${tool}`, null, { preferred_language: "en" });
      expect(planned.pending_action).not.toBeNull();
      script = [() => ({ content: "Done." })];
      return runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    };
    await confirm("create_sku", WRITE_CASES.create_sku!);
    expect(await sql(`SELECT 1 FROM products WHERE sku = 'NEW-GUARD-1'`)).toHaveLength(1);
    await confirm("bulk_retire_skus", WRITE_CASES.bulk_retire_skus!);
    expect(await sql(`SELECT 1 FROM products WHERE sku IN ('BISC-MONACO','BISC-KRACKJACK') AND active = false`)).toHaveLength(2);
    await confirm("link_vendor_sku", WRITE_CASES.link_vendor_sku!);
    expect(String((await sql(`SELECT supplier_id FROM products WHERE sku = 'BISC-MONACO'`))[0]!.supplier_id)).toBe(VENDOR);
    await sql(`DELETE FROM stock_ledger WHERE product_id IN (SELECT id FROM products WHERE sku = 'NEW-GUARD-1')`);
    await sql(`DELETE FROM products WHERE sku = 'NEW-GUARD-1'`);
  });
});

describe("incident: rename Parle-G alias to parleg test", () => {
  const aliases = Array.from({ length: 15 }, (_, i) => (i === 0 ? "parle g" : `parle g name ${i}`));

  async function seedParleG(): Promise<void> {
    await createProduct(SHOP_ID, { sku: "PARLE-G", name: "Parle-G", unit: "pack", price_rupees: 10, on_hand: 20, safety_days: 3, supplier_id: VENDOR, aliases });
  }
  const aliasesOf = async (): Promise<string[]> => (await sql(`SELECT aliases FROM products WHERE sku = 'PARLE-G'`))[0]!.aliases as string[];

  it("asks for Confirm and says 15 aliases are replaced, with nothing saved", async () => {
    await seedParleG();
    const saved = await aliasesOf();
    script = [
      () => ({ content: "", tool: { name: "update_sku", args: { sku: "PARLE-G", aliases: ["parleg test"] } } }),
      () => ({ content: "Please confirm." }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "rename Parle-G alias to parleg test", null, { preferred_language: "en" });
    expect(result.pending_action?.tool).toBe("update_sku");
    expect(result.pending_action?.summary).toMatch(/Replace \d+ aliases with 2/);
    expect(result.pending_action?.summary).toContain("parleg test");
    expect(await aliasesOf()).toEqual(saved);
  });

  it("Confirm applies exactly the replacement that was shown", async () => {
    await seedParleG();
    script = [
      () => ({ content: "", tool: { name: "update_sku", args: { sku: "PARLE-G", aliases: ["parleg test"] } } }),
      () => ({ content: "Please confirm." }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "rename Parle-G alias to parleg test", null, { preferred_language: "en" });
    script = [() => ({ content: "Done." })];
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    expect(new Set(await aliasesOf())).toEqual(new Set(["parleg test", "Parle-G"]));
  });

  it("'add alias X' with add_aliases keeps the existing list and the summary says add", async () => {
    await seedParleG();
    const saved = await aliasesOf();
    script = [
      () => ({ content: "", tool: { name: "update_sku", args: { sku: "PARLE-G", add_aliases: ["parleg test"] } } }),
      () => ({ content: "Please confirm." }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "add alias parleg test to Parle-G", null, { preferred_language: "en" });
    expect(planned.pending_action?.summary).toMatch(/aliases: add "parleg test"/);
    expect(planned.pending_action?.summary).not.toMatch(/Replace/);
    expect(await aliasesOf()).toEqual(saved);
    script = [() => ({ content: "Done." })];
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    const after = await aliasesOf();
    expect(after).toContain("parleg test");
    for (const alias of saved) expect(after).toContain(alias);
  });
});
