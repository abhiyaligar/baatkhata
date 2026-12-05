/**
 * Owner AI Tier 1 tools that are not plain reports: send_owner_summary (confirm-then-act, reuses the
 * daily summary path) and estimate_reorder_cost (read-only, totals computed in code).
 * Owner-only: names are listed in lib/counter-guardrails.ts.
 */
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import { formatPaiseDisplay } from "./analytics";
import { summaryChannelGap } from "./daily-summary";
import { getPool } from "./db";
import { listReorders } from "./orders";
import { getChannel, getOwnerAnalytics } from "./owner-ops";
import { planFromSteps, type OpsToolResult } from "./owner-assistant-ops";

export const OWNER_ACTION_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "send_owner_summary",
      description:
        "Send today's summary (sales, held orders, reorders, unmatched phrases) to the owner's Telegram chat. Use for 'summary bhejo', 'send me the summary'. Needs the owner's Confirm before it sends. If no Telegram chat is configured the result says so; tell the owner.",
      parameters: {
        type: "object",
        properties: { channel: { type: "string", enum: ["telegram"], description: "Default telegram" } },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "estimate_reorder_cost",
      description:
        "Cost of a reorder, totalled in code and grouped by vendor, from cost_paise (selling price is used, and flagged, when a SKU has no cost). Pass scope 'open drafts' or 'alerts', or skus (SKU codes, optionally with qty). Read-only. Quote summary_sentence; never add numbers yourself.",
      parameters: {
        type: "object",
        properties: {
          scope: { type: "string", enum: ["open drafts", "alerts"], description: "Which SKUs to price" },
          skus: {
            type: "array",
            description: "SKU codes, or {sku, qty} objects. Without qty, the suggested qty from drafts or alerts is used.",
            items: {
              anyOf: [
                { type: "string" },
                {
                  type: "object",
                  properties: { sku: { type: "string" }, qty: { type: "number" } },
                  required: ["sku"],
                },
              ],
            },
          },
        },
        additionalProperties: false,
      },
    },
  },
];

export const ACTION_TOOL_NAMES: readonly string[] = OWNER_ACTION_TOOLS.map((tool) => tool.function.name);

export const ACTION_SYSTEM_ADDON = `send_owner_summary sends today's summary to the owner's Telegram after Confirm ("summary bhejo"); if the result says no chat is configured, tell the owner how to fix it. estimate_reorder_cost(scope "open drafts" | "alerts" or skus) gives reorder cost per vendor; say which SKUs were priced at selling price because no cost is set.`;

// ---------------------------------------------------------------------------
// estimate_reorder_cost

export type ReorderCostLine = {
  sku: string;
  name: string;
  qty: number;
  vendor: string;
  cost_paise: number | null;
  price_paise: number;
};

export type ReorderCostEstimate = {
  lines: Array<ReorderCostLine & { unit_paise: number; line_paise: number; basis: "cost" | "price" }>;
  vendors: Array<{ vendor: string; sku_count: number; total_paise: number; total_display: string }>;
  total_paise: number;
  total_display: string;
  priced_at_selling_price: string[];
  summary_sentence: string;
};

/** Pure: every number comes from integer paise arithmetic here, never from the model. */
export function buildReorderCostEstimate(input: ReorderCostLine[]): ReorderCostEstimate {
  const lines = input.map((line) => {
    const hasCost = line.cost_paise != null && line.cost_paise > 0;
    const unit = hasCost ? Number(line.cost_paise) : line.price_paise;
    return { ...line, unit_paise: unit, line_paise: unit * line.qty, basis: hasCost ? ("cost" as const) : ("price" as const) };
  });
  const byVendor = new Map<string, { sku_count: number; total_paise: number }>();
  for (const line of lines) {
    const row = byVendor.get(line.vendor) ?? { sku_count: 0, total_paise: 0 };
    row.sku_count += 1;
    row.total_paise += line.line_paise;
    byVendor.set(line.vendor, row);
  }
  const vendors = [...byVendor.entries()]
    .map(([vendor, row]) => ({ vendor, ...row, total_display: formatPaiseDisplay(row.total_paise) }))
    .sort((a, b) => b.total_paise - a.total_paise || a.vendor.localeCompare(b.vendor));
  const total = lines.reduce((sum, line) => sum + line.line_paise, 0);
  const fallback = lines.filter((line) => line.basis === "price").map((line) => line.sku);
  const skuWord = lines.length === 1 ? "SKU" : "SKUs";
  const vendorWord = vendors.length === 1 ? "vendor" : "vendors";
  let sentence = `Estimated reorder cost is ${formatPaiseDisplay(total)} for ${lines.length} ${skuWord} across ${vendors.length} ${vendorWord}.`;
  if (vendors.length > 1) sentence += ` ${vendors.map((v) => `${v.vendor} ${v.total_display}`).join(", ")}.`;
  if (fallback.length > 0) {
    sentence += ` ${fallback.length} ${fallback.length === 1 ? "SKU has" : "SKUs have"} no cost set, so selling price was used: ${fallback.join(", ")}.`;
  }
  return {
    lines,
    vendors,
    total_paise: total,
    total_display: formatPaiseDisplay(total),
    priced_at_selling_price: fallback,
    summary_sentence: sentence,
  };
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function fail(error: string): OpsToolResult {
  return { ok: false, content: JSON.stringify({ error }), summary: error };
}

function wantedFromSkus(raw: unknown): Array<{ sku: string; qty: number | null }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ sku: string; qty: number | null }> = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) out.push({ sku: item.trim(), qty: null });
    else if (item && typeof item === "object") {
      const row = item as Record<string, unknown>;
      const sku = typeof row.sku === "string" ? row.sku.trim() : "";
      const qty = Number(row.qty);
      if (sku) out.push({ sku, qty: Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : null });
    }
  }
  return out;
}

