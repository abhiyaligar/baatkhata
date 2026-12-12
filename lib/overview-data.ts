import { getPool } from "./db";
import { formatPaiseDisplay } from "./analytics";
import { PENDING_STATUSES, countPendingOrders } from "./orders";
import { getOwnerAnalytics, listVendorsPage } from "./owner-ops";
import { isOverviewCardId, type OverviewCardId } from "./overview-cards";
import { sqlShopDate, sqlShopToday } from "./shop-time";
import { soldSkuLines } from "./sales-source";
import { expenseTotals } from "./owner-expenses";
import { periodProfit } from "./owner-profit";
import { shopCalendar } from "./shop-calendar";
import { listBalances } from "./udhaar";
import { payablesTotals, vendorDues } from "./vendor-payables";

const TOP = 5;

/** Parses ?cards=a,b into known unique ids. Unknown ids are ignored. */
export function parseRequestedCards(raw: string | null): OverviewCardId[] {
  const out: OverviewCardId[] = [];
  for (const part of (raw ?? "").split(",")) {
    const id = part.trim();
    if (isOverviewCardId(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

async function salesToday(shopId: string) {
  const day = String((await getPool().query(`SELECT to_char(${sqlShopToday()}, 'YYYY-MM-DD') AS d`)).rows[0]?.d);
  const lines = await soldSkuLines(shopId, day, day);
  const revenue = lines.reduce((sum, row) => sum + row.revenue_paise, 0);
  const units = lines.reduce((sum, row) => sum + row.units, 0);
  const orders = await getPool().query(
    `SELECT count(*)::int AS orders,
            count(*) FILTER (WHERE source = 'owner')::int AS recorded,
            coalesce(sum(total_paise) FILTER (WHERE source = 'owner'), 0)::bigint AS recorded_paise
     FROM orders
     WHERE shop_id = $1 AND status IN ('held_for_counter', 'upi_draft', 'confirmed', 'paid')
       AND ${sqlShopDate("created_at")} = ${sqlShopToday()}`,
    [shopId],
  );
  const row = orders.rows[0] ?? {};
  const profit = await periodProfit(shopId, day, day);
  return {
    day,
    counter_profit_display: profit.counter_profit_display,
    expenses_display: profit.expenses_display,
    actual_profit_display: profit.actual_profit_display,
    profit_estimated: profit.estimated_cost_skus > 0,
    sales_paise: revenue,
    sales_display: formatPaiseDisplay(revenue),
    units,
    orders: Number(row.orders ?? 0),
    recorded_orders: Number(row.recorded ?? 0),
    recorded_display: formatPaiseDisplay(Number(row.recorded_paise ?? 0)),
  };
}

/** Compact data for the requested Overview cards only. Cards that load elsewhere (top_skus, daily_brief) return nothing here. */
export async function overviewCardData(shopId: string, cards: readonly OverviewCardId[]): Promise<Record<string, unknown>> {
  const want = new Set(cards);
  const out: Record<string, unknown> = {};
  const jobs: Array<Promise<void>> = [];
  const run = (id: OverviewCardId, fn: () => Promise<unknown>) => {
    if (!want.has(id)) return;
    jobs.push(
      fn().then(
        (value) => {
          out[id] = value;
        },
        (err) => {
          console.error(`overview card ${id} failed`, err);
          out[id] = { error: true };
        },
      ),
    );
  };
  run("sales_today", () => salesToday(shopId));
  run("stock_alerts", async () => {
    const a = await getOwnerAnalytics(shopId);
    const items = (a.stock_alerts as Array<Record<string, unknown>>).slice(0, TOP).map((x) => ({
      sku: String(x.sku),
      name: String(x.name),
      on_hand: Number(x.on_hand ?? 0),
      days_cover_display: String(x.days_cover_display ?? ""),
      reason: String(x.reason),
    }));
    return { total: Number(a.stock_alert_count ?? 0), items };
  });
  run("orders_pending", async () => {
    const [total, rows] = await Promise.all([
      countPendingOrders(shopId),
      getPool().query(
        `SELECT o.id, o.status, o.total_paise, c.name AS customer_name
         FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
         WHERE o.shop_id = $1 AND o.status = ANY($2::text[])
         ORDER BY o.created_at DESC, o.id DESC LIMIT $3`,
        [shopId, PENDING_STATUSES, TOP],
      ),
    ]);
    return {
      total,
      items: rows.rows.map((o) => ({
        id: String(o.id),
        customer_name: o.customer_name ? String(o.customer_name) : null,
        total_display: formatPaiseDisplay(Number(o.total_paise ?? 0)),
        status: String(o.status),
      })),
    };
  });
  run("udhaar", async () => {
    const r = await listBalances(shopId, { limit: TOP, offset: 0 });
    return {
      total: r.total,
      total_display: formatPaiseDisplay(r.total_outstanding_paise),
      items: r.items.map((c) => ({ id: c.customer_id, name: c.name, balance_display: formatPaiseDisplay(c.balance_paise) })),
    };
  });
  run("vendor_dues", async () => {
    const [totals, r] = await Promise.all([payablesTotals(shopId), vendorDues(shopId, { limit: TOP, offset: 0 })]);
    return {
      total: totals.vendors_owed,
      total_display: formatPaiseDisplay(totals.total_outstanding_paise),
      overdue_display: formatPaiseDisplay(totals.total_overdue_paise),
      items: r.items.map((v) => ({ id: v.vendor_id, name: v.name, balance_display: formatPaiseDisplay(v.balance_paise) })),
    };
  });
  run("vendors", async () => {
    const r = await listVendorsPage(shopId, { limit: TOP, offset: 0 });
    return {
      total: r.total,
      items: r.items.map((v) => ({ id: String(v.id), name: String(v.name), lead_time_days: Number(v.lead_time_days ?? 0) })),
    };
  });
  run("expenses", async () => {
    const month = shopCalendar().this_month;
    const [totals, profit] = await Promise.all([expenseTotals(shopId, month.from, month.to), periodProfit(shopId, month.from, month.to)]);
    return {
      month: month.from.slice(0, 7),
      total: totals.count,
      total_display: totals.total_display,
      counter_profit_display: profit.counter_profit_display,
      actual_profit_display: profit.actual_profit_display,
      profit_estimated: profit.estimated_cost_skus > 0,
      items: totals.by_category.slice(0, TOP).map((c) => ({ id: c.category, name: c.label, balance_display: formatPaiseDisplay(c.total_paise) })),
    };
  });
  await Promise.all(jobs);
  return out;
}
