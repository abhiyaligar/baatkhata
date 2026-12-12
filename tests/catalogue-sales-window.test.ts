/**
 * Migration 022 wrote seven days of sales_daily on fixed 2026 dates. Analytics, weekly_sku_sales and the
 * reorder planner all read the 7 days ending at max(newest sales day, shop today), so once the calendar
 * passed 2026-12-01 the new SKUs showed 0 units. Migration 023 re-bases them onto the current week.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { SHOP_ID, database, sql } from "./helpers/transcript";
import { salesWindowDays } from "../lib/analytics";
import { getOwnerAnalytics } from "../lib/owner-ops";
import { weeklySkuSalesTool } from "../lib/owner-assistant-sales";
import { orderStatusLabel } from "../lib/order-labels";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

const REBASE = readFileSync(path.join(__dirname, "..", "db", "migrations", "023_rebase_catalogue_sales_history.sql"), "utf8");
const NEW_SKU_ID = "66666666-%";

async function shopToday(): Promise<string> {
  return String((await sql(`SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS d`))[0]!.d);
}

beforeAll(async () => {
  await database();
});

describe("new SKU sales history sits in the current 7-day window", () => {
  it("every one of the 202 new SKUs has 7 rows ending today and none are left on stale dates", async () => {
    const today = await shopToday();
    const days = salesWindowDays(today, 7);
    const rows = await sql(
      `SELECT count(*)::int AS n, count(DISTINCT product_id)::int AS skus, min(day)::text AS first, max(day)::text AS last
       FROM sales_daily WHERE product_id::text LIKE $1`,
      [NEW_SKU_ID],
    );
    expect(rows[0]).toMatchObject({ n: 1414, skus: 202 });
    expect(String(rows[0]!.first)).toBe(days[0]);
    expect(String(rows[0]!.last)).toBe(today);
  });

  it("analytics, weekly_sku_sales and the reorder window agree on 7-day units for new SKUs", async () => {
    const today = await shopToday();
    const days = salesWindowDays(today, 7);
    const direct = new Map(
      (
        await sql(
          `SELECT p.sku, coalesce(sum(sd.qty), 0)::float AS units FROM products p
           LEFT JOIN sales_daily sd ON sd.product_id = p.id AND sd.day BETWEEN $2::date AND $3::date
           WHERE p.shop_id = $1 AND p.id::text LIKE $4 GROUP BY p.sku`,
          [SHOP_ID, days[0], days[6], NEW_SKU_ID],
        )
      ).map((r) => [String(r.sku), Number(r.units)]),
    );
    expect(direct.size).toBe(202);
    const withUnits = [...direct.values()].filter((units) => units > 0).length;
    expect(withUnits).toBeGreaterThan(150);

    const analytics = await getOwnerAnalytics(SHOP_ID);
    const cover = analytics.cover as Array<Record<string, unknown>>;
    const weekly = JSON.parse((await weeklySkuSalesTool(SHOP_ID, 50)).content) as { items: Array<Record<string, unknown>> };
    expect(weekly.items.length).toBe(50);
    let checked = 0;
    for (const row of cover) {
      const expected = direct.get(String(row.sku));
      if (expected === undefined) continue;
      expect(Number(row.week_qty), String(row.sku)).toBe(expected);
      checked += 1;
    }
    expect(checked).toBe(202);
    for (const item of weekly.items) {
      const expected = direct.get(String(item.sku));
      if (expected !== undefined) expect(Number(item.week_qty), String(item.sku)).toBe(expected);
    }
    const sales = analytics.sales as Record<string, unknown>;
    expect(sales.start_day).toBe(days[0]);
    expect(sales.end_day).toBe(today);
  });

  it("keeps a real sale on a day the shift lands on and is a no-op when run again", async () => {
    const db = await database();
    const today = await shopToday();
    const id = String((await sql(`SELECT id FROM products WHERE id::text LIKE $1 ORDER BY sku LIMIT 1`, [NEW_SKU_ID]))[0]!.id);
    await db.query(`UPDATE sales_daily SET qty = 99 WHERE product_id = $1 AND day = $2::date`, [id, today]);
    await db.exec(REBASE);
    const after = await sql(`SELECT qty::float AS qty FROM sales_daily WHERE product_id = $1 AND day = $2::date`, [id, today]);
    expect(after[0]!.qty).toBe(99);
    expect(Number((await sql(`SELECT count(*)::int AS n FROM sales_daily WHERE product_id::text LIKE $1`, [NEW_SKU_ID]))[0]!.n)).toBe(1414);
  });
});

describe("order status labels", () => {
  it("labels confirming_done as Anything else? and payment wait only for the payment statuses", () => {
    expect(orderStatusLabel("confirming_done")).toBe("Anything else?");
    expect(orderStatusLabel("awaiting_payment_choice")).toBe("Choose payment");
    expect(orderStatusLabel("upi_draft")).toBe("UPI draft ready");
    expect(orderStatusLabel("held_for_counter")).toBe("Cash on delivery (held)");
    expect(orderStatusLabel("needs_name")).toBe("Needs name");
    expect(orderStatusLabel("needs_clarification")).toBe("Needs an answer");
    for (const status of ["paid", "cancelled", "rejected"]) expect(orderStatusLabel(status).toLowerCase()).toBe(status === "paid" ? "paid" : status === "cancelled" ? "cancelled" : "rejected");
    expect(orderStatusLabel("confirming_done").toLowerCase()).not.toContain("payment");
  });
});
