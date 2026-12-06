/**
 * One sales source for every margin figure (Analytics margin, margin_report, best_margin_items, the daily brief).
 *
 * Decision: units sold come from sales_daily (the same table Analytics, weekly_sku_sales, slow_movers and
 * clearance_suggestions read), and revenue is units x the product's current selling price. Paid and on-credit
 * orders write sales_daily when they take stock, and the demo history (migrations 022/023) lives only there, so this
 * covers real and demo sales alike. Reading order_lines instead would ignore the demo SKUs and disagree with the
 * other tools. Trade-off: revenue uses today's price, not the price on the day of sale.
 * Tool output says so (revenue_basis). A cost with cost_is_placeholder = true is 85% of price by migration 027, not an
 * owner-entered cost, so margin tools count those SKUs and say the margin is an estimate.
 */
import { getPool } from "./db";

export type SoldSkuLine = { sku: string; name: string; units: number; revenue_paise: number; cost_paise: number | null; cost_is_placeholder: boolean };

export async function soldSkuLines(shopId: string, from: string, to: string): Promise<SoldSkuLine[]> {
  const result = await getPool().query(
    `SELECT p.sku, p.name, p.cost_paise, p.cost_is_placeholder,
            sum(sd.qty)::numeric AS units,
            round(sum(sd.qty * p.price_paise))::bigint AS revenue
     FROM sales_daily sd
     JOIN products p ON p.id = sd.product_id
     WHERE sd.shop_id = $1 AND sd.qty > 0 AND sd.day BETWEEN $2::date AND $3::date
     GROUP BY p.sku, p.name, p.cost_paise, p.cost_is_placeholder`,
    [shopId, from, to],
  );
  return result.rows.map((r) => ({
    sku: String(r.sku),
    name: String(r.name),
    units: Number(r.units ?? 0),
    revenue_paise: Number(r.revenue ?? 0),
    cost_paise: r.cost_paise == null ? null : Number(r.cost_paise),
    cost_is_placeholder: r.cost_is_placeholder === true,
  }));
}

export type DailySalesValue = { day: string; units: number; revenue_paise: number };

/** Per-day units and sales value (units x current price) on the same basis as soldSkuLines. Days with no sales are absent. */
export async function dailySalesValue(shopId: string, from: string, to: string): Promise<DailySalesValue[]> {
  const result = await getPool().query(
    `SELECT to_char(sd.day, 'YYYY-MM-DD') AS day,
            sum(sd.qty)::numeric AS units,
            round(sum(sd.qty * p.price_paise))::bigint AS revenue
     FROM sales_daily sd
     JOIN products p ON p.id = sd.product_id
     WHERE sd.shop_id = $1 AND sd.qty > 0 AND sd.day BETWEEN $2::date AND $3::date
     GROUP BY sd.day
     ORDER BY sd.day`,
    [shopId, from, to],
  );
  return result.rows.map((r) => ({ day: String(r.day), units: Number(r.units ?? 0), revenue_paise: Number(r.revenue ?? 0) }));
}
