/**
 * Owner AI price and offer tools: best_margin_items, suggest_price, clearance_suggestions.
 * All three are read-only suggestions. Every number is computed here in code and each result carries a
 * summary_sentence. Nothing is written: applying a suggested price goes through the existing update_sku /
 * bulk_price_change confirm-then-act flow. Margin uses products.cost_paise; SKUs without a cost are excluded
 * from margin maths, flagged and counted.
 * Expiry decision: the schema has no expiry or batch data and none is added. clearance_suggestions returns
 * expiry_tracking: "not available" and the model must say so instead of inventing expiry dates.
 * Owner-only: names are listed in lib/counter-guardrails.ts.
 */
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import { COUNTED_ORDER_STATUSES, formatPaiseDisplay } from "./analytics";
import { searchProducts } from "./agent/search";
import { getPool } from "./db";
import { resolvePeriod, type ReportPeriod } from "./owner-assistant-reports";
import { sqlShopDate, sqlShopToday } from "./shop-time";

type Row = Record<string, unknown>;
type ReadResult = { ok: boolean; content: string; summary: string };

// ---------------------------------------------------------------------------
// Constants

/** Target margin band for suggest_price, as a percent of the selling price. */
export const TARGET_MARGIN_MIN_PERCENT = 15;
export const TARGET_MARGIN_MAX_PERCENT = 25;
/** Sibling nudging never takes the range below the floor margin or above the cap margin. */
export const FLOOR_MARGIN_PERCENT = 10;
export const CAP_MARGIN_PERCENT = 35;
/** Whole-rupee price points shoppers expect: prices ending in 0, 5 or 9. */
export const PRICE_POINT_ENDINGS: readonly number[] = [0, 5, 9];
/** Clearance rules: idle days at or above the first threshold get the first discount, and so on. */
export const CLEARANCE_TIER_1_DISCOUNT_PERCENT = 10;
export const CLEARANCE_TIER_2_DAYS = 60;
export const CLEARANCE_TIER_2_DISCOUNT_PERCENT = 20;
export const EXPIRY_TRACKING = "not available";
export const EXPIRY_NOTE = "The catalogue has no expiry or batch dates, so expiry tracking is not available. Say so; never invent expiry dates.";

// ---------------------------------------------------------------------------
// Pure maths (exported for tests)

function isPricePoint(rupees: number): boolean {
  return PRICE_POINT_ENDINGS.includes(rupees % 10);
}

/** Smallest price point (whole rupees ending 0, 5 or 9) at or above the amount, never below Rs 1. Returns paise. */
export function snapUpToPricePoint(paise: number): number {
  let rupees = Math.max(1, Math.ceil(paise / 100 - 1e-9));
  while (!isPricePoint(rupees)) rupees += 1;
  return rupees * 100;
}

/** Largest price point at or below the amount, never below Rs 1. Returns paise. */
export function snapDownToPricePoint(paise: number): number {
  let rupees = Math.max(1, Math.floor(paise / 100 + 1e-9));
  while (rupees > 1 && !isPricePoint(rupees)) rupees -= 1;
  return isPricePoint(rupees) ? rupees * 100 : 100;
}

/** Margin as a percent of price, one decimal. Null when price is not above zero. */
export function marginPercent(pricePaise: number, costPaise: number): number | null {
  if (!(pricePaise > 0)) return null;
  return Math.round(((pricePaise - costPaise) / pricePaise) * 1000) / 10;
}

