import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

import { OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import { OWNER_SKU_TOOLS } from "../lib/owner-assistant";
import {
  OWNER_REPORT_TOOLS,
  buildMarginReport,
  matchByName,
  resolveOrderStatus,
  resolvePeriod,
  tryRunReportTool,
} from "../lib/owner-assistant-reports";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

async function run(name: string, args: Record<string, unknown>): Promise<Record<string, unknown> & { _ok: boolean }> {
  const out = await tryRunReportTool(SHOP_ID, {
    id: "t1",
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  });
  if (!out) throw new Error("not a report tool");
  return { ...(JSON.parse(out.content) as Record<string, unknown>), _ok: out.ok };
}

async function customer(name: string, phone: string | null = null): Promise<string> {
  const rows = await sql(
    `INSERT INTO customers (shop_id, name, phone, language) VALUES ($1, $2, $3, 'hinglish') RETURNING id`,
    [SHOP_ID, name, phone],
  );
  return String(rows[0]!.id);
}

async function order(customerId: string, status: string, hour: number, lines: Array<{ sku: string; qty: number; total: number }>): Promise<void> {
  const total = lines.reduce((sum, l) => sum + l.total, 0);
  const rows = await sql(
    `INSERT INTO orders (shop_id, customer_id, status, subtotal_paise, total_paise, input_format, raw_text, created_at)
     VALUES ($1, $2, $3, $4, $4, 'text', 'test order',
       (((now() AT TIME ZONE 'Asia/Kolkata')::date + make_interval(hours => $5)) AT TIME ZONE 'Asia/Kolkata'))
     RETURNING id`,
    [SHOP_ID, customerId, status, total, hour],
  );
  for (const line of lines) {
    await sql(
      `INSERT INTO order_lines (order_id, product_id, raw_phrase, qty, fulfilled_qty, price_paise, line_total_paise, match_reason, decision)
       SELECT $1, id, $3, $4, $4, $5, $5, 'test', 'accept' FROM products WHERE shop_id = $2 AND sku = $3`,
      [rows[0]!.id, SHOP_ID, line.sku, line.qty, line.total],
    );
  }
}

let skuA = "";
let skuB = "";

beforeEach(async () => {
  await resetOrders();
  const skus = await sql(`SELECT sku FROM products WHERE shop_id = $1 AND active ORDER BY sku LIMIT 2`, [SHOP_ID]);
  skuA = String(skus[0]!.sku);
  skuB = String(skus[1]!.sku);
  await sql(`UPDATE products SET cost_paise = NULL WHERE shop_id = $1`, [SHOP_ID]);
  await sql(`UPDATE products SET cost_paise = 600 WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, skuA]);
});

describe("report tool registry", () => {
  it("lists tools, keeps them owner-only and out of the catalogue list", () => {
    const names = OWNER_REPORT_TOOLS.map((t) => t.function.name).sort();
    expect(names).toEqual([
      "customer_history",
      "customer_udhaar",
      "get_vendor",
      "list_orders",
      "margin_report",
      "sales_by_hour",
      "sales_period",
      "slow_movers",
      "top_customers",
      "udhaar_balances",
    ]);
    const catalogue = new Set(OWNER_SKU_TOOLS.map((t) => t.function.name));
    for (const name of names) {
      expect(OWNER_ONLY_TOOL_NAMES).toContain(name);
      expect(catalogue.has(name)).toBe(false);
    }
  });
});

describe("pure helpers", () => {
  it("resolves periods", () => {
    expect(resolvePeriod({ period: "7d" }, "2026-12-10")).toMatchObject({ from: "2026-12-04", to: "2026-12-10", days: 7 });
    expect(resolvePeriod({ period: "yesterday" }, "2026-12-10")).toMatchObject({ from: "2026-12-09", to: "2026-12-09" });
    expect(resolvePeriod({ from: "2026-12-01", to: "2026-12-03" }, "2026-12-10")).toMatchObject({ days: 3 });
    expect(resolvePeriod({ period: "custom", from: "2026-12-05", to: "2026-12-01" }, "2026-12-10")).toHaveProperty("error");
    expect(resolvePeriod({ period: "custom" }, "2026-12-10")).toHaveProperty("error");
    expect(resolvePeriod({ period: "forever" }, "2026-12-10")).toHaveProperty("error");
  });

  it("matches names fuzzily and flags ambiguity", () => {
    const rows = [{ name: "Ramesh Kumar" }, { name: "Ramesh Gupta" }, { name: "Sunita Devi" }];
    expect(matchByName("sunita", rows)).toMatchObject({ kind: "one" });
    expect(matchByName("Sunitaa Devi", rows)).toMatchObject({ kind: "one" });
    expect(matchByName("ramesh", rows)).toMatchObject({ kind: "ambiguous" });
    expect(matchByName("ramesh kumar", rows)).toMatchObject({ kind: "one" });
    expect(matchByName("zzz", rows)).toEqual({ kind: "none" });
  });

  it("maps status labels to keys", () => {
    expect(resolveOrderStatus("held at counter")).toBe("held_for_counter");
    expect(resolveOrderStatus("cash on delivery")).toBe("held_for_counter");
    expect(resolveOrderStatus("COD")).toBe("held_for_counter");
    expect(resolveOrderStatus("counter")).toBe("held_for_counter");
    expect(resolveOrderStatus("UPI draft")).toBe("upi_draft");
    expect(resolveOrderStatus("choose payment")).toBe("awaiting_payment_choice");
    expect(resolveOrderStatus("Anything else?")).toBe("confirming_done");
    expect(resolveOrderStatus("")).toBe("all");
    expect(resolveOrderStatus("nonsense")).toBeNull();
  });

  it("builds a margin report that lists missing cost SKUs", () => {
    const period = { from: "2026-12-01", to: "2026-12-01", label: "today", days: 1 };
    const report = buildMarginReport(period, [
      { sku: "A", name: "A", units: 2, revenue_paise: 2000, cost_paise: 600 },
      { sku: "B", name: "B", units: 1, revenue_paise: 500, cost_paise: null },
    ]);
    expect(report.revenue_paise).toBe(2500);
    expect(report.cost_paise).toBe(1200);
    expect(report.profit_paise).toBe(800);
    expect(report.margin_percent).toBe(40);
    expect(report.missing_cost_skus.map((s) => s.sku)).toEqual(["B"]);
    expect(report.summary_sentence).toContain("1 sold SKU has no cost set");
  });
});

describe("placeholder cost caveat", () => {
  it("margin report counts estimated costs and states the revenue basis", () => {
    const period = { from: "2026-12-01", to: "2026-12-01", label: "today", days: 1 };
    const report = buildMarginReport(period, [
      { sku: "A", name: "A", units: 2, revenue_paise: 2000, cost_paise: 850, cost_is_placeholder: true },
      { sku: "B", name: "B", units: 1, revenue_paise: 500, cost_paise: 300, cost_is_placeholder: false },
    ]);
    expect(report.placeholder_cost_skus.map((s) => s.sku)).toEqual(["A"]);
    expect(report.summary_sentence).toContain("estimated cost");
    expect(report.summary_sentence).toContain("current price");
    expect(report.revenue_basis).toBe("units sold x current price");
  });
});

describe("report tools on seeded data", () => {
  it("margin_report: revenue, cost, profit, missing cost", async () => {
    // Margin reads sales_daily units x current price (same source as Analytics and best_margin_items).
    await sql(`DELETE FROM sales_daily WHERE shop_id = $1`, [SHOP_ID]);
    await sql(`UPDATE products SET price_paise = 1000 WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, skuA]);
    await sql(`UPDATE products SET price_paise = 500 WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, skuB]);
    for (const [sku, qty] of [[skuA, 2], [skuB, 1]] as const) {
      await sql(
        `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
         SELECT $1, id, (now() AT TIME ZONE 'Asia/Kolkata')::date, $3, true FROM products WHERE shop_id = $1 AND sku = $2
         ON CONFLICT (shop_id, product_id, day) DO UPDATE SET qty = $3`,
        [SHOP_ID, sku, qty],
      );
    }
    const out = await run("margin_report", { period: "today" });
    expect(out.revenue_paise).toBe(2500);
    expect(out.cost_paise).toBe(1200);
    expect(out.profit_paise).toBe(800);
    expect(out.margin_percent).toBe(40);
    expect((out.missing_cost_skus as Array<{ sku: string }>).map((s) => s.sku)).toEqual([skuB]);
    expect(String(out.summary_sentence)).toContain("margin 40%");
  });

  it("top_customers ranks by counted value", async () => {
    const a = await customer("Asha Big");
    const b = await customer("Bela Small");
    await order(a, "paid", 9, [{ sku: skuA, qty: 1, total: 5000 }]);
    await order(b, "held_for_counter", 9, [{ sku: skuA, qty: 1, total: 1000 }]);
    await order(b, "needs_name", 9, [{ sku: skuA, qty: 1, total: 90000 }]);
    const out = await run("top_customers", { period: "7d", limit: 2 });
    const customers = out.customers as Array<{ name: string; value_paise: number }>;
    expect(customers.map((x) => x.name)).toEqual(["Asha Big", "Bela Small"]);
    expect(customers[1]!.value_paise).toBe(1000);
    expect(String(out.summary_sentence)).toContain("Asha Big");
  });

  it("customer_history returns one customer and asks on ambiguity", async () => {
    const a = await customer("Ramesh Kumar", "9876500001");
    await customer("Ramesh Gupta", "9876500002");
    await order(a, "paid", 10, [{ sku: skuA, qty: 3, total: 3000 }]);

    const ambiguous = await run("customer_history", { name_or_phone: "Ramesh" });
    expect(ambiguous.ambiguous).toBe(true);
    expect((ambiguous.candidates as unknown[]).length).toBe(2);
    expect(String(ambiguous.question)).toContain("Which customer");

    const one = await run("customer_history", { name_or_phone: "ramesh kumar" });
    expect(one.order_count).toBe(1);
    expect(one.counted_value_paise).toBe(3000);
    expect((one.top_skus as Array<{ sku: string; units: number }>)[0]).toMatchObject({ sku: skuA, units: 3 });

    const byPhone = await run("customer_history", { name_or_phone: "9876500002" });
    expect((byPhone.customer as { name: string }).name).toBe("Ramesh Gupta");

    const none = await run("customer_history", { name_or_phone: "Nobody Here" });
    expect(none._ok).toBe(false);
  });

  it("sales_by_hour finds the busiest hour", async () => {
    const c = await customer("Hour Tester");
    await order(c, "paid", 10, [{ sku: skuA, qty: 1, total: 100 }]);
    await order(c, "paid", 18, [{ sku: skuA, qty: 1, total: 100 }]);
    await order(c, "held_for_counter", 18, [{ sku: skuA, qty: 1, total: 300 }]);
    const out = await run("sales_by_hour", { period: "today" });
    expect(out.busiest_hour).toMatchObject({ hour: 18, order_count: 2 });
    expect(String(out.summary_sentence)).toContain("18:00 to 19:00");
  });

  it("sales_period groups by day and by sku from sales_daily", async () => {
    await sql(`DELETE FROM sales_daily WHERE shop_id = $1`, [SHOP_ID]);
    await sql(
      `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
       SELECT $1, id, (now() AT TIME ZONE 'Asia/Kolkata')::date, $3, true FROM products WHERE shop_id = $1 AND sku = $2`,
      [SHOP_ID, skuA, 4],
    );
    await sql(
      `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
       SELECT $1, id, (now() AT TIME ZONE 'Asia/Kolkata')::date - 1, $3, true FROM products WHERE shop_id = $1 AND sku = $2`,
      [SHOP_ID, skuB, 3],
    );
    const bySku = await run("sales_period", { period: "7d", group_by: "sku" });
    expect(bySku.units_total).toBe(7);
    expect((bySku.skus as Array<{ sku: string; units: number }>)[0]).toMatchObject({ sku: skuA, units: 4 });
    const byDay = await run("sales_period", { period: "7d" });
    expect((byDay.days as Array<{ units: number }>).map((d) => d.units)).toEqual([3, 4]);
    expect(String(byDay.summary_sentence)).toContain("7 units sold");
    expect((await run("sales_period", { period: "custom", from: "bad", to: "x" }))._ok).toBe(false);
  });

  it("sales_period reports a non-zero sales value for a period with sales_daily rows and no orders, and labels both sources", async () => {
    await resetOrders();
    await sql(`DELETE FROM sales_daily WHERE shop_id = $1`, [SHOP_ID]);
    await sql(
      `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
       SELECT $1, id, (now() AT TIME ZONE 'Asia/Kolkata')::date - 2, $3, false FROM products WHERE shop_id = $1 AND sku = $2`,
      [SHOP_ID, skuA, 6],
    );
    const [{ price_paise }] = (await sql(`SELECT price_paise FROM products WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, skuA])) as Array<{ price_paise: number }>;
    const expected = 6 * Number(price_paise);
    expect(expected).toBeGreaterThan(0);

    const byDay = await run("sales_period", { period: "7d" });
    expect(byDay.units_total).toBe(6);
    expect(byDay.sales_value_paise).toBe(expected);
    expect(Number.isInteger(byDay.sales_value_paise)).toBe(true);
    expect(byDay.order_count).toBe(0);
    expect(byDay.order_value_paise).toBe(0);
    expect(String(byDay.sales_basis)).toContain("sales_daily");
    expect(String(byDay.orders_basis)).toContain("counted orders");
    expect((byDay.days as Array<{ sales_value_paise: number }>)[0]!.sales_value_paise).toBe(expected);
    const sentence = String(byDay.summary_sentence);
    expect(sentence).toContain(`6 units sold, worth ${byDay.sales_value_display} (units x current price)`);
    expect(sentence).toContain("Orders recorded: 0 orders worth ₹0.00");

    const bySku = await run("sales_period", { period: "7d", group_by: "sku" });
    expect(bySku.sales_value_paise).toBe(expected);
    expect((bySku.skus as Array<{ sales_value_paise: number }>)[0]!.sales_value_paise).toBe(expected);
  });

  it("slow_movers lists active SKUs with no sales in N days", async () => {
    await sql(`DELETE FROM sales_daily WHERE shop_id = $1`, [SHOP_ID]);
    await sql(
      `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
       SELECT $1, id, (now() AT TIME ZONE 'Asia/Kolkata')::date - 2, 5, true FROM products WHERE shop_id = $1 AND sku = $2`,
      [SHOP_ID, skuA],
    );
    await sql(
      `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
       SELECT $1, id, (now() AT TIME ZONE 'Asia/Kolkata')::date - 60, 5, true FROM products WHERE shop_id = $1 AND sku = $2`,
      [SHOP_ID, skuB],
    );
    await sql(`UPDATE products SET on_hand = on_hand + 100000 WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, skuB]);
    const active = Number((await sql(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1 AND active`, [SHOP_ID]))[0]!.n);
    const out = await run("slow_movers", { days: 30, limit: 50 });
    expect(out.no_sales_count).toBe(active - 1);
    const skus = (out.skus as Array<{ sku: string; last_sold_day: string | null }>).map((s) => s.sku);
    expect(skus[0]).toBe(skuB);
    expect(skus).not.toContain(skuA);
    expect(String(out.summary_sentence)).toContain(`${active - 1} active SKU`);
  });

  it("get_vendor returns details, open POs and asks on ambiguity", async () => {
    const vendors = await sql(
      `SELECT s.id, s.name FROM suppliers s WHERE s.shop_id = $1 AND EXISTS (SELECT 1 FROM products p WHERE p.supplier_id = s.id) ORDER BY s.name LIMIT 1`,
      [SHOP_ID],
    );
    const vendor = vendors[0]!;
    await sql(`UPDATE suppliers SET phone = '9000011111', lead_time_days = 3 WHERE id = $1`, [vendor.id]);
    await sql(
      `INSERT INTO reorder_drafts (shop_id, product_id, supplier_id, suggested_qty, confidence, explanation, status)
       SELECT $1, p.id, p.supplier_id, 12, 0.8, 'test', 'confirmed' FROM products p WHERE p.supplier_id = $2 LIMIT 1`,
      [SHOP_ID, vendor.id],
    );
    const out = await run("get_vendor", { name_or_id: String(vendor.id) });
    expect((out.vendor as { phone: string; lead_time_days: number }).phone).toBe("9000011111");
    expect((out.vendor as { lead_time_days: number }).lead_time_days).toBe(3);
    expect((out.open_purchase_orders as unknown[]).length).toBe(1);
    expect(Number(out.product_count)).toBeGreaterThan(0);

    const byName = await run("get_vendor", { name_or_id: String(vendor.name) });
    expect(byName.ambiguous ?? false).toBe(byName.vendor ? false : true);

    await sql(`INSERT INTO suppliers (shop_id, name, lead_time_days) VALUES ($1, 'Zed Traders North', 2), ($1, 'Zed Traders South', 4)`, [SHOP_ID]);
    const amb = await run("get_vendor", { name_or_id: "zed traders" });
    expect(amb.ambiguous).toBe(true);
    expect(String(amb.question)).toContain("Which vendor");
    expect((await run("get_vendor", { name_or_id: "qqqqzzzz" }))._ok).toBe(false);
  });

  it("list_orders counts by status label and filters", async () => {
    const c = await customer("List Tester");
    await order(c, "paid", 9, [{ sku: skuA, qty: 1, total: 100 }]);
    await order(c, "held_for_counter", 9, [{ sku: skuA, qty: 1, total: 200 }]);
    await order(c, "held_for_counter", 10, [{ sku: skuA, qty: 1, total: 300 }]);
    await order(c, "upi_draft", 11, [{ sku: skuA, qty: 1, total: 400 }]);
    const all = await run("list_orders", { period: "today" });
    expect(all.total_orders).toBe(4);
    const counts = Object.fromEntries((all.status_counts as Array<{ status_label: string; count: number }>).map((s) => [s.status_label, s.count]));
    expect(counts).toMatchObject({ Paid: 1, "Cash on delivery (held)": 2, "UPI draft ready": 1 });

    const held = await run("list_orders", { status: "cash on delivery", period: "today" });
    expect(held.matching_count).toBe(2);
    expect((held.orders as Array<{ status_label: string }>).every((o) => o.status_label === "Cash on delivery (held)")).toBe(true);
    const upi = await run("list_orders", { status: "UPI draft" });
    expect((upi.orders as Array<{ waiting_for_payment: boolean }>)[0]!.waiting_for_payment).toBe(true);
    expect((await run("list_orders", { status: "bogus" }))._ok).toBe(false);
  });
});
