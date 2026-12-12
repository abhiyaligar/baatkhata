/**
 * Daily brief: the one owner summary (Telegram or WhatsApp text, the Owner AI get_daily_brief preview and the
 * cron route all use it). buildBriefData reads the database for YESTERDAY in shop time (Asia/Kolkata) and renders
 * nothing; renderBrief turns the data into short plain text from per-language templates. No model call and no
 * arithmetic beyond what the shared analytics helpers already do: every figure comes from the database.
 */
import { COUNTED_ORDER_STATUSES, formatPaiseDisplay, splitPaidHeld, summarizeMargin } from "./analytics";
import { parseChatLanguagePreference, type ChatLanguagePreference } from "./chat-language-preference";
import { BRIEF_TEXTS } from "./daily-brief-templates";
import { getPool } from "./db";
import { soldSkuLines } from "./sales-source";
import { WAITING_FOR_PAYMENT_STATUSES } from "./order-labels";
import { listUnmatchedPhrases } from "./owner-learning";
import { getOwnerAnalytics } from "./owner-ops";
import { expensesTotalPaise } from "./owner-expenses";
import { listReorders } from "./orders";
import { buildReorderPriorities, type PriorityAlert } from "./reorder-priority";
import { shopCalendarDay, sqlShopDate } from "./shop-time";
import { upiVpaNeedsSetup } from "./shop-profile";
import { listBalances } from "./udhaar";
import { vendorDues, payablesTotals } from "./vendor-payables";

/** Lists in the text are cut here so the brief stays short enough for one Telegram message. */
const TOP_N = 3;
const OVERDUE_UDHAAR_DAYS = 30;
const VENDOR_SOON_DAYS = 3;

export type BriefData = {
  shop_name: string;
  /** The shop day the sales figures describe (YYYY-MM-DD, yesterday in shop time by default). */
  day: string;
  today: string;
  sales: {
    order_count: number;
    units: number;
    value_paise: number;
    paid_paise: number;
    paid_count: number;
    held_paise: number;
    held_count: number;
    credit_paise: number;
    credit_count: number;
  };
  /**
   * margin_paise is Counter profit (sales - cost of goods). expenses_paise and actual_profit_paise (Counter profit
   * - expenses) are for the same day; absent in older stored data.
   */
  margin: {
    margin_paise: number | null;
    margin_percent: number | null;
    skus_without_cost: number;
    estimated_cost_skus: number;
    expenses_paise?: number;
    actual_profit_paise?: number | null;
  };
  low_stock: Array<{ name: string; on_hand: number }>;
  low_stock_count: number;
  out_of_stock: Array<{ name: string }>;
  out_of_stock_count: number;
  reorder_drafts_waiting: number;
  purchase_orders_open: number;
  waiting_payment: { count: number; value_paise: number };
  udhaar: {
    total_paise: number;
    customers: number;
    overdue_customers: number;
    top: Array<{ name: string; balance_paise: number }>;
  };
  vendors: {
    total_paise: number;
    vendors_owed: number;
    overdue_paise: number;
    due_soon: Array<{ name: string; balance_paise: number; due_date: string }>;
  };
  unmatched: Array<{ phrase: string; count: number }>;
  /** The shop UPI ID is empty or the default placeholder, so UPI payments cannot reach the owner. */
  upi_vpa_missing?: boolean;
};