/** Price that gives the margin percent over cost, unrounded (paise). */
function priceForMargin(costPaise: number, percent: number): number {
  return costPaise / (1 - percent / 100);
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

export type PriceRange = {
  low_paise: number;
  high_paise: number;
  low_margin_percent: number | null;
  high_margin_percent: number | null;
  nudged_toward_siblings: boolean;
};

/**
 * Suggested price range from a target margin band, rounded to price points, never below cost, nudged
 * toward the sibling median (within the floor and cap margins). Null when cost is missing or not above zero.
 */
export function suggestPriceRange(costPaise: number | null, siblingPricesPaise: number[]): PriceRange | null {
  if (costPaise == null || !(costPaise > 0)) return null;
  let low = snapUpToPricePoint(priceForMargin(costPaise, TARGET_MARGIN_MIN_PERCENT));
  let high = Math.max(low, snapUpToPricePoint(priceForMargin(costPaise, TARGET_MARGIN_MAX_PERCENT)));
  const mid = median(siblingPricesPaise);
  let nudged = false;
  if (mid != null) {
    if (mid > high) {
      const next = snapDownToPricePoint(Math.min(mid, priceForMargin(costPaise, CAP_MARGIN_PERCENT)));
      if (next > high) {
        high = next;
        nudged = true;
      }
    } else if (mid < low) {
      const next = snapUpToPricePoint(Math.max(mid, priceForMargin(costPaise, FLOOR_MARGIN_PERCENT)));
      if (next < low) {
        low = next;
        nudged = true;
      }
    }
  }
  // Guard: never at or below cost, whatever the rounding did.
  if (low <= costPaise) low = snapUpToPricePoint(costPaise + 1);
  if (high < low) high = low;
  return {
    low_paise: low,
    high_paise: high,
    low_margin_percent: marginPercent(low, costPaise),
    high_margin_percent: marginPercent(high, costPaise),
    nudged_toward_siblings: nudged,
  };
}

/** Units per week from units sold over a window of days, one decimal. */
export function unitsPerWeek(units: number, windowDays: number): number {
  if (!(windowDays > 0)) return 0;
  return Math.round(((units * 7) / windowDays) * 10) / 10;
}

export type ClearanceDiscount = { discount_percent: number; clearance_price_paise: number | null; capped_by_cost: boolean };

/**
 * Discount by idle days: under 60 idle days (or the window) gets 10 percent, 60 or more (or never sold) 20 percent.
 * With a known cost the discount is capped so the price stays at or above cost. Without cost nothing is capped
 * and the caller flags the row.
 */
export function clearanceDiscount(pricePaise: number, costPaise: number | null, idleDays: number | null): ClearanceDiscount {
  const wanted = idleDays == null || idleDays >= CLEARANCE_TIER_2_DAYS ? CLEARANCE_TIER_2_DISCOUNT_PERCENT : CLEARANCE_TIER_1_DISCOUNT_PERCENT;
  let percent = wanted;
  let capped = false;
  if (costPaise != null && pricePaise > 0) {
    const room = Math.max(0, Math.floor(((pricePaise - costPaise) / pricePaise) * 100));
    if (room < wanted) {
      percent = room;
      capped = true;
    }
  }
  let price = pricePaise > 0 ? Math.round(pricePaise * (1 - percent / 100)) : null;
  if (price != null && costPaise != null && price < costPaise) {
    price = costPaise;
    capped = true;
  }
  return { discount_percent: percent, clearance_price_paise: price, capped_by_cost: capped };
}

// ---------------------------------------------------------------------------
// Tool definitions

const PERIOD_PROP = {
  type: "string",
  description: "today, yesterday, 7d, 30d, or custom (then pass from and to as YYYY-MM-DD). Default 7d.",
};

export const OWNER_PRICING_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "best_margin_items",
      description:
        "Best margin items ('best margin', 'zyada munafa kisme'): SKUs sold in the period ranked by margin percent and by profit rupees, with units sold. Uses products.cost_paise; SKUs without a cost are left out and counted. Read-only. Quote summary_sentence; never compute margins yourself.",
      parameters: {
        type: "object",
        properties: {
          limit: { type: "number", description: "How many items per ranking, 1 to 20, default 5" },
          period: PERIOD_PROP,
          from: { type: "string", description: "Start day YYYY-MM-DD (custom period)" },
          to: { type: "string", description: "End day YYYY-MM-DD, inclusive (custom period)" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "suggest_price",
      description:
        "A suggestion only for what price to set ('kitne mein bechu', 'rate kya rakhu'): current price, cost, margin percent, units per week over the last 30 days, sibling prices in the same substitute group, and a suggested price RANGE from a target margin band rounded to common price points. Pass sku, or name (fuzzy search; if several match the result is ambiguous: ask which one). If cost is missing it says so and gives only sibling and sales info. It never changes anything: to apply a price the owner agrees to, use update_sku or bulk_price_change, which ask for Confirm.",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string", description: "Exact SKU code" },
          name: { type: "string", description: "Product name or nickname when no SKU code is known" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "clearance_suggestions",
      description:
        "Slow movers worth clearing ('clearance', 'sale lagao', 'dead stock offer'): SKUs with stock on hand and no sales in the last N days, the money tied up (at cost where known, else at price, labelled), a suggested discount percent that never takes the price below cost, and a bundle idea with a best-selling sibling. Rows without a cost are flagged. Expiry tracking is not available (the catalogue has no expiry dates); say so if asked. Read-only: to apply a discount use update_sku or bulk_price_change, which ask for Confirm.",
      parameters: {
        type: "object",
        properties: {
          days: { type: "number", description: "No sales in this many days, 1 to 365, default 30" },
          limit: { type: "number", description: "How many SKUs to list, 1 to 50, default 10" },
        },
        additionalProperties: false,
      },
    },
  },
];

export const PRICING_TOOL_NAMES: readonly string[] = OWNER_PRICING_TOOLS.map((tool) => tool.function.name);

export const PRICING_SYSTEM_ADDON = `Price and offer tools (read-only suggestions): best_margin_items (best margin, zyada munafa; period and limit), suggest_price (kitne mein bechu, rate kya rakhu; pass sku or name), clearance_suggestions (clearance, sale lagao, discount, dead stock offer; days and limit). Call the tool and quote summary_sentence and its numbers; never compute margins, prices or discounts yourself. Call a result a suggestion, not a decision. These tools never change a price: when the owner agrees to a price or discount, apply it with update_sku or bulk_price_change, which ask for Confirm first. Say how many SKUs were left out for missing cost. Expiry tracking is not available because the catalogue has no expiry dates: say so rather than inventing expiry data. If suggest_price is ambiguous, ask which product.`;

// ---------------------------------------------------------------------------
// Helpers

function ok(payload: Record<string, unknown> & { summary_sentence: string }): ReadResult {
  return { ok: true, content: JSON.stringify(payload), summary: payload.summary_sentence };
}

function fail(error: string): ReadResult {
  return { ok: false, content: JSON.stringify({ error, summary_sentence: error }), summary: error };
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n === 0) return fallback;
  return Math.min(max, Math.max(min, n));
}

async function query(sql: string, params: unknown[] = []): Promise<Row[]> {
  const result = await getPool().query(sql, params);
  return result.rows;
}

async function shopToday(): Promise<string> {
  const rows = await query(`SELECT to_char(${sqlShopToday()}, 'YYYY-MM-DD') AS d`);
  return String(rows[0]?.d ?? new Date().toISOString().slice(0, 10));
}

function addDaysIso(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d!));
  utc.setUTCDate(utc.getUTCDate() + delta);
  return utc.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const COUNTED = [...COUNTED_ORDER_STATUSES] as string[];

