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
import { ambiguousCustomerResult, findUdhaarCustomer, type UdhaarCustomer } from "./owner-assistant-reports";
import { getBalance, listBalances } from "./udhaar";
import { rupeesToPaise as parseRupeesToPaise } from "./udhaar-input";
import { loadReminderTargets, noChannelMessage, pickReminderChannel, loadReminderSetup } from "./udhaar-reminders";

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
  {
    type: "function",
    function: {
      name: "add_udhaar",
      description:
        "Add udhaar (credit given) to a customer: 'Ramesh ko 500 udhaar likho'. Pass name or phone and amount_rupees. Needs the owner's Confirm before anything is written. If several customers match, ask which one.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Customer name (fuzzy)" },
          phone: { type: "string", description: "Customer phone" },
          amount_rupees: { type: "number", description: "Amount in rupees, above zero" },
          note: { type: "string", description: "Optional short note" },
        },
        required: ["amount_rupees"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "record_udhaar_payment",
      description:
        "Record that a customer paid some of their udhaar: 'Ramesh ne 300 diye'. Pass name or phone, amount_rupees and method cash or upi (ask if the owner did not say). Needs Confirm. Cannot be more than the balance.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Customer name (fuzzy)" },
          phone: { type: "string", description: "Customer phone" },
          amount_rupees: { type: "number", description: "Amount in rupees, above zero" },
          method: { type: "string", enum: ["cash", "upi"] },
          note: { type: "string", description: "Optional short note" },
        },
        required: ["amount_rupees", "method"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "send_udhaar_reminder",
      description:
        "Send a payment reminder (in the customer's language) to one customer (name or phone) or to everyone whose udhaar is older than older_than_days ('sabko reminder bhejo jinka 30 din se baaki hai'). Needs the owner's Confirm; never sent before that. Uses the customer's Telegram, WhatsApp (if set up) or email. If nobody can be reached the result says so; tell the owner.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Customer name (fuzzy)" },
          phone: { type: "string", description: "Customer phone" },
          older_than_days: { type: "number", description: "Remind everyone whose oldest unpaid credit is older than this many days" },
          min_amount_rupees: { type: "number", description: "With older_than_days: only balances of at least this many rupees" },
        },
        additionalProperties: false,
      },
    },
  },
];

export const ACTION_TOOL_NAMES: readonly string[] = OWNER_ACTION_TOOLS.map((tool) => tool.function.name);

export const ACTION_SYSTEM_ADDON = `send_owner_summary sends today's summary to the owner's Telegram after Confirm ("summary bhejo"); if the result says no chat is configured, tell the owner how to fix it. estimate_reorder_cost(scope "open drafts" | "alerts" or skus) gives reorder cost per vendor; say which SKUs were priced at selling price because no cost is set.
Udhaar (customer credit; udhaar, udhar, khata, credit, baaki, dena hai, paisa lena hai, saala, kadan, appu, kadam): udhaar_balances (who owes, optional min_amount_rupees, older_than_days) and customer_udhaar (one customer) are reads. add_udhaar, record_udhaar_payment (ask cash or upi if not said) and send_udhaar_reminder only propose a plan; nothing is written or sent until the owner confirms. When the owner names the customer in the same message ("Abhi ke khate me 200 rupaye likh do", "udhaar 300 Ramesh"), call add_udhaar with that name straight away; a short name like Abhi is a customer, not the Hindi word for "now". Ask which customer only when no name or phone was given. If a result is ambiguous, ask which customer. Quote amounts from summary_sentence only. If a reminder result says nobody can be reached, tell the owner why.`;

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

// ---------------------------------------------------------------------------
// Udhaar writes (confirm-then-act, like adjust_stock). Nothing is written or sent here.

/** Same strict parser as the REST routes: at most two decimals, above zero, within the entry limit. */
function rupeesToPaise(raw: unknown): number | null {
  try {
    return parseRupeesToPaise(raw);
  } catch {
    return null;
  }
}

