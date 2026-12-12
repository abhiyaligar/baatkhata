/**
 * Owner AI read-only report tools (Tier 1): margin, customers, hours, sales by period,
 * slow movers, vendors and order lists. Every number comes from SQL or the shared
 * Analytics helpers in lib/analytics.ts; every result carries a ready summary_sentence.
 * Owner-only: names are listed in lib/counter-guardrails.ts.
 */
import { expensesTotalPaise } from "./owner-expenses";
import { soldSkuLines } from "./sales-source";
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import {
  COUNTED_ORDER_STATUSES,
  PAID_ORDER_STATUSES,
  bucketHourlySales,
  formatPaiseDisplay,
  rankTopCustomers,
  splitPaidHeld,
  summarizeMargin,
} from "./analytics";
import { hasIndicScript, phoneticKey, transliterateIndic } from "./agent/translit";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { orderStatusLabel } from "./order-labels";
import { getCustomerLedger, listBalances } from "./udhaar";
import { SHOP_TIMEZONE, sqlShopDate, sqlShopToday } from "./shop-time";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SPAN_DAYS = 366;

type Row = Record<string, unknown>;

export type ReportToolResult = {
  ok: boolean;
  content: string;
  summary: string;
  /** list_orders: the listed order ids, kept in the chat session for "approve all". */
  session_patch?: { order_ids: string[] };
};

export type ReportPeriod = { from: string; to: string; label: string; days: number };

const PERIOD_PROP = {
  type: "string",
  description: "today, yesterday, 7d, 30d, or custom (then pass from and to as YYYY-MM-DD). Default 7d.",
};
const FROM_PROP = { type: "string", description: "Start day YYYY-MM-DD (custom period)" };
const TO_PROP = { type: "string", description: "End day YYYY-MM-DD, inclusive (custom period)" };