export async function estimateReorderCostTool(shopId: string, args: Record<string, unknown>): Promise<OpsToolResult> {
  const scope = typeof args.scope === "string" ? args.scope.trim().toLowerCase() : "";
  const explicit = wantedFromSkus(args.skus);
  const suggested = new Map<string, number>();
  let wanted: Array<{ sku: string; qty: number | null }> = explicit;

  const drafts = await listReorders(shopId);
  const open = drafts.filter((row) => row.status === "pending_owner" || row.status === "auto_created");
  for (const row of open) suggested.set(String(row.sku), Number(row.suggested_qty ?? 0));

  if (explicit.length === 0) {
    if (scope === "open drafts" || scope === "drafts") {
      wanted = open.map((row) => ({ sku: String(row.sku), qty: Number(row.suggested_qty ?? 0) }));
    } else if (scope === "alerts" || scope === "stock alerts") {
      const analytics = await getOwnerAnalytics(shopId);
      const alerts = Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : [];
      wanted = alerts.map((raw) => {
        const row = raw as Record<string, unknown>;
        return { sku: String(row.sku ?? ""), qty: Number(row.suggested_qty ?? 0) };
      });
    } else {
      return fail("Pass scope 'open drafts' or 'alerts', or a list of skus.");
    }
  } else if (wanted.some((row) => row.qty == null)) {
    const analytics = await getOwnerAnalytics(shopId);
    const alerts = Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : [];
    for (const raw of alerts) {
      const row = raw as Record<string, unknown>;
      if (!suggested.has(String(row.sku))) suggested.set(String(row.sku), Number(row.suggested_qty ?? 0));
    }
  }

  const skuList = [...new Set(wanted.map((row) => row.sku).filter(Boolean))];
  if (skuList.length === 0) {
    return {
      ok: true,
      content: JSON.stringify({
        lines: [],
        vendors: [],
        total_paise: 0,
        total_display: formatPaiseDisplay(0),
        summary_sentence: `Nothing to price: no ${scope === "alerts" ? "stock alerts" : "open reorder drafts"} right now.`,
      }),
      summary: "Nothing to price",
    };
  }
  const found = await getPool().query(
    `SELECT p.sku, p.name, p.price_paise, p.cost_paise, s.name AS vendor
     FROM products p JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.shop_id = $1 AND p.sku = ANY($2::text[])`,
    [shopId, skuList],
  );
  const bySku = new Map(found.rows.map((row) => [String(row.sku), row as Record<string, unknown>]));
  const lines: ReorderCostLine[] = [];
  const unknown: string[] = [];
  const noQty: string[] = [];
  const seen = new Set<string>();
  for (const want of wanted) {
    const row = bySku.get(want.sku);
    if (!row) {
      unknown.push(want.sku);
      continue;
    }
    if (seen.has(want.sku)) continue;
    seen.add(want.sku);
    const qty = want.qty ?? suggested.get(want.sku) ?? 0;
    if (!(qty > 0)) {
      noQty.push(want.sku);
      continue;
    }
    lines.push({
      sku: want.sku,
      name: String(row.name),
      qty,
      vendor: String(row.vendor),
      cost_paise: row.cost_paise == null ? null : Number(row.cost_paise),
      price_paise: Number(row.price_paise ?? 0),
    });
  }
  if (lines.length === 0) {
    return fail(
      unknown.length > 0
        ? `No such SKU: ${unknown.join(", ")}. Use search_products to find the code.`
        : `No quantity to price for ${noQty.join(", ")}. Pass qty.`,
    );
  }
  const estimate = buildReorderCostEstimate(lines);
  let sentence = estimate.summary_sentence;
  if (unknown.length > 0) sentence += ` Not found and left out: ${unknown.join(", ")}.`;
  if (noQty.length > 0) sentence += ` No quantity known, left out: ${noQty.join(", ")}.`;
  return {
    ok: true,
    content: JSON.stringify({ ...estimate, summary_sentence: sentence, not_found: unknown, no_qty: noQty }),
    summary: `Reorder cost ${estimate.total_display}`,
  };
}

// ---------------------------------------------------------------------------
// send_owner_summary

export async function sendOwnerSummaryTool(shopId: string): Promise<OpsToolResult> {
  const gap = await summaryChannelGap(shopId);
  if (gap) {
    return {
      ok: false,
      content: JSON.stringify({ error: gap, sent: false, summary_sentence: `The summary was not sent. ${gap}` }),
      summary: gap,
    };
  }
  const saved = await getChannel(shopId);
  const summary = `Send today's summary to your ${saved.channel === "whatsapp" ? "WhatsApp" : "Telegram"}`;
  const pending = planFromSteps([{ tool: "send_owner_summary", summary, args: {} }], summary);
  return {
    ok: true,
    content: JSON.stringify({ needs_confirmation: true, plan: pending }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
  };
}

/** Run an action tool; return null when the name is not one of them. */
export async function tryRunActionTool(shopId: string, call: ChatToolCall): Promise<OpsToolResult | null> {
  const name = call.function.name;
  if (!ACTION_TOOL_NAMES.includes(name)) return null;
  const args = parseArgs(call.function.arguments);
  return name === "send_owner_summary" ? sendOwnerSummaryTool(shopId) : estimateReorderCostTool(shopId, args);
}
