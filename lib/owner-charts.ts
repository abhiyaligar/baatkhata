/** Aggregated chart data for the owner Analytics tab. Parameterized SQL, shop-local (Asia/Kolkata) days. */
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { expenseTotals, expensesByMonth } from "./owner-expenses";
import { periodProfit } from "./owner-profit";
import { dailySalesValue, soldSkuLines } from "./sales-source";
import { addDays, shopCalendar } from "./shop-calendar";

export const CHART_DAYS = 30;

const SOURCE_LABELS: Record<string, string> = {
  web: "Web",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  owner: "Owner",
  unknown: "Unknown",
};

/** Owner-facing name for an orders.source value. Pure. */
export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? "Unknown";
}

export type OwnerCharts = {
  from: string;
  to: string;
  sales: Array<{ day: string; units: number; revenue_paise: number }>;
  top_skus: Array<{ sku: string; name: string; units: number; revenue_paise: number }>;
  orders_by_status: Array<{ label: string; count: number }>;
  orders_by_payment: Array<{ label: string; count: number }>;
  orders_by_channel: Array<{ label: string; count: number }>;
  udhaar: Array<{ day: string; balance_paise: number }>;
  stock: { total: number; out_of_stock: number; in_stock: number };
  /** Counter expenses for the same 30 days (by day and category) and the last 6 months, with Counter profit next to Actual profit. */
  expenses: {
    total_paise: number;
    by_day: Array<{ day: string; total_paise: number }>;
    by_category: Array<{ category: string; label: string; total_paise: number }>;
    by_month: Array<{ month: string; total_paise: number }>;
    counter_profit_paise: number | null;
    actual_profit_paise: number | null;
    estimated_cost_skus: number;
  };
};

/** Fill every day in the range so charts show gaps as zero. Pure. */
export function fillDays<T extends { day: string }>(from: string, to: string, rows: T[], blank: (day: string) => T): T[] {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const out: T[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) out.push(byDay.get(day) ?? blank(day));
  return out;
}

/** Turn daily net changes into a running balance starting from the opening balance. Pure. */
export function runningBalance(from: string, to: string, opening: number, deltas: Array<{ day: string; delta: number }>) {
  const byDay = new Map(deltas.map((d) => [d.day, d.delta]));
  const out: Array<{ day: string; balance_paise: number }> = [];
  let balance = opening;
  for (let day = from; day <= to; day = addDays(day, 1)) {
    balance += byDay.get(day) ?? 0;
    out.push({ day, balance_paise: balance });
  }
  return out;
}

export async function getOwnerCharts(shopId: string, now: Date = new Date()): Promise<OwnerCharts> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(shopId)) throw new HttpError(400, "shop_id must be a uuid");
  const to = shopCalendar(now).today;
  const from = addDays(to, -(CHART_DAYS - 1));
  const pool = getPool();

  const [sales, skus, statuses, payments, sources, ledgerOpen, ledgerDays, stock, spend, spendByMonth, profit] = await Promise.all([
    dailySalesValue(shopId, from, to),
    soldSkuLines(shopId, from, to),
    pool.query(
      `SELECT status AS label, count(*)::int AS count FROM orders
       WHERE shop_id = $1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
       GROUP BY status ORDER BY count DESC, status`,
      [shopId, from, to],
    ),
    pool.query(
      `SELECT coalesce(pay_method, 'unpaid') AS label, count(*)::int AS count FROM orders
       WHERE shop_id = $1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
       GROUP BY coalesce(pay_method, 'unpaid') ORDER BY count DESC, label`,
      [shopId, from, to],
    ),
    pool.query(
      `SELECT source AS label, count(*)::int AS count FROM orders
       WHERE shop_id = $1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
       GROUP BY source ORDER BY count DESC, source`,
      [shopId, from, to],
    ),
    pool.query(
      `SELECT coalesce(sum(sign * amount_paise), 0)::bigint AS balance FROM customer_ledger
       WHERE shop_id = $1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date < $2::date`,
      [shopId, from],
    ),
    pool.query(
      `SELECT to_char((created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
              sum(sign * amount_paise)::bigint AS delta
       FROM customer_ledger
       WHERE shop_id = $1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
       GROUP BY 1`,
      [shopId, from, to],
    ),
    pool.query(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE on_hand <= 0)::int AS out_of_stock
       FROM products WHERE shop_id = $1 AND active`,
      [shopId],
    ),
    expenseTotals(shopId, from, to),
    expensesByMonth(shopId, 6, now),
    periodProfit(shopId, from, to),
  ]);

  const total = Number(stock.rows[0]?.total ?? 0);
  const out = Number(stock.rows[0]?.out_of_stock ?? 0);
  return {
    from,
    to,
    sales: fillDays(from, to, sales, (day) => ({ day, units: 0, revenue_paise: 0 })),
    top_skus: skus
      .sort((a, b) => b.revenue_paise - a.revenue_paise || a.sku.localeCompare(b.sku))
      .slice(0, 8)
      .map((s) => ({ sku: s.sku, name: s.name, units: s.units, revenue_paise: s.revenue_paise })),
    orders_by_status: statuses.rows.map((r) => ({ label: String(r.label), count: Number(r.count) })),
    orders_by_payment: payments.rows.map((r) => ({ label: String(r.label), count: Number(r.count) })),
    orders_by_channel: sources.rows.map((r) => ({ label: sourceLabel(String(r.label)), count: Number(r.count) })),
    udhaar: runningBalance(
      from,
      to,
      Number(ledgerOpen.rows[0]?.balance ?? 0),
      ledgerDays.rows.map((r) => ({ day: String(r.day), delta: Number(r.delta) })),
    ),
    stock: { total, out_of_stock: out, in_stock: total - out },
    expenses: {
      total_paise: spend.total_paise,
      by_day: fillDays(from, to, spend.by_day, (day) => ({ day, total_paise: 0 })),
      by_category: spend.by_category.map((c) => ({ category: c.category, label: c.label, total_paise: c.total_paise })),
      by_month: spendByMonth,
      counter_profit_paise: profit.counter_profit_paise,
      actual_profit_paise: profit.actual_profit_paise,
      estimated_cost_skus: profit.estimated_cost_skus,
    },
  };
}