// ---------------------------------------------------------------------------
// best_margin_items

export type MarginItemInput = { sku: string; name: string; units: number; revenue_paise: number; cost_paise: number | null };

export function buildBestMargin(period: ReportPeriod, lines: MarginItemInput[], limit: number) {
  const withCost = lines.filter((l) => l.cost_paise != null && l.revenue_paise > 0);
  const excluded = lines.filter((l) => l.cost_paise == null);
  const ranked = withCost.map((l) => {
    const profit = l.revenue_paise - Math.round((l.cost_paise ?? 0) * l.units);
    return {
      sku: l.sku,
      name: l.name,
      units_sold: l.units,
      revenue_paise: l.revenue_paise,
      profit_paise: profit,
      margin_percent: Math.round((profit / l.revenue_paise) * 1000) / 10,
    };
  });
  const byPercent = [...ranked].sort((a, b) => b.margin_percent - a.margin_percent || b.profit_paise - a.profit_paise || a.sku.localeCompare(b.sku)).slice(0, limit);
  const byRupees = [...ranked].sort((a, b) => b.profit_paise - a.profit_paise || b.margin_percent - a.margin_percent || a.sku.localeCompare(b.sku)).slice(0, limit);
  const excludedCount = excluded.length;
  let sentence: string;
  if (lines.length === 0) {
    sentence = `No counted sales in ${period.label}, so there are no margins to rank.`;
  } else if (ranked.length === 0) {
    sentence = `${excludedCount} sold SKU${excludedCount === 1 ? "" : "s"} in ${period.label} ${excludedCount === 1 ? "has" : "have"} no cost set, so margins cannot be ranked.`;
  } else {
    const top = byPercent[0]!;
    const topRupees = byRupees[0]!;
    sentence = `Best margin in ${period.label} is ${top.name} at ${top.margin_percent}%. Most profit is ${topRupees.name} with ${formatPaiseDisplay(topRupees.profit_paise)} on ${topRupees.units_sold} units. ${excludedCount} sold SKU${excludedCount === 1 ? "" : "s"} left out for missing cost.`;
  }
  return {
    period,
    ranked_count: ranked.length,
    excluded_missing_cost_count: excludedCount,
    excluded_missing_cost: excluded.slice(0, 10).map((l) => ({ sku: l.sku, name: l.name })),
    by_margin_percent: byPercent,
    by_profit: byRupees,
    summary_sentence: sentence,
  };
}

