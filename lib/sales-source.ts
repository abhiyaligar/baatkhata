/**
 * One sales source for every margin figure (Analytics margin, margin_report, best_margin_items, the daily brief).
 *
 * Decision: units sold come from sales_daily (the same table Analytics, weekly_sku_sales, slow_movers and
 * clearance_suggestions read), and revenue is units x the product's current selling price. Paid and on-credit
 * orders write sales_daily when they take stock, and the demo history (migrations 022/023) lives only there, so this
 * covers real and demo sales alike. Reading order_lines instead would ignore the demo SKUs and disagree with the
 * other tools. Trade-off: revenue uses today's price, not the price on the day of sale.
 */
import { getPool } from "./db";

export type SoldSkuLine = { sku: string; name: string; units: number; revenue_paise: number; cost_paise: number | null };

export async function soldSkuLines(shopId: string, from: string, to: string): Promise<SoldSkuLine[]> {
  const result = await getPool().query(
    `SELECT p.sku, p.name, p.cost_paise,
            sum(sd.qty)::numeric AS units,
            round(sum(sd.qty * p.price_paise))::bigint AS revenue
     FROM sales_daily sd
     JOIN products p ON p.id = sd.product_id
     WHERE sd.shop_id = $1 AND sd.qty > 0 AND sd.day BETWEEN $2::date AND $3::date
     GROUP BY p.sku, p.name, p.cost_paise`,
    [shopId, from, to],
  );
  return result.rows.map((r) => ({
    sku: String(r.sku),
    name: String(r.name),
    units: Number(r.units ?? 0),
    revenue_paise: Number(r.revenue ?? 0),
    cost_paise: r.cost_paise == null ? null : Number(r.cost_paise),
  }));
}