function pendingResult(tool: "add_udhaar" | "record_udhaar_payment" | "send_udhaar_reminder", summary: string, args: Record<string, unknown>, extra: Record<string, unknown> = {}): OpsToolResult {
  const pending = planFromSteps([{ tool, summary, args }], summary);
  return {
    ok: true,
    content: JSON.stringify({ needs_confirmation: true, plan: pending, summary_sentence: `${summary}. Waiting for your Confirm.`, ...extra }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
  };
}

async function pickCustomer(shopId: string, args: Record<string, unknown>): Promise<{ customer: UdhaarCustomer } | { result: OpsToolResult }> {
  const needle = String(args.name ?? args.phone ?? "").trim();
  if (!needle) return { result: fail("Pass the customer's name or phone.") };
  const found = await findUdhaarCustomer(shopId, args);
  if (found.kind === "none") return { result: fail(`No customer matched "${needle}".`) };
  if (found.kind === "ambiguous") return { result: ambiguousCustomerResult(needle, found.customers) };
  return { customer: found.customer };
}

export async function addUdhaarTool(shopId: string, args: Record<string, unknown>): Promise<OpsToolResult> {
  const amount = rupeesToPaise(args.amount_rupees);
  if (amount == null) return fail("Give the amount in rupees, above zero, with at most two decimals.");
  const picked = await pickCustomer(shopId, args);
  if ("result" in picked) return picked.result;
  const { customer } = picked;
  const note = typeof args.note === "string" ? args.note.trim().slice(0, 200) : "";
  const summary = `Add ${formatPaiseDisplay(amount)} udhaar for ${customer.name}`;
  return pendingResult("add_udhaar", summary, { customer_id: customer.id, customer_name: customer.name, amount_paise: amount, ...(note ? { note } : {}) });
}

export async function recordUdhaarPaymentTool(shopId: string, args: Record<string, unknown>): Promise<OpsToolResult> {
  const amount = rupeesToPaise(args.amount_rupees);
  if (amount == null) return fail("Give the amount in rupees, above zero, with at most two decimals.");
  const method = typeof args.method === "string" ? args.method.trim().toLowerCase() : "";
  if (method !== "cash" && method !== "upi") return fail("Ask the owner whether the payment was cash or upi.");
  const picked = await pickCustomer(shopId, args);
  if ("result" in picked) return picked.result;
  const { customer } = picked;
  const balance = (await getBalance(shopId, customer.id)).balance_paise;
  if (balance <= 0) return fail(`${customer.name} owes nothing, so there is no udhaar to record a payment against.`);
  if (amount > balance) return fail(`${customer.name} owes only ${formatPaiseDisplay(balance)}, which is less than ${formatPaiseDisplay(amount)}.`);
  const note = typeof args.note === "string" ? args.note.trim().slice(0, 200) : "";
  const summary = `Record ${formatPaiseDisplay(amount)} ${method} payment from ${customer.name} (owes ${formatPaiseDisplay(balance)}, then ${formatPaiseDisplay(balance - amount)})`;
  return pendingResult("record_udhaar_payment", summary, { customer_id: customer.id, customer_name: customer.name, amount_paise: amount, method, ...(note ? { note } : {}) });
}

const REMINDER_CAP = 50;

export async function sendUdhaarReminderTool(shopId: string, args: Record<string, unknown>): Promise<OpsToolResult> {
  const olderThan = Math.floor(Number(args.older_than_days));
  const bulk = Number.isFinite(olderThan) && olderThan > 0 && !args.name && !args.phone;
  let ids: string[];
  let label: string;
  let totalPaise = 0;
  if (bulk) {
    const minRupees = Number(args.min_amount_rupees);
    const page = await listBalances(shopId, {
      olderThanDays: olderThan,
      minAmountPaise: Number.isFinite(minRupees) && minRupees > 0 ? Math.round(minRupees * 100) : undefined,
      limit: REMINDER_CAP,
    });
    if (page.items.length === 0) return fail(`No customer has udhaar unpaid for more than ${olderThan} days.`);
    ids = page.items.map((row) => row.customer_id);
    totalPaise = page.items.reduce((sum, row) => sum + row.balance_paise, 0);
    label = `${page.items.length} customer${page.items.length === 1 ? "" : "s"} whose udhaar is older than ${olderThan} days (${formatPaiseDisplay(totalPaise)})`;
    if (page.total > page.items.length) label += `, the biggest ${page.items.length} of ${page.total}`;
  } else {
    const picked = await pickCustomer(shopId, args);
    if ("result" in picked) return picked.result;
    const balance = (await getBalance(shopId, picked.customer.id)).balance_paise;
    if (balance <= 0) return fail(`${picked.customer.name} owes nothing, so no reminder is needed.`);
    ids = [picked.customer.id];
    totalPaise = balance;
    label = `${picked.customer.name} (${formatPaiseDisplay(balance)})`;
  }
  const setup = await loadReminderSetup();
  const targets = await loadReminderTargets(shopId, ids);
  const reachable = targets.filter((t) => pickReminderChannel(t, setup));
  const unreachable = targets.filter((t) => !pickReminderChannel(t, setup));
  if (reachable.length === 0) {
    const message = noChannelMessage(targets.map((t) => t.name), setup);
    return {
      ok: false,
      content: JSON.stringify({ sent: false, reachable_count: 0, unreachable: unreachable.map((t) => t.name), error: message, summary_sentence: message }),
      summary: message,
    };
  }
  const summary = `Send udhaar reminder to ${label}${unreachable.length > 0 ? `; cannot reach ${unreachable.map((t) => t.name).join(", ")}` : ""}`;
  return pendingResult(
    "send_udhaar_reminder",
    summary,
    { customer_ids: reachable.map((t) => t.id) },
    { reachable_count: reachable.length, unreachable: unreachable.map((t) => t.name), total_outstanding_paise: totalPaise },
  );
}

/** Run an action tool; return null when the name is not one of them. */
export async function tryRunActionTool(shopId: string, call: ChatToolCall): Promise<OpsToolResult | null> {
  const name = call.function.name;
  if (!ACTION_TOOL_NAMES.includes(name)) return null;
  const args = parseArgs(call.function.arguments);
  switch (name) {
    case "send_owner_summary":
      return sendOwnerSummaryTool(shopId);
    case "add_udhaar":
      return addUdhaarTool(shopId, args);
    case "record_udhaar_payment":
      return recordUdhaarPaymentTool(shopId, args);
    case "send_udhaar_reminder":
      return sendUdhaarReminderTool(shopId, args);
    default:
      return estimateReorderCostTool(shopId, args);
  }
}