export async function bestMarginItemsTool(shopId: string, args: Record<string, unknown>): Promise<ReadResult> {
  const today = await shopToday();
  const period = resolvePeriod(args, today);
  if ("error" in period) return fail(period.error);
  const limit = clampInt(args.limit, 5, 1, 20);
  const rows = await query(
    `SELECT p.sku, p.name, p.cost_paise,
            sum(l.line_total_paise)::bigint AS revenue,
            sum(CASE WHEN l.decision = 'part_fill' THEN l.fulfilled_qty ELSE l.qty END)::numeric AS units
     FROM order_lines l
     JOIN orders o ON o.id = l.order_id
     JOIN products p ON p.id = l.product_id
     WHERE o.shop_id = $1 AND o.status = ANY($4::text[]) AND l.decision IN ('accept', 'part_fill')
       AND l.line_total_paise IS NOT NULL
       AND ${sqlShopDate("o.created_at")} BETWEEN $2::date AND $3::date
     GROUP BY p.sku, p.name, p.cost_paise`,
    [shopId, period.from, period.to, COUNTED],
  );
  return ok(
    buildBestMargin(
      period,
      rows.map((r) => ({
        sku: String(r.sku),
        name: String(r.name),
        units: Number(r.units ?? 0),
        revenue_paise: Number(r.revenue ?? 0),
        cost_paise: r.cost_paise == null ? null : Number(r.cost_paise),
      })),
      limit,
    ),
  );
}

// ---------------------------------------------------------------------------
// suggest_price

async function resolveProduct(shopId: string, args: Record<string, unknown>): Promise<{ row: Row } | { result: ReadResult }> {
  const sku = typeof args.sku === "string" ? args.sku.trim() : "";
  const name = typeof args.name === "string" ? args.name.trim() : "";
  if (!sku && !name) return { result: fail("Pass sku or name of the product.") };
  const select = `SELECT id, sku, name, price_paise, cost_paise, substitute_group FROM products WHERE shop_id = $1 AND active = true`;
  if (sku) {
    const rows = await query(`${select} AND lower(sku) = lower($2)`, [shopId, sku]);
    if (rows[0]) return { row: rows[0] };
    if (!name) return { result: fail(`No active SKU ${sku}.`) };
  }
  const found = await searchProducts(shopId, name);
  if (found.count === 0) return { result: fail(`No SKU matches "${name}".`) };
  if (found.results.length > 1 && found.ambiguous) {
    const candidates = found.results.slice(0, 4).map((r) => ({ sku: r.sku, name: r.name, price_paise: r.price_paise }));
    return {
      result: ok({
        ambiguous: true,
        candidates,
        summary_sentence: `Several products match "${name}": ${candidates.map((c) => c.name).join(", ")}. Ask which one.`,
      }),
    };
  }
  const rows = await query(`${select} AND sku = $2`, [shopId, found.results[0]!.sku]);
  if (!rows[0]) return { result: fail(`No SKU matches "${name}".`) };
  return { row: rows[0] };
}