export const OWNER_REPORT_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "margin_report",
      description:
        "Revenue, cost (products.cost_paise), Counter profit (sales minus cost of goods) and Actual profit (Counter profit minus expenses) side by side, margin percent for a period, plus best and worst margin SKUs and the SKUs sold that have no cost set. Use for any profit / margin question and always give both profit figures. Read-only.",
      parameters: {
        type: "object",
        properties: { period: PERIOD_PROP, from: FROM_PROP, to: TO_PROP },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "top_customers",
      description:
        "Top customers by counted order value for a period (same ranking as Analytics). Use for best / biggest customers.",
      parameters: {
        type: "object",
        properties: {
          period: PERIOD_PROP,
          from: FROM_PROP,
          to: TO_PROP,
          limit: { type: "number", description: "Max customers (default 5, max 25)" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "customer_history",
      description:
        "One customer's orders: totals, status counts, last orders and most bought SKUs. Pass a name (fuzzy) or phone. If several customers match, the result is ambiguous and you must ask which one.",
      parameters: {
        type: "object",
        properties: { name_or_phone: { type: "string", description: "Customer name or phone number" } },
        required: ["name_or_phone"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sales_by_hour",
      description:
        "Counted order count and value per shop-local hour for a period, with the busiest hour. Use for busiest time / peak hour questions.",
      parameters: {
        type: "object",
        properties: { period: PERIOD_PROP, from: FROM_PROP, to: TO_PROP },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sales_period",
      description:
        "Units sold and sales value (sales_daily x current price) plus, separately, the count and value of counted orders over a period, grouped by day or by sku. Use for sales this month / between two dates / best sellers over a period.",
      parameters: {
        type: "object",
        properties: {
          period: PERIOD_PROP,
          from: FROM_PROP,
          to: TO_PROP,
          group_by: { type: "string", enum: ["day", "sku"], description: "day (default) or sku" },
          limit: { type: "number", description: "Max SKU rows when group_by=sku (default 15, max 50)" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "slow_movers",
      description:
        "Active SKUs with no sales in the last N days (default 30), with on_hand and the last day each sold. Use for '30 din se nahi bike', dead stock, what has not sold in N days.",
      parameters: {
        type: "object",
        properties: {
          days: { type: "number", description: "Look-back days (default 30, max 365)" },
          limit: { type: "number", description: "Max SKUs (default 25, max 50)" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_vendor",
      description:
        "One vendor: lead time, phone / email / preferred channel, products supplied and open purchase orders. Pass a name (fuzzy) or id. If several vendors match, the result is ambiguous and you must ask which one.",
      parameters: {
        type: "object",
        properties: { name_or_id: { type: "string", description: "Vendor name or id" } },
        required: ["name_or_id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_orders",
      description:
        "Orders in a period with counts per status label, optionally filtered by status. Status filter accepts the label or key: needs name, needs answer, anything else, choose payment, cash on delivery (also accepts held at counter, counter, COD), UPI draft, paid, on credit (udhaar), cancelled, rejected. Also waiting_for_payment / unpaid / pending (choose payment and UPI draft together). For pending or unpaid orders pass a wide period such as 30d: they are not limited to today. Say each status_label as given.",
      parameters: {
        type: "object",
        properties: {
          status: { type: "string", description: "Optional status label or key. Default all." },
          period: PERIOD_PROP,
          from: FROM_PROP,
          to: TO_PROP,
          limit: { type: "number", description: "Max orders listed (default 15, max 30)" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "udhaar_balances",
      description:
        "Who owes the shop money (udhaar / udhar / khata / baaki). Customers with a balance, biggest first, with total outstanding. Filter with min_amount_rupees or older_than_days (oldest unpaid credit). Read-only. Quote summary_sentence; never add amounts yourself.",
      parameters: {
        type: "object",
        properties: {
          limit: { type: "number", description: "Max customers listed (default 10, max 50)" },
          min_amount_rupees: { type: "number", description: "Only balances of at least this many rupees" },
          older_than_days: { type: "number", description: "Only customers whose oldest unpaid credit is older than this many days" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "customer_udhaar",
      description:
        "One customer's udhaar: balance, oldest unpaid age and the latest ledger entries. Pass name (fuzzy) or phone. If several customers match, the result is ambiguous: ask which one. Read-only.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Customer name (fuzzy)" },
          phone: { type: "string", description: "Customer phone, at least the last 6 digits" },
        },
        additionalProperties: false,
      },
    },
  },
];

export const REPORT_TOOL_NAMES: readonly string[] = OWNER_REPORT_TOOLS.map((tool) => tool.function.name);

export const REPORT_SYSTEM_ADDON = `Report tools (read-only): margin_report for profit and margin (always say both Counter profit and Actual profit, and which SKUs have no cost set); top_customers; customer_history; sales_by_hour; sales_period (group_by day or sku; units_total and sales_value_* come from one source, orders and order_value_* are the separate recorded orders, so never pair units with order value); slow_movers(days) for "30 din se nahi bike"; get_vendor; list_orders (say status_label as given, use the counts); udhaar_balances and customer_udhaar for who owes money.
Quote each result's numbers exactly (summary_sentence carries the facts; in a non-English reply restate them in that language). Never compute your own totals. If a result has ambiguous=true, ask the owner which candidate they mean and do not guess.`;

// ---------------------------------------------------------------------------
// Pure helpers

function addDaysIso(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d!));
  utc.setUTCDate(utc.getUTCDate() + delta);
  return utc.toISOString().slice(0, 10);
}

function spanDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

function validIso(day: string): boolean {
  if (!ISO_DAY.test(day)) return false;
  return !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
}

/** Resolve a period argument set against shop today. Returns an error string when invalid. */
export function resolvePeriod(
  args: { period?: unknown; from?: unknown; to?: unknown },
  shopToday: string,
): ReportPeriod | { error: string } {
  const from = typeof args.from === "string" ? args.from.trim() : "";
  const to = typeof args.to === "string" ? args.to.trim() : "";
  const raw = typeof args.period === "string" ? args.period.trim().toLowerCase() : "";
  const period = raw || (from || to ? "custom" : "7d");
  const make = (f: string, t: string, label: string): ReportPeriod => ({ from: f, to: t, label, days: spanDays(f, t) });
  if (period === "today" || period === "aaj") return make(shopToday, shopToday, "today");
  if (period === "yesterday" || period === "kal") {
    const day = addDaysIso(shopToday, -1);
    return make(day, day, "yesterday");
  }
  if (period === "7d") return make(addDaysIso(shopToday, -6), shopToday, "last 7 days");
  if (period === "30d") return make(addDaysIso(shopToday, -29), shopToday, "last 30 days");
  if (period === "custom") {
    if (!validIso(from) || !validIso(to)) return { error: "custom period needs from and to as YYYY-MM-DD" };
    if (from > to) return { error: "from must not be after to" };
    if (spanDays(from, to) > MAX_SPAN_DAYS) return { error: `period is longer than ${MAX_SPAN_DAYS} days` };
    return make(from, to, `${from} to ${to}`);
  }
  return { error: "period must be today, yesterday, 7d, 30d or custom" };
}

function isPeriodError(value: ReportPeriod | { error: string }): value is { error: string } {
  return "error" in value;
}

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

function norm(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

export type NameMatch<T> =
  | { kind: "none" }
  | { kind: "one"; item: T }
  | { kind: "ambiguous"; items: T[] };

/** One sound key per word: Indic script is transliterated first, and v/w are dropped so "gauda" and "Gowda" agree. */
function soundKeys(text: string): string[] {
  return transliterateIndic(text)
    .split(/\s+/)
    .map((word) => phoneticKey(word.replace(/[vw]/gi, "")))
    .filter(Boolean);
}

/** Fuzzy name match: exact, then contains, then every token contained, then small edit distance, then sound-alike for names in Indian scripts. */
export function matchByName<T extends { name: string }>(needleRaw: string, items: T[]): NameMatch<T> {
  const needle = norm(needleRaw);
  if (!needle) return { kind: "none" };
  const tokens = needle.split(" ");
  const tiers: T[][] = [[], [], [], [], []];
  // A name typed in Devanagari, Kannada, etc. is compared with Latin names by sound ("हरीश गौड़ा" is "Harish Gowda").
  const needleIndic = hasIndicScript(needleRaw);
  const needleKeys = soundKeys(needleRaw);
  for (const item of items) {
    const name = norm(item.name);
    if (name === needle) tiers[0]!.push(item);
    else if (name.includes(needle)) tiers[1]!.push(item);
    else if (tokens.every((token) => name.includes(token))) tiers[2]!.push(item);
    else {
      const nameTokens = name.split(" ");
      const limit = Math.max(1, Math.floor(needle.length / 4));
      const close =
        editDistance(name, needle) <= limit ||
        tokens.every((token) => nameTokens.some((nt) => editDistance(nt, token) <= Math.max(1, Math.floor(token.length / 4))));
      if (close) tiers[3]!.push(item);
      else if (needleKeys.length > 0 && (needleIndic || hasIndicScript(item.name))) {
        const itemKeys = soundKeys(item.name);
        if (needleKeys.every((key) => itemKeys.includes(key))) tiers[4]!.push(item);
      }
    }
  }
  const hit = tiers.find((tier) => tier.length > 0);
  if (!hit) return { kind: "none" };
  if (hit.length === 1) return { kind: "one", item: hit[0]! };
  return { kind: "ambiguous", items: hit.slice(0, 6) };
}

export type MarginSkuLine = {
  sku: string;
  name: string;
  units: number;
  revenue_paise: number;
  cost_paise: number | null;
  cost_is_placeholder?: boolean;
};

/** Normalize a free-text status or label into an orders.status key, or null when unknown. */
export function resolveOrderStatus(input: string): string | null {
  const text = norm(input);
  if (!text || text === "all" || text === "any") return "all";
  const aliases: Record<string, string> = {
    "needs name": "needs_name",
    "needs answer": "needs_clarification",
    "needs an answer": "needs_clarification",
    "needs clarification": "needs_clarification",
    "anything else": "confirming_done",
    "confirming done": "confirming_done",
    "choose payment": "awaiting_payment_choice",
    "awaiting payment choice": "awaiting_payment_choice",
    "held at counter": "held_for_counter",
    "cash on delivery": "held_for_counter",
    "cash on delivery (held)": "held_for_counter",
    cod: "held_for_counter",
    counter: "held_for_counter",
    "held for counter": "held_for_counter",
    held: "held_for_counter",
    "upi draft": "upi_draft",
    "upi draft ready": "upi_draft",
    confirmed: "confirmed",
    paid: "paid",
    cancelled: "cancelled",
    canceled: "cancelled",
    rejected: "rejected",
    "on credit": "on_credit",
    udhaar: "on_credit",
    credit: "on_credit",
  };
  if (aliases[text]) return aliases[text]!;
  const key = text.replaceAll(" ", "_");
  return Object.values(aliases).includes(key) ? key : null;
}

/** Phrases for orders where the customer has not paid yet: both choose-payment and UPI draft. */
const WAITING_FOR_PAYMENT = new Set(["waiting for payment", "payment pending", "pending payment", "unpaid", "awaiting payment", "pending", "pending orders", "all pending"]);
const WAITING_FOR_PAYMENT_STATUSES = ["awaiting_payment_choice", "upi_draft"];

/** Status keys a list_orders filter matches. Empty list means all orders, null means unknown text. */
export function resolveOrderStatusKeys(input: string): string[] | null {
  if (WAITING_FOR_PAYMENT.has(norm(input))) return [...WAITING_FOR_PAYMENT_STATUSES];
  const single = resolveOrderStatus(input);
  if (single == null) return null;
  return single === "all" ? [] : [single];
}

/**
 * Counter profit = sales - cost of goods (profit_paise, as before). Actual profit = Counter profit - expenses for the
 * same period (expensesPaise, from lib/owner-expenses.ts). Both are reported side by side.
 */
export function buildMarginReport(period: ReportPeriod, lines: MarginSkuLine[], expensesPaise = 0) {
  const totalRevenue = lines.reduce((sum, line) => sum + line.revenue_paise, 0);
  const summary = summarizeMargin(
    lines.map((line) => ({ revenuePaise: line.revenue_paise, units: line.units, costPaise: line.cost_paise })),
  );
  const covered = lines.filter((line) => line.cost_paise != null);
  const coveredRevenue = covered.reduce((sum, line) => sum + line.revenue_paise, 0);
  const costPaise = covered.reduce((sum, line) => sum + Math.round((line.cost_paise ?? 0) * line.units), 0);
  const ranked = covered
    .filter((line) => line.revenue_paise > 0)
    .map((line) => {
      const profit = line.revenue_paise - Math.round((line.cost_paise ?? 0) * line.units);
      return {
        sku: line.sku,
        name: line.name,
        units: line.units,
        revenue_paise: line.revenue_paise,
        profit_paise: profit,
        margin_percent: Math.round((profit / line.revenue_paise) * 1000) / 10,
      };
    })
    .sort((a, b) => b.margin_percent - a.margin_percent || a.sku.localeCompare(b.sku));
  const best = ranked.slice(0, 3);
  const worst = [...ranked].reverse().slice(0, 3);
  const missing = lines
    .filter((line) => line.cost_paise == null)
    .sort((a, b) => b.revenue_paise - a.revenue_paise || a.sku.localeCompare(b.sku))
    .map((line) => ({ sku: line.sku, name: line.name, units: line.units, revenue_paise: line.revenue_paise }));

  const placeholder = covered.filter((line) => line.cost_is_placeholder === true);
  let sentence: string;
  if (lines.length === 0) {
    sentence = `No counted sales in ${period.label}, so there is no margin to report.`;
  } else if (summary.marginPaise == null) {
    sentence = `${formatPaiseDisplay(totalRevenue)} revenue in ${period.label}, but no sold SKU has a cost set, so margin cannot be worked out.`;
  } else {
    sentence = `${period.label}: revenue ${formatPaiseDisplay(totalRevenue)}, cost ${formatPaiseDisplay(costPaise)} on SKUs with a cost, profit ${formatPaiseDisplay(summary.marginPaise)}, margin ${summary.marginPercent}%.`;
    if (missing.length > 0) {
      sentence += ` ${missing.length} sold SKU${missing.length === 1 ? " has" : "s have"} no cost set and ${missing.length === 1 ? "is" : "are"} left out of the margin.`;
    }
    if (placeholder.length > 0) {
      sentence += ` ${placeholder.length} SKU${placeholder.length === 1 ? " uses" : "s use"} an estimated cost (85% of price, not entered by the owner), so the margin is an estimate.`;
    }
    const actual = summary.marginPaise - expensesPaise;
    sentence += ` Counter profit (sales minus cost of goods) is ${formatPaiseDisplay(summary.marginPaise)}, expenses are ${formatPaiseDisplay(expensesPaise)}, so Actual profit (Counter profit minus expenses) is ${formatPaiseDisplay(actual)}.`;
    sentence += " Revenue is units sold times the current price.";
  }
  if (summary.marginPaise == null && expensesPaise > 0) {
    sentence += ` Expenses in ${period.label} were ${formatPaiseDisplay(expensesPaise)}.`;
  }
  return {
    period,
    revenue_paise: totalRevenue,
    revenue_display: formatPaiseDisplay(totalRevenue),
    covered_revenue_paise: coveredRevenue,
    cost_paise: costPaise,
    cost_display: formatPaiseDisplay(costPaise),
    profit_paise: summary.marginPaise,
    profit_display: summary.marginDisplay,
    counter_profit_paise: summary.marginPaise,
    counter_profit_display: summary.marginDisplay,
    expenses_paise: expensesPaise,
    expenses_display: formatPaiseDisplay(expensesPaise),
    actual_profit_paise: summary.marginPaise == null ? null : summary.marginPaise - expensesPaise,
    actual_profit_display: summary.marginPaise == null ? null : formatPaiseDisplay(summary.marginPaise - expensesPaise),
    margin_percent: summary.marginPercent,
    covered_share: summary.coveredShare,
    best_margin_skus: best,
    worst_margin_skus: worst,
    missing_cost_skus: missing,
    placeholder_cost_skus: placeholder.map((line) => ({ sku: line.sku, name: line.name })),
    revenue_basis: "units sold x current price",
    summary_sentence: sentence,
  };
}

// ---------------------------------------------------------------------------
// DB helpers

function assertUuid(value: string): void {
  if (!UUID_RE.test(value)) throw new HttpError(400, "shop_id must be a uuid");
}

async function query(sql: string, params: unknown[] = []): Promise<Row[]> {
  const result = await getPool().query(sql, params);
  return result.rows;
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new HttpError(400, "Tool arguments were not valid JSON");
  }
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n === 0) return fallback;
  return Math.min(max, Math.max(min, n));
}

function result(payload: Record<string, unknown> & { summary_sentence: string }, ok = true): ReportToolResult {
  return { ok, content: JSON.stringify(payload), summary: payload.summary_sentence };
}

function fail(error: string): ReportToolResult {
  return result({ error, summary_sentence: error }, false);
}

async function shopToday(): Promise<string> {
  const rows = await query(`SELECT to_char(${sqlShopToday()}, 'YYYY-MM-DD') AS d`);
  return String(rows[0]?.d ?? new Date().toISOString().slice(0, 10));
}

async function periodFrom(args: Record<string, unknown>): Promise<{ today: string; period: ReportPeriod } | { error: string }> {
  const today = await shopToday();
  const period = resolvePeriod(args, today);
  if (isPeriodError(period)) return period;
  return { today, period };
}

const COUNTED = [...COUNTED_ORDER_STATUSES] as string[];

// ---------------------------------------------------------------------------
// Tools

export async function marginReportTool(shopId: string, args: Record<string, unknown>): Promise<ReportToolResult> {
  const p = await periodFrom(args);
  if ("error" in p) return fail(p.error);
  // Sales source: sales_daily units x current price (lib/sales-source.ts), the same as Analytics and best_margin_items.
  const [sold, expenses] = await Promise.all([soldSkuLines(shopId, p.period.from, p.period.to), expensesTotalPaise(shopId, p.period.from, p.period.to)]);
  const report = buildMarginReport(p.period, sold, expenses);
  return result(report);
}

export async function topCustomersTool(shopId: string, args: Record<string, unknown>): Promise<ReportToolResult> {
  const p = await periodFrom(args);
  if ("error" in p) return fail(p.error);
  const limit = clampInt(args.limit, 5, 1, 25);
  const rows = await query(
    `SELECT o.status, o.total_paise, o.customer_id, c.name AS customer_name
     FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.shop_id = $1 AND o.status = ANY($4::text[])
       AND ${sqlShopDate("o.created_at")} BETWEEN $2::date AND $3::date`,
    [shopId, p.period.from, p.period.to, COUNTED],
  );
  const ranked = rankTopCustomers(
    rows.map((row) => ({
      customerId: row.customer_id ? String(row.customer_id) : null,
      customerName: row.customer_name ? String(row.customer_name) : null,
      status: String(row.status),
      totalPaise: Number(row.total_paise ?? 0),
    })),
    limit,
  );
  const sentence =
    ranked.length === 0
      ? `No customer orders counted in ${p.period.label}.`
      : `Top customer in ${p.period.label} is ${ranked[0]!.name} with ${ranked[0]!.orderCount} order${ranked[0]!.orderCount === 1 ? "" : "s"} worth ${ranked[0]!.valueDisplay}.`;
  return result({
    period: p.period,
    customers: ranked.map((row, i) => ({
      rank: i + 1,
      name: row.name,
      order_count: row.orderCount,
      value_paise: row.valuePaise,
      value_display: row.valueDisplay,
    })),
    summary_sentence: sentence,
  });
}

export async function customerHistoryTool(shopId: string, args: Record<string, unknown>): Promise<ReportToolResult> {
  const needle = typeof args.name_or_phone === "string" ? args.name_or_phone.trim() : "";
  if (!needle) return fail("name_or_phone is required");
  const customers = await query(
    `SELECT c.id, c.name, c.phone, c.language,
            (SELECT count(*)::int FROM orders o WHERE o.customer_id = c.id) AS order_count
     FROM customers c WHERE c.shop_id = $1 ORDER BY c.name ASC LIMIT 5000`,
    [shopId],
  );
  const digits = needle.replace(/\D/g, "");
  type Cust = { id: string; name: string; phone: string | null; language: string; order_count: number };
  const items: Cust[] = customers.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    phone: row.phone ? String(row.phone) : null,
    language: String(row.language ?? ""),
    order_count: Number(row.order_count ?? 0),
  }));
  let match: NameMatch<Cust>;
  if (digits.length >= 6) {
    const hits = items.filter((c) => c.phone && c.phone.replace(/\D/g, "").endsWith(digits));
    match = hits.length === 0 ? { kind: "none" } : hits.length === 1 ? { kind: "one", item: hits[0]! } : { kind: "ambiguous", items: hits.slice(0, 6) };
  } else {
    match = matchByName(needle, items);
  }
  if (match.kind === "none") {
    return result({ found: false, summary_sentence: `No customer matched "${needle}".` }, false);
  }
  if (match.kind === "ambiguous") {
    const candidates = match.items.map((c) => ({
      name: c.name,
      phone_last4: c.phone ? c.phone.replace(/\D/g, "").slice(-4) : null,
      order_count: c.order_count,
    }));
    return result({
      ambiguous: true,
      candidates,
      candidate_count: candidates.length,
      question: `Which customer do you mean: ${candidates.map((c) => c.name + (c.phone_last4 ? ` (phone ending ${c.phone_last4})` : "")).join(", ")}?`,
      summary_sentence: `More than one customer matches "${needle}". Ask which one.`,
    });
  }
  const customer = match.item;
  const orders = await query(
    `SELECT o.id, o.status, o.total_paise, o.created_at, to_char(${sqlShopDate("o.created_at")}, 'YYYY-MM-DD') AS day
     FROM orders o WHERE o.shop_id = $1 AND o.customer_id = $2
     ORDER BY o.created_at DESC, o.id DESC`,
    [shopId, customer.id],
  );
  const byStatus = new Map<string, number>();
  for (const order of orders) byStatus.set(String(order.status), (byStatus.get(String(order.status)) ?? 0) + 1);
  const split = splitPaidHeld(
    orders.map((o) => ({ status: String(o.status), totalPaise: Number(o.total_paise ?? 0) })),
  );
  const counted = orders.filter((o) => COUNTED.includes(String(o.status)));
  const countedPaise = counted.reduce((sum, o) => sum + Number(o.total_paise ?? 0), 0);
  const boughtRows = await query(
    `SELECT p.sku, p.name, sum(CASE WHEN l.decision = 'part_fill' THEN l.fulfilled_qty ELSE l.qty END)::numeric AS units
     FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN products p ON p.id = l.product_id
     WHERE o.shop_id = $1 AND o.customer_id = $2 AND o.status = ANY($3::text[]) AND l.decision IN ('accept', 'part_fill')
     GROUP BY p.sku, p.name ORDER BY units DESC, p.sku ASC LIMIT 5`,
    [shopId, customer.id, COUNTED],
  );
  const last = orders[0];
  const sentence =
    orders.length === 0
      ? `${customer.name} has no orders yet.`
      : `${customer.name} has ${orders.length} order${orders.length === 1 ? "" : "s"}, ${counted.length} counted worth ${formatPaiseDisplay(countedPaise)} (paid ${split.paidDisplay}, held ${split.heldDisplay}, on credit ${split.creditDisplay}). Last order on ${String(last!.day)}.`;
  return result({
    customer: { name: customer.name, phone: customer.phone, language: customer.language },
    order_count: orders.length,
    counted_order_count: counted.length,
    counted_value_paise: countedPaise,
    counted_value_display: formatPaiseDisplay(countedPaise),
    paid_display: split.paidDisplay,
    held_display: split.heldDisplay,
    credit_display: split.creditDisplay,
    status_counts: [...byStatus.entries()].map(([status, count]) => ({ status_label: orderStatusLabel(status), count })),
    recent_orders: orders.slice(0, 10).map((o) => ({
      day: String(o.day),
      status_label: orderStatusLabel(String(o.status)),
      total_display: formatPaiseDisplay(Number(o.total_paise ?? 0)),
    })),
    top_skus: boughtRows.map((row) => ({ sku: String(row.sku), name: String(row.name), units: Number(row.units ?? 0) })),
    summary_sentence: sentence,
  });
}

export async function salesByHourTool(shopId: string, args: Record<string, unknown>): Promise<ReportToolResult> {
  const p = await periodFrom(args);
  if ("error" in p) return fail(p.error);
  const rows = await query(
    `SELECT o.status, o.total_paise,
            EXTRACT(HOUR FROM (o.created_at AT TIME ZONE '${SHOP_TIMEZONE}'))::int AS hour
     FROM orders o
     WHERE o.shop_id = $1 AND o.status = ANY($4::text[])
       AND ${sqlShopDate("o.created_at")} BETWEEN $2::date AND $3::date`,
    [shopId, p.period.from, p.period.to, COUNTED],
  );
  const hourly = bucketHourlySales(
    rows.map((row) => ({ hour: Number(row.hour ?? 0), status: String(row.status), totalPaise: Number(row.total_paise ?? 0) })),
  );
  const active = hourly.filter((h) => h.orderCount > 0);
  const busiest = [...active].sort((a, b) => b.orderCount - a.orderCount || b.valuePaise - a.valuePaise || a.hour - b.hour)[0];
  const hourText = (h: number) => `${String(h).padStart(2, "0")}:00 to ${String((h + 1) % 24).padStart(2, "0")}:00`;
  const sentence = busiest
    ? `Busiest hour in ${p.period.label} is ${hourText(busiest.hour)} with ${busiest.orderCount} order${busiest.orderCount === 1 ? "" : "s"} worth ${formatPaiseDisplay(busiest.valuePaise)}.`
    : `No counted orders in ${p.period.label}.`;
  return result({
    period: p.period,
    hours: active.map((h) => ({
      hour: h.hour,
      range: hourText(h.hour),
      order_count: h.orderCount,
      value_paise: h.valuePaise,
      value_display: formatPaiseDisplay(h.valuePaise),
    })),
    busiest_hour: busiest ? { hour: busiest.hour, range: hourText(busiest.hour), order_count: busiest.orderCount } : null,
    summary_sentence: sentence,
  });
}

export const SALES_BASIS = "sales_value = units sold (sales_daily) x current selling price";
export const ORDERS_BASIS = "orders = counted orders (held, UPI, confirmed, on credit, paid) with their own total; may be fewer than sales_daily when history has no orders";

export async function salesPeriodTool(shopId: string, args: Record<string, unknown>): Promise<ReportToolResult> {
  const p = await periodFrom(args);
  if ("error" in p) return fail(p.error);
  const groupBy = args.group_by === "sku" ? "sku" : "day";
  // Units and sales value come from one source (sales_daily x current price, lib/sales-source.ts), the same as
  // Analytics margin and margin_report. Orders are a separate, labelled count and value, so demo history that has
  // sales_daily rows but no orders still shows a real sales value.
  const soldLines = await soldSkuLines(shopId, p.period.from, p.period.to);
  const orderTotals = await query(
    `SELECT count(*)::int AS orders, coalesce(sum(total_paise), 0)::bigint AS value
     FROM orders WHERE shop_id = $1 AND status = ANY($4::text[])
       AND ${sqlShopDate("created_at")} BETWEEN $2::date AND $3::date`,
    [shopId, p.period.from, p.period.to, COUNTED],
  );
  const units = soldLines.reduce((sum, line) => sum + line.units, 0);
  const salesPaise = soldLines.reduce((sum, line) => sum + line.revenue_paise, 0);
  const orderCount = Number(orderTotals[0]?.orders ?? 0);
  const valuePaise = Number(orderTotals[0]?.value ?? 0);
  const totalsFields = {
    units_total: units,
    sales_value_paise: salesPaise,
    sales_value_display: formatPaiseDisplay(salesPaise),
    sales_basis: SALES_BASIS,
    order_count: orderCount,
    order_value_paise: valuePaise,
    order_value_display: formatPaiseDisplay(valuePaise),
    orders_basis: ORDERS_BASIS,
  };
  const head = `Sales in ${p.period.label}: ${units} units sold, worth ${formatPaiseDisplay(salesPaise)} (units x current price). Orders recorded: ${orderCount} order${orderCount === 1 ? "" : "s"} worth ${formatPaiseDisplay(valuePaise)}`;
  if (groupBy === "sku") {
    const limit = clampInt(args.limit, 15, 1, 50);
    const rows = await query(
      `SELECT p.sku, p.name, sum(sd.qty)::numeric AS units, round(sum(sd.qty * p.price_paise))::bigint AS revenue
       FROM sales_daily sd JOIN products p ON p.id = sd.product_id
       WHERE sd.shop_id = $1 AND sd.qty > 0 AND sd.day BETWEEN $2::date AND $3::date
       GROUP BY p.sku, p.name HAVING sum(sd.qty) > 0
       ORDER BY units DESC, p.sku ASC LIMIT $4`,
      [shopId, p.period.from, p.period.to, limit],
    );
    const top = rows[0];
    return result({
      period: p.period,
      group_by: "sku",
      ...totalsFields,
      skus: rows.map((r) => ({
        sku: String(r.sku),
        name: String(r.name),
        units: Number(r.units ?? 0),
        sales_value_paise: Number(r.revenue ?? 0),
        sales_value_display: formatPaiseDisplay(Number(r.revenue ?? 0)),
      })),
      summary_sentence: top
        ? `${head}. Best seller is ${String(top.name)} (${String(top.sku)}) with ${Number(top.units)} units.`
        : `${head}.`,
    });
  }
  const dayUnits = await query(
    `SELECT to_char(sd.day, 'YYYY-MM-DD') AS day, sum(sd.qty)::numeric AS units,
            round(sum(sd.qty * p.price_paise))::bigint AS revenue
     FROM sales_daily sd JOIN products p ON p.id = sd.product_id
     WHERE sd.shop_id = $1 AND sd.qty > 0 AND sd.day BETWEEN $2::date AND $3::date
     GROUP BY sd.day ORDER BY sd.day ASC`,
    [shopId, p.period.from, p.period.to],
  );
  const dayOrders = await query(
    `SELECT to_char(${sqlShopDate("created_at")}, 'YYYY-MM-DD') AS day, count(*)::int AS orders,
            coalesce(sum(total_paise), 0)::bigint AS value
     FROM orders WHERE shop_id = $1 AND status = ANY($4::text[])
       AND ${sqlShopDate("created_at")} BETWEEN $2::date AND $3::date
     GROUP BY 1 ORDER BY 1 ASC`,
    [shopId, p.period.from, p.period.to, COUNTED],
  );
  type DayRow = { day: string; units: number; sales_value_paise: number; order_count: number; value_paise: number };
  const days = new Map<string, DayRow>();
  for (const r of dayUnits) {
    days.set(String(r.day), { day: String(r.day), units: Number(r.units ?? 0), sales_value_paise: Number(r.revenue ?? 0), order_count: 0, value_paise: 0 });
  }
  for (const r of dayOrders) {
    const row = days.get(String(r.day)) ?? { day: String(r.day), units: 0, sales_value_paise: 0, order_count: 0, value_paise: 0 };
    row.order_count = Number(r.orders ?? 0);
    row.value_paise = Number(r.value ?? 0);
    days.set(row.day, row);
  }
  const series = [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
  return result({
    period: p.period,
    group_by: "day",
    ...totalsFields,
    days: series.map((d) => ({
      ...d,
      sales_value_display: formatPaiseDisplay(d.sales_value_paise),
      value_display: formatPaiseDisplay(d.value_paise),
    })),
    summary_sentence: `${head}.`,
  });
}

export async function slowMoversTool(shopId: string, args: Record<string, unknown>): Promise<ReportToolResult> {
  const days = clampInt(args.days, 30, 1, 365);
  const limit = clampInt(args.limit, 25, 1, 50);
  const today = await shopToday();
  const from = addDaysIso(today, -(days - 1));
  const rows = await query(
    `SELECT p.sku, p.name, p.on_hand,
            to_char((SELECT max(sd.day) FROM sales_daily sd WHERE sd.product_id = p.id AND sd.qty > 0), 'YYYY-MM-DD') AS last_sold_day
     FROM products p
     WHERE p.shop_id = $1 AND p.active = true
       AND NOT EXISTS (
         SELECT 1 FROM sales_daily sd
         WHERE sd.product_id = p.id AND sd.qty > 0 AND sd.day BETWEEN $2::date AND $3::date
       )
     ORDER BY p.on_hand DESC, p.sku ASC`,
    [shopId, from, today],
  );
  const total = rows.length;
  const shown = rows.slice(0, limit);
  return result({
    window: { start_day: from, end_day: today, days },
    no_sales_count: total,
    shown_count: shown.length,
    skus: shown.map((r) => ({
      sku: String(r.sku),
      name: String(r.name),
      on_hand: Number(r.on_hand ?? 0),
      last_sold_day: r.last_sold_day ? String(r.last_sold_day) : null,
    })),
    note: "Most stock on hand first. last_sold_day null means no sales recorded at all.",
    summary_sentence:
      total === 0
        ? `Every active SKU sold at least once in the last ${days} days.`
        : `${total} active SKU${total === 1 ? "" : "s"} had no sales in the last ${days} days (${from} to ${today}).`,
  });
}

export async function getVendorTool(shopId: string, args: Record<string, unknown>): Promise<ReportToolResult> {
  const needle = typeof args.name_or_id === "string" ? args.name_or_id.trim() : "";
  if (!needle) return fail("name_or_id is required");
  const vendors = await query(
    `SELECT id, name, lead_time_days, phone, email, preferred_channel, notes, active
     FROM suppliers WHERE shop_id = $1 ORDER BY name ASC`,
    [shopId],
  );
  type Vendor = Row & { name: string };
  const items = vendors.map((v) => ({ ...v, name: String(v.name) })) as Vendor[];
  let match: NameMatch<Vendor>;
  const byId = UUID_RE.test(needle) ? items.find((v) => String(v.id).toLowerCase() === needle.toLowerCase()) : undefined;
  match = byId ? { kind: "one", item: byId } : matchByName(needle, items);
  if (match.kind === "none") return result({ found: false, summary_sentence: `No vendor matched "${needle}".` }, false);
  if (match.kind === "ambiguous") {
    const candidates = match.items.map((v) => ({ name: v.name, lead_time_days: Number(v.lead_time_days ?? 0) }));
    return result({
      ambiguous: true,
      candidates,
      question: `Which vendor do you mean: ${candidates.map((c) => c.name).join(", ")}?`,
      summary_sentence: `${candidates.length} vendors match "${needle}".`,
    });
  }
  const vendor = match.item;
  const products = await query(
    `SELECT sku, name, on_hand, active FROM products WHERE shop_id = $1 AND supplier_id = $2 ORDER BY active DESC, sku ASC`,
    [shopId, String(vendor.id)],
  );
  const pos = await query(
    `SELECT d.status, d.suggested_qty, p.sku, p.name, to_char(${sqlShopDate("d.created_at")}, 'YYYY-MM-DD') AS day
     FROM reorder_drafts d JOIN products p ON p.id = d.product_id
     WHERE d.shop_id = $1 AND d.supplier_id = $2 AND d.status IN ('confirmed', 'auto_created', 'pending_owner')
     ORDER BY d.created_at DESC LIMIT 20`,
    [shopId, String(vendor.id)],
  );
  const open = pos.filter((r) => r.status === "confirmed" || r.status === "auto_created");
  const pending = pos.filter((r) => r.status === "pending_owner");
  const phone = vendor.phone ? String(vendor.phone) : null;
  const email = vendor.email ? String(vendor.email) : null;
  const lead = Number(vendor.lead_time_days ?? 0);
  const contact = [phone ? `phone ${phone}` : null, email ? `email ${email}` : null].filter(Boolean).join(", ") || "no phone or email on file";
  return result({
    vendor: {
      name: vendor.name,
      lead_time_days: lead,
      phone,
      email,
      preferred_channel: String(vendor.preferred_channel ?? "none"),
      notes: vendor.notes ? String(vendor.notes) : null,
      active: vendor.active !== false,
    },
    product_count: products.length,
    products: products.slice(0, 25).map((r) => ({ sku: String(r.sku), name: String(r.name), on_hand: Number(r.on_hand ?? 0), active: r.active !== false })),
    open_purchase_orders: open.map((r) => ({ sku: String(r.sku), name: String(r.name), qty: Number(r.suggested_qty ?? 0), status: String(r.status), day: String(r.day) })),
    pending_owner_drafts: pending.length,
    summary_sentence: `${vendor.name}: lead time ${lead} day${lead === 1 ? "" : "s"}, ${contact}, supplies ${products.length} product${products.length === 1 ? "" : "s"}, ${open.length} open purchase order${open.length === 1 ? "" : "s"}.`,
  });
}

const LISTED_ORDERS_CAP = 100;

export async function listOrdersTool(shopId: string, args: Record<string, unknown>): Promise<ReportToolResult> {
  const p = await periodFrom(args);
  if ("error" in p) return fail(p.error);
  const statusRaw = typeof args.status === "string" ? args.status : "";
  const statusKeys = resolveOrderStatusKeys(statusRaw);
  if (statusKeys == null) return fail(`Unknown status "${statusRaw.trim()}". Use a label like paid, cash on delivery (held at counter or COD also work), choose payment, UPI draft, waiting for payment, on credit, cancelled.`);
  const status = statusKeys.length === 0 ? "all" : statusKeys.length === 1 ? statusKeys[0]! : "waiting_for_payment";
  const limit = clampInt(args.limit, 15, 1, 30);
  const counts = await query(
    `SELECT status, count(*)::int AS n, coalesce(sum(total_paise), 0)::bigint AS value
     FROM orders WHERE shop_id = $1 AND ${sqlShopDate("created_at")} BETWEEN $2::date AND $3::date
     GROUP BY status ORDER BY n DESC, status ASC`,
    [shopId, p.period.from, p.period.to],
  );
  const filterArgs: unknown[] = [shopId, p.period.from, p.period.to];
  let statusSql = "";
  if (statusKeys.length > 0) {
    filterArgs.push(statusKeys);
    statusSql = ` AND o.status = ANY($4::text[])`;
  }
  // Fetch every match up to the cap: the session remembers all of them even when fewer are shown.
  filterArgs.push(LISTED_ORDERS_CAP);
  const allOrders = await query(
    `SELECT o.id, o.status, o.total_paise, o.raw_text, c.name AS customer_name,
            to_char(o.created_at AT TIME ZONE '${SHOP_TIMEZONE}', 'YYYY-MM-DD HH24:MI') AS at,
            (SELECT count(*)::int FROM order_lines l WHERE l.order_id = o.id) AS line_count
     FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.shop_id = $1 AND ${sqlShopDate("o.created_at")} BETWEEN $2::date AND $3::date${statusSql}
     ORDER BY o.created_at DESC, o.id DESC LIMIT $${filterArgs.length}`,
    filterArgs,
  );
  const orders = allOrders.slice(0, limit);
  const statusCounts = counts.map((r) => ({
    status_label: orderStatusLabel(String(r.status)),
    count: Number(r.n ?? 0),
    value_display: formatPaiseDisplay(Number(r.value ?? 0)),
  }));
  const total = counts.reduce((sum, r) => sum + Number(r.n ?? 0), 0);
  const matching =
    statusKeys.length === 0
      ? total
      : counts.filter((r) => statusKeys.includes(String(r.status))).reduce((sum, r) => sum + Number(r.n ?? 0), 0);
  const paidKey = PAID_ORDER_STATUSES[0];
  const paidCount = Number(counts.find((r) => r.status === paidKey)?.n ?? 0);
  const filterLabel = status === "waiting_for_payment" ? "Waiting for payment" : status === "all" ? "all" : orderStatusLabel(status);
  const filterText = status === "all" ? "orders" : `${filterLabel} orders`;
  const listed = result({
    period: p.period,
    filter: filterLabel,
    total_orders: total,
    matching_count: matching,
    status_counts: statusCounts,
    orders: orders.map((o) => ({
      status_label: orderStatusLabel(String(o.status)),
      waiting_for_payment: o.status === "awaiting_payment_choice" || o.status === "upi_draft",
      customer_name: o.customer_name ? String(o.customer_name) : null,
      total_display: formatPaiseDisplay(Number(o.total_paise ?? 0)),
      line_count: Number(o.line_count ?? 0),
      at: String(o.at),
      raw_text: String(o.raw_text ?? "").slice(0, 120),
    })),
    shown_count: orders.length,
    summary_sentence: `${matching} ${filterText} in ${p.period.label} out of ${total} total (${paidCount} paid). Showing ${orders.length}.`,
  });
  return { ...listed, session_patch: { order_ids: allOrders.map((o) => String(o.id)) } };
}

// ---------------------------------------------------------------------------
// Udhaar (customer credit) reads

export type UdhaarCustomer = { id: string; name: string; phone: string | null; email: string | null; language: string };

export type UdhaarCustomerLookup =
  | { kind: "none" }
  | { kind: "one"; customer: UdhaarCustomer }
  | { kind: "ambiguous"; customers: UdhaarCustomer[] };

/** Find one active (not archived, not merged away) customer by fuzzy name or phone. Never guesses between several. */
export async function findUdhaarCustomer(shopId: string, args: { name?: unknown; phone?: unknown }): Promise<UdhaarCustomerLookup> {
  const name = typeof args.name === "string" ? args.name.trim() : "";
  const phone = typeof args.phone === "string" ? args.phone.trim() : "";
  const rows = await query(
    `SELECT id, name, phone, email, language FROM customers
     WHERE shop_id = $1 AND archived_at IS NULL AND merged_into IS NULL ORDER BY name ASC LIMIT 5000`,
    [shopId],
  );
  const items: UdhaarCustomer[] = rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    language: String(row.language ?? ""),
  }));
  const digits = (phone || name).replace(/\D/g, "");
  if (digits.length >= 6 && (phone || digits.length === name.replace(/[\s+-]/g, "").length)) {
    const hits = items.filter((c) => c.phone && c.phone.replace(/\D/g, "").endsWith(digits));
    if (hits.length === 0) return { kind: "none" };
    return hits.length === 1 ? { kind: "one", customer: hits[0]! } : { kind: "ambiguous", customers: hits.slice(0, 6) };
  }
  const match = matchByName(name, items);
  if (match.kind === "none") return { kind: "none" };
  if (match.kind === "one") return { kind: "one", customer: match.item };
  return { kind: "ambiguous", customers: match.items };
}

export function ambiguousCustomerResult(needle: string, customers: UdhaarCustomer[]): ReportToolResult {
  const candidates = customers.map((c) => ({
    name: c.name,
    phone_last4: c.phone ? c.phone.replace(/\D/g, "").slice(-4) : null,
  }));
  return result({
    ambiguous: true,
    candidates,
    candidate_count: candidates.length,
    question: `Which customer do you mean: ${candidates.map((c) => c.name + (c.phone_last4 ? ` (phone ending ${c.phone_last4})` : "")).join(", ")}?`,
    summary_sentence: `More than one customer matches "${needle}". Ask which one.`,
  });
}

export async function udhaarBalancesTool(shopId: string, args: Record<string, unknown>): Promise<ReportToolResult> {
  const limit = clampInt(args.limit, 10, 1, 50);
  const minRupees = Number(args.min_amount_rupees);
  const olderThan = Number(args.older_than_days);
  const minAmountPaise = Number.isFinite(minRupees) && minRupees > 0 ? Math.round(minRupees * 100) : undefined;
  const olderThanDays = Number.isFinite(olderThan) && olderThan > 0 ? Math.floor(olderThan) : undefined;
  const page = await listBalances(shopId, { limit, minAmountPaise, olderThanDays, sort: "balance", dir: "desc" });
  const filters: string[] = [];
  if (minAmountPaise) filters.push(`at least ${formatPaiseDisplay(minAmountPaise)}`);
  if (olderThanDays) filters.push(`unpaid for more than ${olderThanDays} days`);
  const filterText = filters.length > 0 ? ` (${filters.join(", ")})` : "";
  const sentence =
    page.total === 0
      ? `No customer owes anything${filterText}.`
      : `${page.total} customer${page.total === 1 ? " owes" : "s owe"} ${formatPaiseDisplay(page.total_outstanding_paise)} in total${filterText}. Biggest is ${page.items[0]!.name} with ${formatPaiseDisplay(page.items[0]!.balance_paise)}.`;
  return result({
    customers: page.items.map((row, i) => ({
      rank: i + 1,
      name: row.name,
      phone_last4: row.phone ? row.phone.replace(/\D/g, "").slice(-4) : null,
      balance_paise: row.balance_paise,
      balance_display: formatPaiseDisplay(row.balance_paise),
      oldest_unpaid_days: row.oldest_unpaid_days,
    })),
    customer_count: page.total,
    shown_count: page.items.length,
    total_outstanding_paise: page.total_outstanding_paise,
    total_outstanding_display: formatPaiseDisplay(page.total_outstanding_paise),
    summary_sentence: sentence,
  });
}

export async function customerUdhaarTool(shopId: string, args: Record<string, unknown>): Promise<ReportToolResult> {
  const needle = String(args.name ?? args.phone ?? "").trim();
  if (!needle) return fail("Pass the customer's name or phone.");
  const found = await findUdhaarCustomer(shopId, args);
  if (found.kind === "none") return result({ found: false, summary_sentence: `No customer matched "${needle}".` }, false);
  if (found.kind === "ambiguous") return ambiguousCustomerResult(needle, found.customers);
  const ledger = await getCustomerLedger(shopId, found.customer.id, { limit: 10 });
  const age = ledger.oldest_unpaid_days != null ? ` The oldest unpaid credit is ${ledger.oldest_unpaid_days} days old.` : "";
  const sentence =
    ledger.balance_paise > 0
      ? `${ledger.name} owes ${formatPaiseDisplay(ledger.balance_paise)}.${age}`
      : ledger.balance_paise < 0
        ? `${ledger.name} has paid ${formatPaiseDisplay(-ledger.balance_paise)} more than they owed, so the shop owes them that.`
        : `${ledger.name} owes nothing.`;
  return result({
    customer: { name: ledger.name, phone: found.customer.phone },
    balance_paise: ledger.balance_paise,
    balance_display: formatPaiseDisplay(ledger.balance_paise),
    oldest_unpaid_days: ledger.oldest_unpaid_days,
    entries: ledger.items.map((e) => ({
      kind: e.kind,
      amount_paise: e.amount_paise,
      amount_display: formatPaiseDisplay(e.amount_paise),
      method: e.method,
      note: e.note,
      reversed: e.reversed,
      at: e.created_at.slice(0, 10),
    })),
    entry_count: ledger.total,
    summary_sentence: sentence,
  });
}

/** Run a report tool; return null when the name is not a report tool. */
export async function tryRunReportTool(shopId: string, call: ChatToolCall): Promise<ReportToolResult | null> {
  const name = call.function.name;
  if (!REPORT_TOOL_NAMES.includes(name)) return null;
  assertUuid(shopId);
  const args = parseArgs(call.function.arguments);
  switch (name) {
    case "margin_report":
      return marginReportTool(shopId, args);
    case "top_customers":
      return topCustomersTool(shopId, args);
    case "customer_history":
      return customerHistoryTool(shopId, args);
    case "sales_by_hour":
      return salesByHourTool(shopId, args);
    case "sales_period":
      return salesPeriodTool(shopId, args);
    case "slow_movers":
      return slowMoversTool(shopId, args);
    case "get_vendor":
      return getVendorTool(shopId, args);
    case "udhaar_balances":
      return udhaarBalancesTool(shopId, args);
    case "customer_udhaar":
      return customerUdhaarTool(shopId, args);
    default:
      return listOrdersTool(shopId, args);
  }
}