/** Yesterday as a shop-time calendar day. */
export function shopYesterday(now: Date = new Date()): string {
  return shopCalendarDay(new Date(now.getTime() - 24 * 60 * 60 * 1000));
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export async function buildBriefData(shopId: string, options: { now?: Date; day?: string } = {}): Promise<BriefData> {
  const now = options.now ?? new Date();
  const today = shopCalendarDay(now);
  const day = options.day ?? shopYesterday(now);
  const pool = getPool();
  const shop = await pool.query(`SELECT name, upi_vpa FROM shops WHERE id = $1`, [shopId]);

  const orders = await pool.query(
    `SELECT status, total_paise FROM orders
     WHERE shop_id = $1 AND status = ANY($3::text[]) AND ${sqlShopDate("created_at")} = $2::date`,
    [shopId, day, [...COUNTED_ORDER_STATUSES]],
  );
  const split = splitPaidHeld(orders.rows.map((row) => ({ status: String(row.status), totalPaise: Number(row.total_paise ?? 0) })));
  // The sales line counts the day's orders (units from their lines). Margin uses the shared sales source
  // (sales_daily x price), the same as Analytics and the margin tools.
  const lines = await pool.query(
    `SELECT CASE WHEN l.decision = 'part_fill' THEN l.fulfilled_qty ELSE l.qty END AS units
     FROM order_lines l
     JOIN orders o ON o.id = l.order_id
     WHERE o.shop_id = $1 AND o.status = ANY($3::text[]) AND l.decision IN ('accept', 'part_fill')
       AND l.line_total_paise IS NOT NULL AND ${sqlShopDate("o.created_at")} = $2::date`,
    [shopId, day, [...COUNTED_ORDER_STATUSES]],
  );
  const units = lines.rows.reduce((sum, row) => sum + Number(row.units ?? 0), 0);
  const sold = await soldSkuLines(shopId, day, day);
  const margin = summarizeMargin(sold.map((row) => ({ revenuePaise: row.revenue_paise, units: row.units, costPaise: row.cost_paise })));
  const dayExpenses = await expensesTotalPaise(shopId, day, day);
  const noCost = await pool.query(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1 AND active = true AND cost_paise IS NULL`, [shopId]);

  const analytics = await getOwnerAnalytics(shopId);
  const alerts = (Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : []).map((raw): PriorityAlert => {
    const row = record(raw);
    return {
      sku: String(row.sku ?? ""),
      name: String(row.name ?? ""),
      on_hand: Number(row.on_hand ?? 0),
      reason: String(row.reason ?? ""),
      suggested_qty: Number(row.suggested_qty ?? 0),
    };
  });
  const reorders = await listReorders(shopId);
  const priorities = buildReorderPriorities(
    alerts,
    reorders.map((row) => ({
      id: String(row.id),
      sku: String(row.sku),
      status: String(row.status),
      suggested_qty: Number(row.suggested_qty ?? 0),
    })),
  );
  const low = alerts.filter((alert) => alert.on_hand > 0);
  const out = await pool.query(
    `SELECT name FROM products WHERE shop_id = $1 AND active = true AND on_hand <= 0 ORDER BY name ASC`,
    [shopId],
  );

  // Current state, not a 7-day window: orders at "choose payment" or "UPI draft" right now. Same statuses as the
  // Owner AI list_orders "waiting for payment" alias. (Held/UPI counts in Analytics are a different metric.)
  const waiting = await pool.query(
    `SELECT count(*)::int AS n, coalesce(sum(total_paise), 0)::bigint AS value
     FROM orders WHERE shop_id = $1 AND status = ANY($2::text[])`,
    [shopId, [...WAITING_FOR_PAYMENT_STATUSES]],
  );

  const owed = await listBalances(shopId, { sort: "balance", limit: TOP_N });
  const overdueCustomers = await listBalances(shopId, { olderThanDays: OVERDUE_UDHAAR_DAYS, limit: 1 });

  const payables = await payablesTotals(shopId);
  const soonLimit = shopCalendarDay(new Date(now.getTime() + VENDOR_SOON_DAYS * 24 * 60 * 60 * 1000));
  const dues = await vendorDues(shopId, { sort: "due", limit: 100 });
  const dueSoon = dues.items
    .filter((vendor) => vendor.next_due_date !== null && vendor.next_due_date >= today && vendor.next_due_date <= soonLimit)
    .slice(0, TOP_N)
    .map((vendor) => ({ name: vendor.name, balance_paise: vendor.balance_paise, due_date: vendor.next_due_date as string }));

  const unmatched = await listUnmatchedPhrases(shopId, TOP_N);

  return {
    shop_name: String(shop.rows[0]?.name ?? "Your shop"),
    day,
    today,
    sales: {
      order_count: orders.rows.length,
      units,
      value_paise: split.totalPaise,
      paid_paise: split.paidPaise,
      paid_count: split.paidCount,
      held_paise: split.heldPaise,
      held_count: split.heldCount,
      credit_paise: split.creditPaise,
      credit_count: split.creditCount,
    },
    margin: {
      margin_paise: margin.marginPaise,
      margin_percent: margin.marginPercent,
      skus_without_cost: Number(noCost.rows[0]?.n ?? 0),
      estimated_cost_skus: sold.filter((row) => row.cost_paise != null && row.cost_is_placeholder).length,
      expenses_paise: dayExpenses,
      actual_profit_paise: margin.marginPaise == null ? null : margin.marginPaise - dayExpenses,
    },
    low_stock: low.slice(0, TOP_N).map((alert) => ({ name: alert.name, on_hand: alert.on_hand })),
    low_stock_count: low.length,
    out_of_stock: out.rows.slice(0, TOP_N).map((row) => ({ name: String(row.name) })),
    out_of_stock_count: out.rows.length,
    reorder_drafts_waiting: priorities.filter((row) => row.state === "draft_pending").length,
    purchase_orders_open: priorities.filter((row) => row.state === "po_open").length,
    waiting_payment: { count: Number(waiting.rows[0]?.n ?? 0), value_paise: Number(waiting.rows[0]?.value ?? 0) },
    udhaar: {
      total_paise: owed.total_outstanding_paise,
      customers: owed.total,
      overdue_customers: overdueCustomers.total,
      top: owed.items.map((item) => ({ name: item.name, balance_paise: item.balance_paise })),
    },
    vendors: {
      total_paise: payables.total_outstanding_paise,
      vendors_owed: payables.vendors_owed,
      overdue_paise: payables.total_overdue_paise,
      due_soon: dueSoon,
    },
    unmatched: unmatched.map((row) => ({ phrase: row.phrase, count: row.count })),
    upi_vpa_missing: upiVpaNeedsSetup(shop.rows[0] ? String(shop.rows[0].upi_vpa ?? "") : ""),
  };
}

const money = formatPaiseDisplay;

/** Brief text in the owner's language. Sections with nothing to say are left out. */
export function renderBrief(data: BriefData, language: ChatLanguagePreference | string | null | undefined): string {
  const t = BRIEF_TEXTS[parseChatLanguagePreference(language, "hinglish")];
  const out: string[] = [t.head(data.shop_name, data.day)];
  const s = data.sales;
  if (s.order_count > 0) {
    out.push(t.sales(s.order_count, s.units, money(s.value_paise)));
    const parts: string[] = [];
    if (s.paid_count > 0) parts.push(`${t.paid} ${money(s.paid_paise)}`);
    if (s.held_count > 0) parts.push(`${t.held} ${money(s.held_paise)}`);
    if (s.credit_count > 0) parts.push(`${t.credit} ${money(s.credit_paise)}`);
    if (parts.length > 0) out.push(parts.join(", ") + ".");
  } else if (s.units === 0) {
    out.push(t.noSales);
  }
  if (s.order_count > 0 || s.units > 0) {
    if (data.margin.margin_paise !== null && data.margin.margin_percent !== null) {
      out.push(t.margin(money(data.margin.margin_paise), String(data.margin.margin_percent)));
      if (data.margin.actual_profit_paise != null) {
        out.push(t.actualProfit(money(data.margin.expenses_paise ?? 0), money(data.margin.actual_profit_paise)));
      }
    }
    if (data.margin.skus_without_cost > 0) out.push(t.marginMissing(data.margin.skus_without_cost));
    if (data.margin.estimated_cost_skus > 0) out.push(t.marginEstimated(data.margin.estimated_cost_skus));
  }
  const names = (rows: Array<{ name: string }>, total: number) =>
    rows.map((row) => row.name).join(", ") + (total > rows.length ? ` +${total - rows.length}` : "");
  if (data.out_of_stock_count > 0) out.push(t.outOfStock(data.out_of_stock_count, names(data.out_of_stock, data.out_of_stock_count)));
  if (data.low_stock_count > 0) out.push(t.lowStock(data.low_stock_count, names(data.low_stock, data.low_stock_count)));
  if (data.reorder_drafts_waiting > 0) out.push(t.reorderDrafts(data.reorder_drafts_waiting));
  if (data.purchase_orders_open > 0) out.push(t.poOpen(data.purchase_orders_open));
  if (data.waiting_payment.count > 0) out.push(t.waiting(data.waiting_payment.count, money(data.waiting_payment.value_paise)));
  if (data.udhaar.total_paise > 0) {
    out.push(t.udhaar(money(data.udhaar.total_paise), data.udhaar.customers));
    if (data.udhaar.overdue_customers > 0) out.push(t.udhaarOverdue(data.udhaar.overdue_customers));
    if (data.udhaar.top.length > 0) out.push(t.udhaarTop(data.udhaar.top.map((row) => `${row.name} ${money(row.balance_paise)}`).join(", ")));
  }
  if (data.vendors.total_paise > 0) {
    out.push(t.vendorsOwed(money(data.vendors.total_paise), data.vendors.vendors_owed));
    if (data.vendors.overdue_paise > 0) out.push(t.vendorsOverdue(money(data.vendors.overdue_paise)));
    if (data.vendors.due_soon.length > 0) {
      out.push(t.vendorsSoon(data.vendors.due_soon.map((row) => `${row.name} ${money(row.balance_paise)} (${row.due_date})`).join(", ")));
    }
  }
  if (data.upi_vpa_missing) out.push(t.upiMissing);
  if (data.unmatched.length > 0) out.push(t.unmatched(data.unmatched.map((row) => `"${row.phrase}" x${row.count}`).join(", ")));
  const attention =
    data.out_of_stock_count + data.low_stock_count + data.reorder_drafts_waiting + data.purchase_orders_open + data.waiting_payment.count +
    data.udhaar.customers + data.vendors.vendors_owed + (data.upi_vpa_missing ? 1 : 0);
  if (s.order_count === 0 && s.units === 0 && attention === 0 && data.unmatched.length === 0) out.push(t.quiet);
  return out.join("\n");
}

/** One English sentence for the Owner AI to quote. Figures are the same ones rendered in the brief. */
export function briefSummarySentence(data: BriefData): string {
  const s = data.sales;
  const parts = [
    s.order_count > 0
      ? `On ${data.day} you had ${s.order_count} order${s.order_count === 1 ? "" : "s"} worth ${money(s.value_paise)}`
      : `On ${data.day} you had no orders`,
  ];
  if (data.udhaar.total_paise > 0) parts.push(`customers owe you ${money(data.udhaar.total_paise)}`);
  if (data.vendors.total_paise > 0) parts.push(`you owe vendors ${money(data.vendors.total_paise)}`);
  if (data.upi_vpa_missing) parts.push("the shop UPI ID is not set, so UPI payments cannot reach you");
  return `${parts.join("; ")}.`;
}