export async function suggestPriceTool(shopId: string, args: Record<string, unknown>): Promise<ReadResult> {
  const resolved = await resolveProduct(shopId, args);
  if ("result" in resolved) return resolved.result;
  const p = resolved.row;
  const id = String(p.id);
  const price = Number(p.price_paise ?? 0);
  const cost = p.cost_paise == null ? null : Number(p.cost_paise);
  const group = p.substitute_group == null ? null : String(p.substitute_group);
  const today = await shopToday();
  const velocityRows = await query(
    `SELECT COALESCE(sum(qty), 0)::numeric AS units FROM sales_daily
     WHERE shop_id = $1 AND product_id = $2 AND day BETWEEN $3::date AND $4::date`,
    [shopId, id, addDaysIso(today, -29), today],
  );
  const units30 = Number(velocityRows[0]?.units ?? 0);
  const siblings = group
    ? (
        await query(
          `SELECT sku, name, price_paise FROM products
           WHERE shop_id = $1 AND active = true AND substitute_group = $2 AND id <> $3 AND price_paise > 0
           ORDER BY price_paise ASC, sku ASC`,
          [shopId, group, id],
        )
      ).map((r) => ({ sku: String(r.sku), name: String(r.name), price_paise: Number(r.price_paise) }))
    : [];
  const siblingMedian = median(siblings.map((s) => s.price_paise));
  const velocity = unitsPerWeek(units30, 30);
  const name = String(p.name);
  const base = {
    sku: String(p.sku),
    name,
    label: "suggestion",
    current_price_paise: price,
    cost_paise: cost,
    current_margin_percent: cost == null ? null : marginPercent(price, cost),
    units_last_30_days: units30,
    units_per_week: velocity,
    substitute_group: group,
    sibling_prices: siblings.slice(0, 8),
    sibling_median_paise: siblingMedian,
    target_margin_band_percent: { min: TARGET_MARGIN_MIN_PERCENT, max: TARGET_MARGIN_MAX_PERCENT },
    apply_with: "update_sku or bulk_price_change (asks for Confirm). This tool changed nothing.",
  };
  const sellText = `${velocity} units a week`;
  const sibText = siblingMedian == null ? "no sibling prices to compare" : `siblings in ${group} are around ${formatPaiseDisplay(siblingMedian)}`;
  if (cost == null || !(cost > 0)) {
    return ok({
      ...base,
      cost_missing: true,
      suggested_range: null,
      summary_sentence: `${name} is at ${formatPaiseDisplay(price)} and sells ${sellText}, but it has no cost set, so I cannot suggest a margin-based price; ${sibText}.`,
    });
  }
  const range = suggestPriceRange(cost, siblings.map((s) => s.price_paise));
  if (!range) return fail("Could not work out a price range.");
  const inRange = price >= range.low_paise && price <= range.high_paise;
  const verdict = inRange ? "The current price is already inside it" : price < range.low_paise ? "The current price is below it" : "The current price is above it";
  return ok({
    ...base,
    cost_missing: false,
    suggested_range: range,
    summary_sentence: `Suggestion for ${name}: ${formatPaiseDisplay(range.low_paise)} to ${formatPaiseDisplay(range.high_paise)} (cost ${formatPaiseDisplay(cost)}, margin ${range.low_margin_percent}% to ${range.high_margin_percent}%). It is at ${formatPaiseDisplay(price)} now (${marginPercent(price, cost)}% margin), sells ${sellText}; ${sibText}. ${verdict}.`,
  });
}

// ---------------------------------------------------------------------------
// clearance_suggestions

export type ClearanceInput = {
  sku: string;
  name: string;
  on_hand: number;
  price_paise: number;
  cost_paise: number | null;
  idle_days: number | null;
  bundle_with: { sku: string; name: string } | null;
};

export function buildClearance(days: number, rows: ClearanceInput[], totalCount: number, limit: number) {
  const items = rows.slice(0, limit).map((r) => {
    const costKnown = r.cost_paise != null;
    const tiedAtCost = costKnown ? Math.round(r.on_hand * (r.cost_paise as number)) : null;
    const tied = tiedAtCost ?? Math.round(r.on_hand * r.price_paise);
    const d = clearanceDiscount(r.price_paise, r.cost_paise, r.idle_days);
    let idea: string;
    if (d.discount_percent > 0) idea = `${d.discount_percent}% off`;
    else idea = "no discount room above cost";
    if (r.bundle_with) idea += `${d.discount_percent > 0 ? ", or " : ": "}bundle with ${r.bundle_with.name}`;
    return {
      sku: r.sku,
      name: r.name,
      on_hand: r.on_hand,
      price_paise: r.price_paise,
      cost_paise: r.cost_paise,
      idle_days: r.idle_days,
      value_tied_up_paise: tied,
      value_basis: costKnown ? "cost" : "price",
      cost_missing: !costKnown,
      suggested_discount_percent: d.discount_percent,
      clearance_price_paise: d.clearance_price_paise,
      discount_capped_by_cost: d.capped_by_cost,
      bundle_with: r.bundle_with,
      idea,
      ...(costKnown ? {} : { cost_note: "Cost not set: value is at selling price and the discount was not checked against cost." }),
    };
  });
  const missingCost = items.filter((i) => i.cost_missing).length;
  const tiedTotal = items.reduce((sum, i) => sum + i.value_tied_up_paise, 0);
  const sentence =
    totalCount === 0
      ? `No SKU with stock on hand went without sales for ${days} days. Expiry tracking is not available.`
      : `${totalCount} SKU${totalCount === 1 ? "" : "s"} with stock had no sales in ${days} days; the ${items.length} listed tie up ${formatPaiseDisplay(tiedTotal)} (at cost where known, else at price). ${missingCost} of them ${missingCost === 1 ? "has" : "have"} no cost set. Top: ${items[0]!.name}, ${items[0]!.idea}. Expiry tracking is not available.`;
  return {
    window_days: days,
    no_sales_count: totalCount,
    shown_count: items.length,
    missing_cost_count: missingCost,
    total_value_tied_up_paise: tiedTotal,
    value_note: "value_basis says whether each value is at cost or at selling price (when cost is not set).",
    expiry_tracking: EXPIRY_TRACKING,
    expiry_note: EXPIRY_NOTE,
    skus: items,
    summary_sentence: sentence,
  };
}

