/**
 * Owner AI sales Q&A helpers (additive to catalogue / ops-tool PRs).
 * Compare two shop days and explain SKU spikes from sales_daily + Activity.
 */
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { getOwnerAnalytics } from "./owner-ops";
import { sqlShopDate, sqlShopToday } from "./shop-time";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

type Row = Record<string, unknown>;

export type SalesToolResult = {
  ok: boolean;
  content: string;
  summary: string;
};

export type DaySkuQty = {
  sku: string;
  name: string;
  qty: number;
  is_observed: boolean;
};

export type DaySalesSnapshot = {
  day: string;
  units: number;
  observed_sku_count: number;
  sku_rows: number;
  thin: boolean;
  thin_reason: string | null;
  top: Array<{ sku: string; name: string; qty: number }>;
};

export type DayCompareResult = {
  day_a: DaySalesSnapshot;
  day_b: DaySalesSnapshot;
  /** day_a units minus day_b units. Positive means day_a sold MORE than day_b. */
  delta_units: number;
  direction: "day_a_higher" | "day_b_higher" | "same";
  /** Ready-made sentence with explicit direction words. Quote it; do not recompute. */
  summary: string;
  top_movers: Array<{
    sku: string;
    name: string;
    qty_a: number;
    qty_b: number;
    /** qty_a minus qty_b, same sign convention as delta_units. */
    delta: number;
  }>;
  honesty: string[];
};

export type SkuDayPoint = {
  day: string;
  qty: number;
  is_observed: boolean;
};

export type ActivityHint = {
  day: string;
  action: string;
  actor: string;
  detail: unknown;
};

export type SkuSpikeResult = {
  sku: string;
  name: string;
  focus_day: string;
  focus_qty: number;
  series: SkuDayPoint[];
  window_avg: number;
  window_median: number;
  spike: boolean;
  spike_ratio: number | null;
  related_activity: ActivityHint[];
  honesty: string[];
  explanation: string;
};

export const OWNER_SALES_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "compare_sales_days",
      description:
        "Compare unit sales between two shop calendar days from sales_daily (Asia/Kolkata). Use for questions like compare today vs yesterday or Monday vs Tuesday. Pass YYYY-MM-DD or today/yesterday. Be honest when a day has thin or missing observed data.",
      parameters: {
        type: "object",
        properties: {
          day_a: {
            type: "string",
            description: "First day: YYYY-MM-DD, today, or yesterday",
          },
          day_b: {
            type: "string",
            description: "Second day: YYYY-MM-DD, today, or yesterday",
          },
        },
        required: ["day_a", "day_b"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "weekly_sku_sales",
      description:
        "Per-SKU sales for the last 7 days (same numbers as the Analytics page): week_qty, avg_daily, on_hand, days_cover, slowest first. Use for slow movers, what is not selling, what to stop reordering, or best sellers this week.",
      parameters: {
        type: "object",
        properties: {
          limit: { type: "number", description: "Max SKUs to return (default 25, max 50)" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "explain_sku_sales",
      description:
        "Explain a SKU sales pattern or spike using sales_daily plus recent Activity (action_log). Use for why did Maggi spike / why was X high on day Y. Say clearly when data is too thin to know the cause.",
      parameters: {
        type: "object",
        properties: {
          sku_or_name: {
            type: "string",
            description: "SKU code or product name fragment, e.g. MAGGI-12 or Maggi",
          },
          focus_day: {
            type: "string",
            description: "Optional shop day YYYY-MM-DD / today / yesterday. Default: peak day in the recent window.",
          },
        },
        required: ["sku_or_name"],
        additionalProperties: false,
      },
    },
  },
];

export const SALES_SYSTEM_ADDON = `Sales questions: for compare two days call compare_sales_days; for why a SKU spiked or ran hot call explain_sku_sales.
For per-item sales this week, slow movers, or what to stop reordering, call weekly_sku_sales (active SKUs, slowest first, with week_qty, avg_daily, on_hand, days_cover). Never say item-wise weekly data is unavailable without calling it first.
compare_sales_days: delta_units is day_a minus day_b (positive means day_a sold MORE). Quote the tool's summary sentence and its unit numbers exactly; do not recompute or flip the direction. For "today vs yesterday" pass day_a=today, day_b=yesterday.
Ground answers in the tool JSON only (sales_daily units and Activity hints). If honesty notes say data is thin, say so in plain words — do not invent a cause.`;

function assertUuid(value: string, label: string): void {
  if (!UUID_RE.test(value)) throw new HttpError(400, `${label} must be a uuid`);
}

async function query(sql: string, params: unknown[] = []): Promise<Row[]> {
  const result = await getPool().query(sql, params);
  return result.rows;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(raw || "{}"));
  } catch {
    throw new HttpError(400, "Tool arguments were not valid JSON");
  }
}

