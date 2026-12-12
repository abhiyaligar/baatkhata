/**
 * Counter profit and Actual profit for a shop-local day range, from one place.
 *   Counter profit = sales - cost of goods (sales_daily x current price, cost from products.cost_paise; see lib/sales-source.ts).
 *   Actual profit  = counter profit - expenses (lib/owner-expenses.ts) for the same days.
 * Cost caveats stay: SKUs with no cost are left out, and a placeholder cost (85% of price) makes the figure an estimate.
 */
import { summarizeMargin } from "./analytics";
import { expensesTotalPaise, profitPair, type ProfitPair } from "./owner-expenses";
import { soldSkuLines } from "./sales-source";

export type PeriodProfit = ProfitPair & {
  from: string;
  to: string;
  sales_paise: number;
  margin_percent: number | null;
  skus_without_cost: number;
  estimated_cost_skus: number;
};

export async function periodProfit(shopId: string, from: string, to: string): Promise<PeriodProfit> {
  const [sold, expenses] = await Promise.all([soldSkuLines(shopId, from, to), expensesTotalPaise(shopId, from, to)]);
  const margin = summarizeMargin(sold.map((row) => ({ revenuePaise: row.revenue_paise, units: row.units, costPaise: row.cost_paise })));
  return {
    from,
    to,
    sales_paise: sold.reduce((sum, row) => sum + row.revenue_paise, 0),
    margin_percent: margin.marginPercent,
    skus_without_cost: sold.filter((row) => row.cost_paise == null).length,
    estimated_cost_skus: sold.filter((row) => row.cost_paise != null && row.cost_is_placeholder).length,
    ...profitPair(margin.marginPaise, expenses),
  };
}