export async function clearanceSuggestionsTool(shopId: string, args: Record<string, unknown>): Promise<ReadResult> {
  const days = clampInt(args.days, 30, 1, 365);
  const limit = clampInt(args.limit, 10, 1, 50);
  const today = await shopToday();
  const from = addDaysIso(today, -(days - 1));
  // Same filter as slow_movers, limited to SKUs that still have stock; most stock first.
  const rows = await query(
    `SELECT p.id, p.sku, p.name, p.on_hand, p.price_paise, p.cost_paise, p.substitute_group,
            to_char((SELECT max(sd.day) FROM sales_daily sd WHERE sd.product_id = p.id AND sd.qty > 0), 'YYYY-MM-DD') AS last_sold_day
     FROM products p
     WHERE p.shop_id = $1 AND p.active = true AND p.on_hand > 0
       AND NOT EXISTS (
         SELECT 1 FROM sales_daily sd
         WHERE sd.product_id = p.id AND sd.qty > 0 AND sd.day BETWEEN $2::date AND $3::date
       )
     ORDER BY p.on_hand DESC, p.sku ASC`,
    [shopId, from, today],
  );
  const shown = rows.slice(0, limit);
  const groups = [...new Set(shown.map((r) => (r.substitute_group == null ? "" : String(r.substitute_group))).filter(Boolean))];
  const sellersByGroup = new Map<string, Array<{ sku: string; name: string }>>();
  if (groups.length > 0) {
    const sellers = await query(
      `SELECT p.substitute_group AS grp, p.sku, p.name, COALESCE(sum(sd.qty), 0)::numeric AS units
       FROM products p
       JOIN sales_daily sd ON sd.product_id = p.id AND sd.day BETWEEN $3::date AND $4::date AND sd.qty > 0
       WHERE p.shop_id = $1 AND p.active = true AND p.substitute_group = ANY($2::text[])
       GROUP BY p.substitute_group, p.sku, p.name
       ORDER BY units DESC, p.sku ASC`,
      [shopId, groups, addDaysIso(today, -29), today],
    );
    for (const s of sellers) {
      const g = String(s.grp);
      sellersByGroup.set(g, [...(sellersByGroup.get(g) ?? []), { sku: String(s.sku), name: String(s.name) }]);
    }
  }
  const input: ClearanceInput[] = shown.map((r) => ({
    sku: String(r.sku),
    name: String(r.name),
    on_hand: Number(r.on_hand ?? 0),
    price_paise: Number(r.price_paise ?? 0),
    cost_paise: r.cost_paise == null ? null : Number(r.cost_paise),
    idle_days: r.last_sold_day ? daysBetween(String(r.last_sold_day), today) : null,
    bundle_with: r.substitute_group == null ? null : (sellersByGroup.get(String(r.substitute_group)) ?? []).find((s) => s.sku !== String(r.sku)) ?? null,
  }));
  return ok(buildClearance(days, input, rows.length, limit));
}

// ---------------------------------------------------------------------------
// Dispatch

/** Run a pricing tool; null when the name is not one of them. */
export async function tryRunPricingTool(shopId: string, call: ChatToolCall): Promise<ReadResult | null> {
  const name = call.function.name;
  if (!PRICING_TOOL_NAMES.includes(name)) return null;
  const args = parseArgs(call.function.arguments);
  switch (name) {
    case "best_margin_items":
      return bestMarginItemsTool(shopId, args);
    case "suggest_price":
      return suggestPriceTool(shopId, args);
    default:
      return clearanceSuggestionsTool(shopId, args);
  }
}