function addDaysIso(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d!));
  utc.setUTCDate(utc.getUTCDate() + delta);
  return utc.toISOString().slice(0, 10);
}

/** Resolve today / yesterday / ISO into YYYY-MM-DD. */
export function resolveShopDayToken(token: string, shopToday: string): string | null {
  const raw = token.trim().toLowerCase();
  if (!raw) return null;
  if (ISO_DAY.test(token.trim())) return token.trim();
  if (raw === "today" || raw === "aaj") return shopToday;
  if (raw === "yesterday" || raw === "kal") return addDaysIso(shopToday, -1);
  if (raw === "day before yesterday" || raw === "parso") return addDaysIso(shopToday, -2);
  return null;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function buildDaySnapshot(day: string, rows: DaySkuQty[]): DaySalesSnapshot {
  const units = rows.reduce((sum, row) => sum + row.qty, 0);
  const observed = rows.filter((row) => row.is_observed && row.qty > 0).length;
  const thin =
    rows.length === 0 || observed === 0 || (rows.length > 0 && observed < 2 && units <= 1);
  let thin_reason: string | null = null;
  if (rows.length === 0) thin_reason = `No sales_daily rows for ${day}.`;
  else if (observed === 0) thin_reason = `No observed SKU sales on ${day}.`;
  else if (thin) thin_reason = `Only ${observed} observed SKU sale(s) on ${day} — thin signal.`;
  const top = [...rows]
    .filter((row) => row.qty > 0)
    .sort((a, b) => b.qty - a.qty || a.sku.localeCompare(b.sku))
    .slice(0, 5)
    .map((row) => ({ sku: row.sku, name: row.name, qty: row.qty }));
  return {
    day,
    units,
    observed_sku_count: observed,
    sku_rows: rows.length,
    thin,
    thin_reason,
    top,
  };
}

export function buildDayCompare(dayA: string, dayB: string, rowsA: DaySkuQty[], rowsB: DaySkuQty[]): DayCompareResult {
  const snapA = buildDaySnapshot(dayA, rowsA);
  const snapB = buildDaySnapshot(dayB, rowsB);
  const bySku = new Map<string, { sku: string; name: string; qty_a: number; qty_b: number }>();
  for (const row of rowsA) {
    bySku.set(row.sku, { sku: row.sku, name: row.name, qty_a: row.qty, qty_b: 0 });
  }
  for (const row of rowsB) {
    const existing = bySku.get(row.sku);
    if (existing) {
      existing.qty_b = row.qty;
      if (!existing.name) existing.name = row.name;
    } else {
      bySku.set(row.sku, { sku: row.sku, name: row.name, qty_a: 0, qty_b: row.qty });
    }
  }
  const top_movers = [...bySku.values()]
    .map((row) => ({ ...row, delta: row.qty_a - row.qty_b }))
    .filter((row) => row.delta !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.sku.localeCompare(b.sku))
    .slice(0, 8);

  const honesty: string[] = [];
  if (snapA.thin_reason) honesty.push(snapA.thin_reason);
  if (snapB.thin_reason) honesty.push(snapB.thin_reason);
  if (snapA.thin || snapB.thin) {
    honesty.push("Treat the comparison as directional only — one or both days have thin sales_daily coverage.");
  }
  if (top_movers.length === 0 && !snapA.thin && !snapB.thin) {
    honesty.push("No SKU-level unit changes between these two days.");
  }

  const delta = snapA.units - snapB.units;
  const direction = delta > 0 ? "day_a_higher" : delta < 0 ? "day_b_higher" : "same";
  const summary =
    delta === 0
      ? `${dayA} and ${dayB} both sold ${snapA.units} units.`
      : `${dayA} sold ${snapA.units} units and ${dayB} sold ${snapB.units} units, so ${dayA} sold ${Math.abs(delta)} units ${delta > 0 ? "MORE" : "FEWER"} than ${dayB}.`;

  return {
    day_a: snapA,
    day_b: snapB,
    delta_units: delta,
    direction,
    summary,
    top_movers,
    honesty,
  };
}

export function buildSkuSpikeExplanation(input: {
  sku: string;
  name: string;
  focusDay: string;
  series: SkuDayPoint[];
  activity: ActivityHint[];
}): SkuSpikeResult {
  const { sku, name, focusDay, series, activity } = input;
  const focus = series.find((row) => row.day === focusDay);
  const focusQty = focus?.qty ?? 0;
  const others = series.filter((row) => row.day !== focusDay).map((row) => row.qty);
  const observedDays = series.filter((row) => row.is_observed).length;
  const windowAvg = others.length ? others.reduce((a, b) => a + b, 0) / others.length : 0;
  const windowMed = median(others);
  const baseline = Math.max(windowMed, windowAvg, 0);
  const spikeRatio = baseline > 0 ? focusQty / baseline : focusQty > 0 ? null : 0;
  const spike =
    focusQty > 0 &&
    ((baseline > 0 && focusQty >= baseline * 1.5 && focusQty - baseline >= 1) ||
      (baseline === 0 && focusQty >= 2));

  const honesty: string[] = [];
  if (series.length === 0) honesty.push("No sales_daily history for this SKU in the recent window.");
  else if (observedDays < 3) {
    honesty.push(`Only ${observedDays} observed sales_daily day(s) for this SKU — thin history.`);
  }
  if (!focus) honesty.push(`No sales_daily row on focus day ${focusDay}.`);
  else if (!focus.is_observed) honesty.push(`Focus day ${focusDay} is not marked observed.`);
  if (!spike && focusQty > 0) {
    honesty.push("Units on the focus day are not a clear spike versus the recent window.");
  }
  if (spike && activity.length === 0) {
    honesty.push(
      "No nearby Activity (stock adjust / restock / catalogue / delivery) — shop logs do not explain the spike.",
    );
  }

  let explanation: string;
  if (series.length === 0) {
    explanation = `No sales_daily data for ${sku} — cannot explain a spike.`;
  } else if (!focus) {
    explanation = `${name} (${sku}) has no sales_daily row on ${focusDay}.`;
  } else if (spike && activity.length > 0) {
    const acts = activity
      .slice(0, 3)
      .map((row) => `${row.day} ${row.action}`)
      .join("; ");
    explanation = `${name} sold ${focusQty} on ${focusDay} vs ~${baseline.toFixed(1)} typical in the window. Nearby Activity: ${acts}. Treat as a hint, not proof.`;
  } else if (spike) {
    explanation = `${name} sold ${focusQty} on ${focusDay} vs ~${baseline.toFixed(1)} typical, but Activity has no nearby cause — honest answer is we do not know why from shop logs.`;
  } else {
    explanation = `${name} on ${focusDay}: ${focusQty} units (window avg ${windowAvg.toFixed(1)}, median ${windowMed.toFixed(1)}). Not a clear spike.`;
  }

  return {
    sku,
    name,
    focus_day: focusDay,
    focus_qty: focusQty,
    series,
    window_avg: Number(windowAvg.toFixed(2)),
    window_median: Number(windowMed.toFixed(2)),
    spike,
    spike_ratio: spikeRatio === null ? null : Number(spikeRatio.toFixed(2)),
    related_activity: activity,
    honesty,
    explanation,
  };
}

async function shopToday(): Promise<string> {
  const rows = await query(`SELECT to_char(${sqlShopToday()}, 'YYYY-MM-DD') AS shop_today`);
  return String(rows[0]?.shop_today ?? new Date().toISOString().slice(0, 10));
}

async function loadDaySkuRows(shopId: string, day: string): Promise<DaySkuQty[]> {
  const rows = await query(
    `SELECT p.sku, p.name, sd.qty, sd.is_observed
     FROM sales_daily sd
     JOIN products p ON p.id = sd.product_id
     WHERE sd.shop_id = $1 AND sd.day = $2::date
     ORDER BY sd.qty DESC, p.sku ASC`,
    [shopId, day],
  );
  return rows.map((row) => ({
    sku: String(row.sku),
    name: String(row.name),
    qty: Number(row.qty ?? 0),
    is_observed: row.is_observed === true || row.is_observed === "t" || row.is_observed === "true",
  }));
}

export async function compareSalesDaysTool(
  shopId: string,
  dayARaw: string,
  dayBRaw: string,
): Promise<SalesToolResult> {
  assertUuid(shopId, "shop_id");
  const today = await shopToday();
  const dayA = resolveShopDayToken(dayARaw, today);
  const dayB = resolveShopDayToken(dayBRaw, today);
  if (!dayA || !dayB) {
    return {
      ok: false,
      content: JSON.stringify({
        error: "day_a and day_b must be YYYY-MM-DD, today, or yesterday",
        shop_today: today,
      }),
      summary: "Bad day tokens",
    };
  }
  const rowsA = await loadDaySkuRows(shopId, dayA);
  const rowsB = await loadDaySkuRows(shopId, dayB);
  const compare = buildDayCompare(dayA, dayB, rowsA, rowsB);
  return {
    ok: true,
    content: JSON.stringify({ shop_today: today, compare }),
    summary: compare.honesty.length
      ? `${compare.summary} (thin data noted)`
      : compare.summary,
  };
}

async function resolveProduct(
  shopId: string,
  skuOrName: string,
): Promise<{ id: string; sku: string; name: string } | null> {
  const needle = skuOrName.trim();
  if (!needle) return null;
  const exact = await query(
    `SELECT id, sku, name FROM products
     WHERE shop_id = $1 AND upper(sku) = upper($2)
     LIMIT 1`,
    [shopId, needle],
  );
  if (exact[0]) {
    return { id: String(exact[0].id), sku: String(exact[0].sku), name: String(exact[0].name) };
  }
  const fuzzy = await query(
    `SELECT id, sku, name FROM products
     WHERE shop_id = $1
       AND (
         name ILIKE '%' || $2 || '%'
         OR sku ILIKE '%' || $2 || '%'
         OR EXISTS (
           SELECT 1 FROM unnest(coalesce(aliases, '{}'::text[])) AS a(alias)
           WHERE a.alias ILIKE '%' || $2 || '%'
         )
       )
     ORDER BY active DESC, sku ASC
     LIMIT 5`,
    [shopId, needle],
  );
  if (fuzzy.length === 1) {
    return { id: String(fuzzy[0]!.id), sku: String(fuzzy[0]!.sku), name: String(fuzzy[0]!.name) };
  }
  if (fuzzy.length > 1) {
    const maggi = fuzzy.find((row) => String(row.sku).toUpperCase().includes("MAGGI"));
    const pick = maggi ?? fuzzy[0]!;
    return { id: String(pick.id), sku: String(pick.sku), name: String(pick.name) };
  }
  return null;
}

export async function explainSkuSalesTool(
  shopId: string,
  skuOrName: string,
  focusDayRaw?: string | null,
): Promise<SalesToolResult> {
  assertUuid(shopId, "shop_id");
  const today = await shopToday();
  const product = await resolveProduct(shopId, skuOrName);
  if (!product) {
    return {
      ok: false,
      content: JSON.stringify({ error: `No SKU matched "${skuOrName.trim()}"`, shop_today: today }),
      summary: "SKU not found",
    };
  }

  const start = addDaysIso(today, -13);
  const seriesRows = await query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, qty, is_observed
     FROM sales_daily
     WHERE shop_id = $1 AND product_id = $2 AND day BETWEEN $3::date AND $4::date
     ORDER BY day ASC`,
    [shopId, product.id, start, today],
  );
  const series: SkuDayPoint[] = seriesRows.map((row) => ({
    day: String(row.day),
    qty: Number(row.qty ?? 0),
    is_observed: row.is_observed === true || row.is_observed === "t" || row.is_observed === "true",
  }));

  let focusDay =
    focusDayRaw && focusDayRaw.trim()
      ? resolveShopDayToken(focusDayRaw, today)
      : null;
  if (!focusDay) {
    // Default to the peak observed day in the window.
    const peak = [...series].sort((a, b) => b.qty - a.qty || b.day.localeCompare(a.day))[0];
    focusDay = peak?.day ?? today;
  }

  const from = addDaysIso(focusDay, -2);
  const to = addDaysIso(focusDay, 2);
  const activityRows = await query(
    `SELECT to_char(${sqlShopDate("created_at")}, 'YYYY-MM-DD') AS day,
            actor, action, detail
     FROM action_log
     WHERE shop_id = $1
       AND ${sqlShopDate("created_at")} BETWEEN $2::date AND $3::date
       AND (
         detail::text ILIKE '%' || $4 || '%'
         OR detail::text ILIKE '%' || $5 || '%'
         OR action IN (
           'stock_adjusted', 'sku_updated', 'sku_created',
           'restock_confirmed', 'vendor_email_sent', 'reorder_confirmed'
         )
       )
     ORDER BY created_at DESC
     LIMIT 20`,
    [shopId, from, to, product.sku, product.name],
  );
  // Prefer SKU-linked rows; keep a few general stock/restock hints if empty.
  const related: ActivityHint[] = activityRows
    .map((row) => ({
      day: String(row.day),
      action: String(row.action),
      actor: String(row.actor),
      detail: row.detail ?? {},
    }))
    .filter((row) => {
      const blob = JSON.stringify(row.detail).toLowerCase();
      return (
        blob.includes(product.sku.toLowerCase()) ||
        blob.includes(product.name.toLowerCase()) ||
        /stock_adjusted|restock|delivery|reorder/i.test(row.action)
      );
    })
    .slice(0, 8);

  const explained = buildSkuSpikeExplanation({
    sku: product.sku,
    name: product.name,
    focusDay,
    series,
    activity: related,
  });

  return {
    ok: true,
    content: JSON.stringify({ shop_today: today, analysis: explained }),
    summary: explained.spike
      ? `Spike note for ${product.sku} on ${focusDay}`
      : `Sales note for ${product.sku} on ${focusDay}`,
  };
}

export type WeeklySkuRow = {
  sku: string;
  name: string;
  week_qty: number;
  avg_daily: number;
  on_hand: number;
  days_cover_display: string;
  slow: boolean;
};

/** Slowest first. A SKU is slow when it sold nothing, or under half the median daily average. */
export function rankWeeklySkuSales(rows: Array<Record<string, unknown>>): WeeklySkuRow[] {
  const items = rows.map((row) => ({
    sku: String(row.sku ?? ""),
    name: String(row.name ?? ""),
    week_qty: Number(row.week_qty ?? 0),
    avg_daily: Number(row.avg_daily ?? 0),
    on_hand: Number(row.on_hand ?? 0),
    days_cover_display: String(row.days_cover_display ?? ""),
  }));
  const cutoff = median(items.map((row) => row.avg_daily)) / 2;
  return items
    .map((row) => ({ ...row, slow: row.week_qty === 0 || row.avg_daily < cutoff }))
    .sort((a, b) => a.week_qty - b.week_qty || a.sku.localeCompare(b.sku));
}

export async function weeklySkuSalesTool(shopId: string, limitRaw: unknown): Promise<SalesToolResult> {
  assertUuid(shopId, "shop_id");
  const analytics = await getOwnerAnalytics(shopId);
  const cover = Array.isArray(analytics.cover) ? (analytics.cover as Array<Record<string, unknown>>) : [];
  const sales = (analytics.sales ?? {}) as Record<string, unknown>;
  const limit = Math.min(50, Math.max(1, Math.floor(Number(limitRaw)) || 25));
  const ranked = rankWeeklySkuSales(cover);
  return {
    ok: true,
    content: JSON.stringify({
      window: { start_day: sales.start_day ?? null, end_day: sales.end_day ?? null, days: sales.window_days ?? 7 },
      active_sku_count: ranked.length,
      note: "Slowest first. slow=true means no sales this week or under half the median daily average.",
      items: ranked.slice(0, limit),
    }),
    summary: `Weekly sales for ${Math.min(limit, ranked.length)} of ${ranked.length} active SKUs`,
  };
}

/** Run a sales tool; return null when the name is not a sales tool. */
export async function tryRunSalesTool(shopId: string, call: ChatToolCall): Promise<SalesToolResult | null> {
  const name = call.function.name;
  if (name !== "compare_sales_days" && name !== "explain_sku_sales" && name !== "weekly_sku_sales") return null;
  const args = parseArgs(call.function.arguments);
  if (name === "weekly_sku_sales") return weeklySkuSalesTool(shopId, args.limit);
  if (name === "compare_sales_days") {
    return compareSalesDaysTool(
      shopId,
      typeof args.day_a === "string" ? args.day_a : "",
      typeof args.day_b === "string" ? args.day_b : "",
    );
  }
  return explainSkuSalesTool(
    shopId,
    typeof args.sku_or_name === "string" ? args.sku_or_name : "",
    typeof args.focus_day === "string" ? args.focus_day : null,
  );
}
