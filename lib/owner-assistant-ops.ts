/**
 * Owner assistant ops helpers: confirm-then-act plans, session memory, activity lines.
 */
import { randomUUID } from "crypto";
import { formatPaise } from "./agent/reply";
import { formatVendorPoMessage, formatVendorPoSubject } from "./channels";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { mailEnv, sendVendorEmail } from "./mail";
import { confirmReorder, createPurchaseOrder, listOrders, listReorders, restockSku } from "./orders";
import { getOwnerAnalytics, listVendors, notifyVendorForReorder } from "./owner-ops";
import { buildReorderPriorities, summarisePriorities, type PriorityAlert, type PriorityRow } from "./reorder-priority";
import { orderStatusLabel } from "./order-labels";
import { sendDailySummary } from "./daily-summary";
import { runCatalogueStep } from "./owner-assistant-catalogue";
import { runApproveOrdersStep } from "./owner-assistant-orders";
import { runUdhaarStep } from "./owner-assistant-udhaar";
import { runVendorPayablesStep } from "./owner-assistant-vendor-payables";
import { runExpenseStep } from "./owner-assistant-expenses";
import { runCounterPurchaseStep } from "./owner-assistant-counter-purchase";
import { runCounterOrderStep } from "./owner-assistant-counter-order";
import { getProductBySku, listProducts, previewUndoLastCatalogueChange, undoLastCatalogueChange, updateProduct } from "./products";

export type OwnerSessionMemory = {
  last_sku: string | null;
  last_vendor_id: string | null;
  last_vendor_name: string | null;
  /** SKUs of the last "which one?" list, in the order the owner saw them, so a bare "1" or "2" can pick one. */
  pick_skus?: string[];
  /** Ids of the orders from the last list_orders result, so "approve all" after a listing means those orders. */
  order_ids?: string[];
  /** A stock-list photo line waiting on "which one?": the delta for the picked SKU and the lines already resolved. */
  stock_pick?: StockPick;
};

export type StockPick = { delta: number; rest: Array<{ sku: string; delta: number }> };

export type PendingOwnerStepTool =
  | "adjust_stock"
  | "undo_last_change"
  | "restock_sku"
  | "create_po"
  | "update_sku_price"
  | "send_vendor_email"
  | "bulk_price_change"
  | "approve_reorder"
  | "send_po"
  | "send_owner_summary"
  | "add_udhaar"
  | "record_udhaar_payment"
  | "send_udhaar_reminder"
  | "add_vendor_bill"
  | "record_vendor_payment"
  | "add_expense"
  | "record_counter_purchase"
  | "create_counter_order"
  | "approve_orders"
  | "create_sku"
  | "update_sku"
  | "bulk_retire_skus"
  | "bulk_update_aliases"
  | "bulk_set_substitute_groups"
  | "bulk_import_skus"
  | "link_vendor_sku";

export type PendingOwnerStep = {
  tool: PendingOwnerStepTool;
  summary: string;
  args: Record<string, unknown>;
};

export type PendingOwnerAction = {
  id: string;
  /** Single-step tool name, or multi_step_plan when steps.length > 1. */
  tool: PendingOwnerStepTool | "multi_step_plan";
  summary: string;
  args: Record<string, unknown>;
  /** One Confirm runs every step in order. */
  steps: PendingOwnerStep[];
};

export type OpsRecovery = {
  kind: "tool_failure";
  tool: string;
  message: string;
  can_retry: boolean;
  draft?: { to: string | null; subject: string; body: string };
  /** Remaining plan (failed step + later steps) for Retry. */
  retry_action?: PendingOwnerAction | null;
};

export type OpsToolResult = {
  ok: boolean;
  content: string;
  summary: string;
  pending?: PendingOwnerAction | null;
  activity_line?: string | null;
  activity_lines?: string[];
  session_patch?: Partial<OwnerSessionMemory>;
  recovery?: OpsRecovery | null;
  /** Structured reply cards the panel renders with one-tap actions. */
  cards?: OwnerReplyCard[];
};

export type OwnerReplyCard = {
  kind: "reorder_priorities";
  title: string;
  rows: Array<
    Omit<PriorityRow, "actions"> & {
      actions: Array<{ kind: string; label: string; action: PendingOwnerAction | null; prompt: string | null }>;
    }
  >;
};

const STEP_TOOLS = new Set<string>([
  "adjust_stock",
  "undo_last_change",
  "restock_sku",
  "create_po",
  "update_sku_price",
  "send_vendor_email",
  "bulk_price_change",
  "approve_reorder",
  "send_po",
  "send_owner_summary",
  "add_udhaar",
  "record_udhaar_payment",
  "send_udhaar_reminder",
  "add_vendor_bill",
  "record_vendor_payment",
  "add_expense",
  "record_counter_purchase",
  "create_counter_order",
  "approve_orders",
  "create_sku",
  "update_sku",
  "bulk_retire_skus",
  "bulk_update_aliases",
  "bulk_set_substitute_groups",
  "bulk_import_skus",
  "link_vendor_sku",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function emptySessionMemory(): OwnerSessionMemory {
  return { last_sku: null, last_vendor_id: null, last_vendor_name: null };
}

export function normalizeSessionMemory(value: unknown): OwnerSessionMemory {
  const base = emptySessionMemory();
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const row = value as Record<string, unknown>;
  return {
    last_sku: typeof row.last_sku === "string" && row.last_sku.trim() ? row.last_sku.trim() : null,
    last_vendor_id:
      typeof row.last_vendor_id === "string" && UUID_RE.test(row.last_vendor_id.trim())
        ? row.last_vendor_id.trim()
        : null,
    last_vendor_name:
      typeof row.last_vendor_name === "string" && row.last_vendor_name.trim()
        ? row.last_vendor_name.trim()
        : null,
    ...pickSkusField(row.pick_skus),
    ...orderIdsField(row.order_ids),
    ...stockPickField(row.stock_pick),
  };
}

function stockPickField(value: unknown): { stock_pick?: StockPick } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const row = value as Record<string, unknown>;
  if (typeof row.delta !== "number" || !Number.isFinite(row.delta) || row.delta === 0) return {};
  const rest = (Array.isArray(row.rest) ? row.rest : [])
    .flatMap((item) => {
      const entry = item as Record<string, unknown> | null;
      if (!entry || typeof entry.sku !== "string" || !entry.sku.trim()) return [];
      if (typeof entry.delta !== "number" || !Number.isFinite(entry.delta)) return [];
      return [{ sku: entry.sku.trim(), delta: entry.delta }];
    })
    .slice(0, 30);
  return { stock_pick: { delta: row.delta, rest } };
}

function orderIdsField(value: unknown): { order_ids?: string[] } {
  if (!Array.isArray(value)) return {};
  const ids = value.filter((v): v is string => typeof v === "string" && UUID_RE.test(v.trim())).map((v) => v.trim()).slice(0, 100);
  return ids.length > 0 ? { order_ids: ids } : {};
}

function pickSkusField(value: unknown): { pick_skus?: string[] } {
  if (!Array.isArray(value)) return {};
  const skus = value.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim()).slice(0, 10);
  return skus.length > 0 ? { pick_skus: skus } : {};
}

export function mergeSessionMemory(
  current: OwnerSessionMemory,
  patch?: (Partial<Omit<OwnerSessionMemory, "stock_pick">> & { stock_pick?: StockPick | null }) | null,
): OwnerSessionMemory {
  if (!patch) return current;
  const pick = patch.pick_skus !== undefined ? patch.pick_skus : current.pick_skus;
  const stock = patch.stock_pick !== undefined ? patch.stock_pick : current.stock_pick;
  const orders = patch.order_ids !== undefined ? patch.order_ids : current.order_ids;
  return {
    ...(orders && orders.length > 0 ? { order_ids: orders } : {}),
    ...(pick && pick.length > 0 ? { pick_skus: pick } : {}),
    ...(stock ? { stock_pick: stock } : {}),
    last_sku: patch.last_sku !== undefined ? patch.last_sku : current.last_sku,
    last_vendor_id: patch.last_vendor_id !== undefined ? patch.last_vendor_id : current.last_vendor_id,
    last_vendor_name:
      patch.last_vendor_name !== undefined ? patch.last_vendor_name : current.last_vendor_name,
  };
}

function parsePendingStep(value: unknown): PendingOwnerStep | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const tool = row.tool;
  if (typeof tool !== "string" || !STEP_TOOLS.has(tool)) return null;
  const summary = typeof row.summary === "string" ? row.summary : "Confirm this change";
  const args =
    row.args && typeof row.args === "object" && !Array.isArray(row.args)
      ? (row.args as Record<string, unknown>)
      : {};
  return { tool: tool as PendingOwnerStepTool, summary, args };
}

export function parsePendingAction(value: unknown): PendingOwnerAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : randomUUID();
  const rawSteps = Array.isArray(row.steps) ? row.steps : null;
  const parsedSteps = rawSteps
    ? rawSteps.map(parsePendingStep).filter((step): step is PendingOwnerStep => step != null)
    : [];

  if (parsedSteps.length > 0) {
    const summary =
      typeof row.summary === "string" && row.summary.trim()
        ? row.summary
        : parsedSteps.map((step) => step.summary).join(" · ");
    const tool =
      parsedSteps.length > 1
        ? ("multi_step_plan" as const)
        : parsedSteps[0]!.tool;
    const args =
      row.args && typeof row.args === "object" && !Array.isArray(row.args)
        ? (row.args as Record<string, unknown>)
        : parsedSteps.length === 1
          ? parsedSteps[0]!.args
          : { step_count: parsedSteps.length };
    return { id, tool, summary, args, steps: parsedSteps };
  }

  const tool = row.tool;
  if (typeof tool !== "string" || !STEP_TOOLS.has(tool)) return null;
  const summary = typeof row.summary === "string" ? row.summary : "Confirm this change";
  const args =
    row.args && typeof row.args === "object" && !Array.isArray(row.args)
      ? (row.args as Record<string, unknown>)
      : {};
  const step: PendingOwnerStep = {
    tool: tool as PendingOwnerStepTool,
    summary,
    args,
  };
  return { id, tool: step.tool, summary, args, steps: [step] };
}

export function mergePendingActions(
  current: PendingOwnerAction | null,
  next: PendingOwnerAction | null,
): PendingOwnerAction | null {
  if (!current) return next;
  if (!next) return current;
  const steps = [...current.steps, ...next.steps];
  const summary = steps.map((step) => step.summary).join(" · ");
  return {
    id: current.id || next.id || randomUUID(),
    tool: steps.length > 1 ? "multi_step_plan" : steps[0]!.tool,
    summary,
    args: steps.length === 1 ? steps[0]!.args : { step_count: steps.length },
    steps,
  };
}

export function planFromSteps(steps: PendingOwnerStep[], summary?: string): PendingOwnerAction {
  if (steps.length === 0) {
    throw new HttpError(400, "Plan needs at least one step");
  }
  const combined = summary?.trim() || steps.map((step) => step.summary).join(" · ");
  return {
    id: randomUUID(),
    tool: steps.length > 1 ? "multi_step_plan" : steps[0]!.tool,
    summary: combined,
    args: steps.length === 1 ? steps[0]!.args : { step_count: steps.length },
    steps,
  };
}

function productMatchesQuery(product: Record<string, unknown>, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return false;
  const sku = String(product.sku ?? "").toLowerCase();
  const name = String(product.name ?? "").toLowerCase();
  const group = String(product.substitute_group ?? "").toLowerCase();
  const aliases = Array.isArray(product.aliases)
    ? product.aliases.map((alias) => String(alias).toLowerCase())
    : [];
  if (sku.includes(needle) || name.includes(needle) || group === needle || group.includes(needle)) {
    return true;
  }
  return aliases.some((alias) => alias.includes(needle) || needle.includes(alias));
}

export function looksLikeConfirmation(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  if (!trimmed) return false;
  return /^(yes|y|ok|okay|confirm|confirmed|do it|go ahead|send it|please do|haan|ha|han|हाँ|हां|ठीक|sahi|kar do|karo)\b/.test(
    trimmed,
  );
}

export function looksLikeCancellation(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  if (!trimmed) return false;
  return /^(no|n|cancel|stop|nah|nope|never mind|nevermind|mat|नहीं|ना|cancel that|don't|do not)\b/.test(
    trimmed,
  );
}

/**
 * Short follow-ups that mean absolute on-hand for the session last SKU,
 * e.g. "make it 50", "set it to 12", "on hand 8".
 */
export function parseMakeItOnHand(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const match = trimmed.match(
    /^(?:make it|set(?: it)?(?: to)?|on hand|stock)\s+(\d+(?:\.\d+)?)\s*(?:on hand|units?|pcs?)?\.?$/i,
  );
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

export function looksLikeRestockIt(text: string): boolean {
  return /^(restock(?: it)?|reorder(?: it)?)\.?$/i.test(text.trim());
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function makePending(
  tool: PendingOwnerStepTool,
  summary: string,
  args: Record<string, unknown>,
): PendingOwnerAction {
  return planFromSteps([{ tool, summary, args }], summary);
}

async function resolveSku(
  shopId: string,
  skuArg: unknown,
  session: OwnerSessionMemory,
): Promise<string> {
  const fromArg = typeof skuArg === "string" ? skuArg.trim() : "";
  const sku = fromArg || session.last_sku || "";
  if (!sku) throw new HttpError(400, "sku is required (or refer to the last SKU in this chat)");
  const product = await getProductBySku(shopId, sku);
  return String(product.sku);
}

async function resolveVendor(
  shopId: string,
  supplierId?: string,
  vendorName?: string,
  session?: OwnerSessionMemory,
): Promise<{ id: string; name: string; email: string | null }> {
  const vendors = await listVendors(shopId);
  if (supplierId?.trim()) {
    const match = vendors.find((row) => String(row.id) === supplierId.trim());
    if (!match) throw new HttpError(404, "Vendor not found");
    return {
      id: String(match.id),
      name: String(match.name),
      email: match.email ? String(match.email) : null,
    };
  }
  const name = vendorName?.trim() || session?.last_vendor_name || "";
  if (name) {
    const needle = name.toLowerCase();
    const exact = vendors.filter((row) => String(row.name).toLowerCase() === needle);
    if (exact.length === 1) {
      return {
        id: String(exact[0]!.id),
        name: String(exact[0]!.name),
        email: exact[0]!.email ? String(exact[0]!.email) : null,
      };
    }
    const fuzzy = vendors.filter((row) => String(row.name).toLowerCase().includes(needle));
    if (fuzzy.length === 1) {
      return {
        id: String(fuzzy[0]!.id),
        name: String(fuzzy[0]!.name),
        email: fuzzy[0]!.email ? String(fuzzy[0]!.email) : null,
      };
    }
    if (fuzzy.length === 0 && exact.length === 0) throw new HttpError(404, `No vendor named ${name}`);
    throw new HttpError(409, `Multiple vendors match ${name}; pass supplier_id`);
  }
  if (session?.last_vendor_id) {
    const match = vendors.find((row) => String(row.id) === session.last_vendor_id);
    if (match) {
      return {
        id: String(match.id),
        name: String(match.name),
        email: match.email ? String(match.email) : null,
      };
    }
  }
  throw new HttpError(400, "supplier_id or vendor_name is required");
}

/** Undo is confirm-then-act: this only previews what would be restored. Nothing changes until Confirm. */
export async function proposeUndoLastChange(
  shopId: string,
  args: Record<string, unknown>,
): Promise<OpsToolResult> {
  const only = args.change_type === "price" ? "price" : undefined;
  try {
    const plan = await previewUndoLastCatalogueChange(shopId, { only });
    const summary = plan.summary;
    const pending = makePending("undo_last_change", summary, { action_id: plan.action_id, only: only ?? null });
    return {
      ok: true,
      content: JSON.stringify({ needs_confirmation: true, plan: pending, changes: plan.changes, warnings: plan.warnings }),
      summary: `Awaiting confirm: ${summary}`,
      pending,
      session_patch: plan.sku ? { last_sku: plan.sku } : undefined,
    };
  } catch (err) {
    if (err instanceof HttpError && (err.status === 404 || err.status === 409)) {
      return { ok: false, content: JSON.stringify({ error: err.message }), summary: err.message };
    }
    throw err;
  }
}

export async function proposeAdjustStock(
  shopId: string,
  args: Record<string, unknown>,
  session: OwnerSessionMemory,
): Promise<OpsToolResult> {
  const sku = await resolveSku(shopId, args.sku, session);
  const product = await getProductBySku(shopId, sku);
  const current = Number(product.on_hand ?? 0);
  const hasDelta = typeof args.delta === "number" && Number.isFinite(args.delta);
  const hasOnHand = typeof args.on_hand === "number" && Number.isFinite(args.on_hand);
  if (!hasDelta && !hasOnHand) {
    return {
      ok: false,
      content: JSON.stringify({ error: "Pass delta or on_hand" }),
      summary: "Need delta or on_hand",
    };
  }
  const next = hasOnHand
    ? Math.max(0, Number(args.on_hand))
    : Math.max(0, current + Number(args.delta));
  const delta = next - current;
  if (delta === 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: "On hand is already that value", sku, on_hand: current }),
      summary: `${sku} already at ${current}`,
      session_patch: { last_sku: sku },
    };
  }
  const signed = delta > 0 ? `+${delta}` : String(delta);
  const label = String(product.name ?? sku);
  const summary =
    delta > 0
      ? `Restock ${label} +${delta} (${current} → ${next}). This adds to stock now`
      : `Set ${sku} on hand ${current} → ${next} (${signed})`;
  const pending = makePending("adjust_stock", summary, { sku, on_hand: next, delta });
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      current_on_hand: current,
      next_on_hand: next,
      delta,
    }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    session_patch: { last_sku: sku },
  };
}

function positiveQty(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value.trim()) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
}

export async function proposeCreatePurchaseOrder(
  shopId: string,
  args: Record<string, unknown>,
  session: OwnerSessionMemory,
): Promise<OpsToolResult> {
  const sku = await resolveSku(shopId, args.sku, session);
  const product = await getProductBySku(shopId, sku);
  const label = String(product.name ?? sku);
  const vendorName = String(product.supplier_name ?? "").trim();
  if (!vendorName) {
    return {
      ok: false,
      content: JSON.stringify({ error: "This product has no vendor. Ask which vendor to order from.", sku }),
      summary: `${label} has no vendor. Which vendor should I order from?`,
      session_patch: { last_sku: sku },
    };
  }
  let qty = positiveQty(args.qty);
  let usedSuggested = false;
  if (qty == null) {
    const analytics = await getOwnerAnalytics(shopId);
    const alerts = Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : [];
    const alert = alerts.find((row) => {
      const item = asRecord(row);
      return typeof item.sku === "string" && item.sku.toUpperCase() === sku.toUpperCase();
    });
    qty = alert ? positiveQty(asRecord(alert).suggested_qty) : null;
    usedSuggested = qty != null;
  }
  if (qty == null) {
    return {
      ok: false,
      content: JSON.stringify({ error: "Quantity is required. Ask the owner how many to order.", sku }),
      summary: `How many ${label} should I order from ${vendorName}?`,
      session_patch: { last_sku: sku },
    };
  }
  const summary = `Create purchase order: ${label} × ${qty}${usedSuggested ? " (suggested qty)" : ""} from ${vendorName}. Stock changes only when the delivery is received`;
  const pending = makePending("create_po", summary, { sku, qty, vendor_name: vendorName, product_name: label });
  return {
    ok: true,
    content: JSON.stringify({ needs_confirmation: true, plan: pending, qty, used_suggested_qty: usedSuggested, vendor: vendorName }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    session_patch: { last_sku: sku, last_vendor_id: String(product.supplier_id), last_vendor_name: vendorName },
  };
}

export async function proposeRestockSku(
  shopId: string,
  args: Record<string, unknown>,
  session: OwnerSessionMemory,
): Promise<OpsToolResult> {
  // "restock to 20" is a target level, not a quantity: order the gap between the level and what is on hand.
  const toLevel = positiveQty(args.to_level);
  if (toLevel != null && positiveQty(args.qty) == null) {
    const sku = await resolveSku(shopId, args.sku, session);
    const product = await getProductBySku(shopId, sku);
    const onHand = Number(product.on_hand ?? 0);
    const gap = Math.ceil(toLevel - onHand);
    if (gap <= 0) {
      return {
        ok: false,
        content: JSON.stringify({ error: `${sku} already has ${onHand} on hand, at or above ${toLevel}. Nothing to order.`, sku, on_hand: onHand }),
        summary: `${sku} already at ${onHand}`,
        session_patch: { last_sku: sku },
      };
    }
    return proposeCreatePurchaseOrder(shopId, { ...args, sku, qty: gap }, session);
  }
  // An explicit quantity from the owner always wins over the suggested one.
  if (positiveQty(args.qty) != null) return proposeCreatePurchaseOrder(shopId, args, session);
  const sku = await resolveSku(shopId, args.sku, session);
  const product = await getProductBySku(shopId, sku);
  const analytics = await getOwnerAnalytics(shopId);
  const alerts = Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : [];
  const alert = alerts.find((row) => {
    const item = asRecord(row);
    return typeof item.sku === "string" && item.sku.toUpperCase() === sku.toUpperCase();
  });
  const suggested =
    alert && typeof asRecord(alert).suggested_qty === "number"
      ? Number(asRecord(alert).suggested_qty)
      : null;
  const label = String(product.name ?? sku);
  const vendor = String(product.supplier_name ?? "").trim();
  const from = vendor ? ` from ${vendor}` : "";
  const summary =
    suggested != null && suggested > 0
      ? `Confirm the reorder draft: ${label} × ${suggested} (suggested qty)${from}. Stock changes only when the delivery is received`
      : `Confirm the open reorder draft for ${label}${from}`;
  const pending = makePending("restock_sku", summary, { sku, suggested_qty: suggested });
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      alert: alert ?? null,
    }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    session_patch: { last_sku: sku },
  };
}

export async function proposePriceUpdate(
  shopId: string,
  sku: string,
  args: Record<string, unknown>,
): Promise<OpsToolResult> {
  const product = await getProductBySku(shopId, sku);
  const priceRupees = typeof args.price_rupees === "number" ? args.price_rupees : undefined;
  const pricePaise = typeof args.price_paise === "number" ? args.price_paise : undefined;
  if (priceRupees == null && pricePaise == null) {
    return {
      ok: false,
      content: JSON.stringify({ error: "price_rupees or price_paise is required" }),
      summary: "Missing price",
    };
  }
  const nextPaise =
    pricePaise != null ? Math.round(pricePaise) : Math.round(Number(priceRupees) * 100);
  const currentPaise = Math.round(Number(product.price_paise ?? 0));
  if (nextPaise === currentPaise) {
    return {
      ok: false,
      content: JSON.stringify({ error: "Price is already that value", sku, price_paise: currentPaise }),
      summary: `${sku} already at ${formatPaise(currentPaise)}`,
      session_patch: { last_sku: String(product.sku) },
    };
  }
  const summary = `Set ${product.sku} price ${formatPaise(currentPaise)} → ${formatPaise(nextPaise)}`;
  const pending = makePending("update_sku_price", summary, {
    sku: String(product.sku),
    price_paise: nextPaise,
  });
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      current_price_display: formatPaise(currentPaise),
      next_price_display: formatPaise(nextPaise),
    }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    session_patch: { last_sku: String(product.sku) },
  };
}

/**
 * Propose raising/lowering prices for every active SKU matching a query
 * (name / sku / alias / substitute_group), e.g. "raise all oils +5%".
 */
export async function proposeBulkPriceChange(
  shopId: string,
  args: Record<string, unknown>,
): Promise<OpsToolResult> {
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (!query) {
    return {
      ok: false,
      content: JSON.stringify({ error: "query is required (e.g. oil, Maggi)" }),
      summary: "Missing query",
    };
  }
  const percent = typeof args.percent === "number" && Number.isFinite(args.percent) ? args.percent : null;
  const amountRupees =
    typeof args.amount_rupees === "number" && Number.isFinite(args.amount_rupees)
      ? args.amount_rupees
      : null;
  if (percent == null && amountRupees == null) {
    return {
      ok: false,
      content: JSON.stringify({ error: "Pass percent (e.g. 5 or -5) or amount_rupees" }),
      summary: "Missing percent or amount",
    };
  }
  if (percent === 0 || amountRupees === 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: "Change amount is zero" }),
      summary: "No price change",
    };
  }

  const products = (await listProducts(shopId)).filter(
    (row) => row.active !== false && row.active !== "f" && productMatchesQuery(row, query),
  );
  if (products.length === 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: `No active SKUs match “${query}”` }),
      summary: `No SKUs match ${query}`,
    };
  }
  if (products.length > 40) {
    return {
      ok: false,
      content: JSON.stringify({ error: "Too many matches; narrow the query (max 40)" }),
      summary: "Too many matches",
    };
  }

  const updates = products.map((product) => {
    const currentPaise = Math.round(Number(product.price_paise ?? 0));
    const nextPaise =
      percent != null
        ? Math.max(0, Math.round(currentPaise * (1 + percent / 100)))
        : Math.max(0, currentPaise + Math.round(Number(amountRupees) * 100));
    return {
      sku: String(product.sku),
      name: String(product.name),
      current_paise: currentPaise,
      next_paise: nextPaise,
      current_display: formatPaise(currentPaise),
      next_display: formatPaise(nextPaise),
    };
  });
  const changed = updates.filter((row) => row.next_paise !== row.current_paise);
  if (changed.length === 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: "All matched prices already at that value", updates }),
      summary: "No price changes needed",
    };
  }

  const changeLabel =
    percent != null
      ? `${percent > 0 ? "+" : ""}${percent}%`
      : `${Number(amountRupees) > 0 ? "+" : ""}₹${Number(amountRupees)}`;
  const verb =
    (percent != null && percent < 0) || (amountRupees != null && amountRupees < 0) ? "Cut" : "Raise";
  const summary = `${verb} ${changed.length} “${query}” SKU${changed.length === 1 ? "" : "s"} ${changeLabel}`;
  const pending = makePending("bulk_price_change", summary, {
    query,
    percent,
    amount_rupees: amountRupees,
    updates: changed.map((row) => ({
      sku: row.sku,
      price_paise: row.next_paise,
      previous_paise: row.current_paise,
    })),
  });
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      matched: updates.length,
      changing: changed.length,
      samples: changed.slice(0, 8),
    }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    session_patch: { last_sku: changed[0]?.sku ?? null },
  };
}

/**
 * Restock every low-stock alert matching a query, optionally + draft/send vendor email.
 * Returns one multi-step plan so the owner confirms once.
 */
export async function proposeRestockMatchingPlan(
  shopId: string,
  args: Record<string, unknown>,
  session: OwnerSessionMemory,
): Promise<OpsToolResult> {
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (!query) {
    return {
      ok: false,
      content: JSON.stringify({ error: "query is required (e.g. Maggi)" }),
      summary: "Missing query",
    };
  }
  const includeVendorEmail = args.include_vendor_email === true || args.include_vendor_email === "true";
  const sendEmail = args.send_email === true || args.send_email === "true";

  const analytics = await getOwnerAnalytics(shopId);
  const alerts = Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : [];
  const matched = alerts.filter((row) => productMatchesQuery(asRecord(row), query));
  if (matched.length === 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: `No low-stock alerts match “${query}”`, query }),
      summary: `No low ${query} alerts`,
    };
  }

  const steps: PendingOwnerStep[] = [];
  for (const row of matched) {
    const item = asRecord(row);
    const sku = typeof item.sku === "string" ? item.sku : "";
    if (!sku) continue;
    const suggested =
      typeof item.suggested_qty === "number" && Number.isFinite(item.suggested_qty)
        ? Number(item.suggested_qty)
        : null;
    steps.push({
      tool: "restock_sku",
      summary:
        suggested != null && suggested > 0
          ? `Restock ${sku} (suggested +${suggested})`
          : `Restock ${sku}`,
      args: { sku, suggested_qty: suggested },
    });
  }

  if (steps.length === 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: `No restockable SKUs for “${query}”` }),
      summary: `No restockable ${query}`,
    };
  }

  let sessionPatch: Partial<OwnerSessionMemory> = {
    last_sku: typeof steps[0]?.args.sku === "string" ? String(steps[0].args.sku) : null,
  };

  if (includeVendorEmail || sendEmail) {
    const firstSku = String(steps[0]!.args.sku);
    const draft = await draftVendorEmailTool(
      shopId,
      {
        sku: firstSku,
        qty: typeof steps[0]!.args.suggested_qty === "number" ? steps[0]!.args.suggested_qty : undefined,
        send: sendEmail,
      },
      session,
    );
    sessionPatch = {
      ...sessionPatch,
      ...(draft.session_patch ?? {}),
    };
    if (draft.pending) {
      steps.push(...draft.pending.steps);
    } else if (includeVendorEmail && !sendEmail) {
      // Preview-only draft is not a confirm step; surface it in content.
      const pending = planFromSteps(steps, `Restock ${steps.length} low “${query}” SKU(s)`);
      return {
        ok: true,
        content: JSON.stringify({
          needs_confirmation: true,
          plan: pending,
          vendor_email_preview: JSON.parse(draft.content),
          tip: "Confirm restocks first. Ask to send the vendor email if you want mail to go out.",
        }),
        summary: `Awaiting confirm: ${pending.summary}`,
        pending,
        session_patch: sessionPatch,
      };
    }
  }

  const pending = planFromSteps(
    steps,
    steps.length === 1
      ? steps[0]!.summary
      : `Restock ${matched.length} low “${query}” SKU(s)${
          sendEmail ? " + send vendor email" : includeVendorEmail ? " + vendor email draft" : ""
        }`,
  );
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      matched_skus: steps.filter((step) => step.tool === "restock_sku").map((step) => step.args.sku),
      step_count: steps.length,
    }),
    summary: `Awaiting confirm: ${pending.summary}`,
    pending,
    session_patch: sessionPatch,
  };
}

export async function listStockAlertsTool(shopId: string): Promise<OpsToolResult> {
  const analytics = await getOwnerAnalytics(shopId);
  const alerts = Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : [];
  const slim: PriorityAlert[] = alerts.map((row) => {
    const item = asRecord(row);
    return {
      sku: String(item.sku ?? ""),
      name: String(item.name ?? ""),
      on_hand: Number(item.on_hand ?? 0),
      days_cover_display: typeof item.days_cover_display === "string" ? item.days_cover_display : undefined,
      reason: String(item.reason ?? ""),
      suggested_qty: Number(item.suggested_qty ?? 0),
      confidence_percent: typeof item.confidence_percent === "number" ? item.confidence_percent : undefined,
      confidence_reason: typeof item.confidence_reason === "string" ? item.confidence_reason : undefined,
    };
  });
  const reorders = await listReorders(shopId);
  const rows = buildReorderPriorities(
    slim,
    reorders.map((row) => ({
      id: String(row.id),
      sku: String(row.sku),
      status: String(row.status),
      suggested_qty: Number(row.suggested_qty ?? 0),
      supplier_name: typeof row.supplier_name === "string" ? row.supplier_name : null,
    })),
  );
  const card: OwnerReplyCard = {
    kind: "reorder_priorities",
    title: summarisePriorities(rows),
    rows: rows.map((row) => ({
      ...row,
      actions: row.actions.map((action) => ({
        kind: action.kind,
        label: action.label,
        action: action.step ? planFromSteps([action.step]) : null,
        prompt: action.prompt ?? null,
      })),
    })),
  };
  return {
    ok: true,
    content: JSON.stringify({
      reorder_priorities: rows.map((row) => ({
        sku: row.sku,
        name: row.name,
        on_hand: row.on_hand,
        reason: row.reason,
        suggested_qty: row.suggested_qty,
        state: row.state,
        state_label: row.state_label,
        confidence_percent: row.confidence_percent,
        confidence_reason: row.confidence_reason,
      })),
      stock_alert_count: rows.length,
      summary: card.title,
      tip: "Only SKUs with state needs_draft still need a new reorder. draft_pending needs the owner to approve; po_open is already ordered. Say confidence as a percent with its reason. The panel shows one-tap buttons.",
    }),
    summary: rows.length === 0 ? "No stock alerts" : `${rows.length} stock alert${rows.length === 1 ? "" : "s"}`,
    cards: rows.length > 0 ? [card] : undefined,
  };
}

export async function dailySalesTool(shopId: string): Promise<OpsToolResult> {
  const analytics = await getOwnerAnalytics(shopId);
  const daily = asRecord(analytics.daily);
  const sales = asRecord(analytics.sales);
  return {
    ok: true,
    content: JSON.stringify({ daily, sales_7d: sales }),
    summary:
      typeof daily.day === "string"
        ? `Daily sales ${daily.day}: ${Number(daily.units_sold ?? 0)} units`
        : "Loaded daily sales",
  };
}

export async function listRecentOrdersTool(shopId: string): Promise<OpsToolResult> {
  const orders = await listOrders(shopId);
  const slim = orders.slice(0, 12).map((row) => ({
    id: row.id,
    status: row.status,
    status_label: orderStatusLabel(String(row.status ?? "")),
    waiting_for_payment: row.status === "awaiting_payment_choice" || row.status === "upi_draft",
    customer_name: row.customer_name,
    total_display: row.total_display,
    line_count: row.line_count,
    raw_text: typeof row.raw_text === "string" ? String(row.raw_text).slice(0, 120) : "",
    created_at: row.created_at,
  }));
  return {
    ok: true,
    content: JSON.stringify({ orders: slim }),
    summary: `Listed ${slim.length} recent order${slim.length === 1 ? "" : "s"}`,
  };
}

export async function draftVendorEmailTool(
  shopId: string,
  args: Record<string, unknown>,
  session: OwnerSessionMemory,
): Promise<OpsToolResult> {
  const sku = await resolveSku(shopId, args.sku, session);
  const product = await getProductBySku(shopId, sku);
  const vendorName =
    typeof args.vendor_name === "string" && args.vendor_name.trim()
      ? args.vendor_name.trim()
      : undefined;
  // A vendor the owner named beats the SKU's linked vendor. The linked vendor is only the default.
  const supplierId =
    typeof args.supplier_id === "string" && args.supplier_id.trim()
      ? args.supplier_id.trim()
      : !vendorName && typeof product.supplier_id === "string"
        ? product.supplier_id
        : undefined;
  const vendor = await resolveVendor(shopId, supplierId, vendorName, session);

  const analytics = await getOwnerAnalytics(shopId);
  const alerts = Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : [];
  const alert = alerts.find((row) => {
    const item = asRecord(row);
    return typeof item.sku === "string" && item.sku.toUpperCase() === sku.toUpperCase();
  });
  const suggestedFromAlert =
    alert && typeof asRecord(alert).suggested_qty === "number"
      ? Number(asRecord(alert).suggested_qty)
      : 0;
  const qty =
    typeof args.qty === "number" && Number.isFinite(args.qty) && args.qty > 0
      ? Math.round(Number(args.qty))
      : suggestedFromAlert > 0
        ? Math.round(suggestedFromAlert)
        : 1;

  const shopRows = await getPool().query(`SELECT name FROM shops WHERE id = $1`, [shopId]);
  const shopName = String(shopRows.rows[0]?.name ?? "BaatKhata shop");
  const pricePaise = Math.round(Number(product.price_paise ?? 0));
  const lineCost = Math.round(qty * pricePaise);
  const draftId =
    typeof args.reorder_id === "string" && UUID_RE.test(args.reorder_id)
      ? args.reorder_id
      : `draft-${sku}`;
  const po = {
    shopName,
    vendorName: vendor.name,
    sku: String(product.sku),
    productName: String(product.name),
    qty,
    unit: String(product.unit ?? ""),
    lineCostDisplay: formatPaise(lineCost),
    reorderId: draftId,
  };
  const subject = formatVendorPoSubject(po);
  const body = formatVendorPoMessage(po);
  const wantSend = args.send === true || args.send === "true";

  const sessionPatch: Partial<OwnerSessionMemory> = {
    last_sku: String(product.sku),
    last_vendor_id: vendor.id,
    last_vendor_name: vendor.name,
  };

  if (!wantSend) {
    return {
      ok: true,
      content: JSON.stringify({
        draft: {
          to: vendor.email,
          subject,
          body,
          sku: product.sku,
          qty,
          vendor_id: vendor.id,
          vendor_name: vendor.name,
        },
        ...(vendorName && typeof product.supplier_id === "string" && product.supplier_id !== vendor.id
          ? { note: `Drafted for ${vendor.name} as the owner asked, not the vendor linked to ${product.sku}.` }
          : {}),
        mail_configured: mailEnv().outboundReady === true,
        tip: "Show the draft to the owner. Call again with send=true only after they ask to send; that still needs confirm-then-act.",
      }),
      summary: `Drafted vendor email for ${product.sku} × ${qty}`,
      session_patch: sessionPatch,
    };
  }

  const summary = `Send vendor email for ${product.sku} × ${qty} to ${vendor.name}${
    vendor.email ? ` <${vendor.email}>` : ""
  }`;
  const pending = makePending("send_vendor_email", summary, {
    sku: String(product.sku),
    qty,
    supplier_id: vendor.id,
    vendor_name: vendor.name,
    email: vendor.email,
    subject,
    body,
    reorder_id: typeof args.reorder_id === "string" ? args.reorder_id : null,
  });
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      draft: { to: vendor.email, subject, body, sku: product.sku, qty },
    }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    session_patch: sessionPatch,
  };
}

async function executeSingleStep(
  shopId: string,
  step: PendingOwnerStep,
): Promise<OpsToolResult> {
  switch (step.tool) {
    case "adjust_stock": {
      const sku = typeof step.args.sku === "string" ? step.args.sku : "";
      const onHand = typeof step.args.on_hand === "number" ? step.args.on_hand : NaN;
      if (!sku || !Number.isFinite(onHand) || onHand < 0) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Invalid adjust_stock plan" }),
          summary: "Invalid stock plan",
        };
      }
      const before = await getProductBySku(shopId, sku);
      const previous = Number(before.on_hand ?? 0);
      const product = await updateProduct(
        shopId,
        sku,
        { on_hand: onHand },
        { source: "owner_ai_ops" },
      );
      const delta = Number(product.on_hand ?? 0) - previous;
      const signed = delta > 0 ? `+${delta}` : String(delta);
      const line =
        delta === 0
          ? `Adjusted ${product.sku} (unchanged)`
          : `Adjusted ${product.sku} ${signed} → ${product.on_hand}`;
      return {
        ok: true,
        content: JSON.stringify({ updated: product, delta }),
        summary: line,
        activity_line: line,
        session_patch: { last_sku: String(product.sku) },
      };
    }
    case "undo_last_change": {
      const actionId = typeof step.args.action_id === "string" ? step.args.action_id : undefined;
      if (!actionId) {
        return { ok: false, content: JSON.stringify({ error: "Invalid undo plan" }), summary: "Invalid undo plan" };
      }
      try {
        const undone = await undoLastCatalogueChange(shopId, {
          actionId,
          only: step.args.only === "price" ? "price" : undefined,
        });
        const line = String(undone.summary ?? "Undone");
        return { ok: true, content: JSON.stringify({ undone }), summary: line, activity_line: line };
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 409)) {
          return { ok: false, content: JSON.stringify({ error: err.message }), summary: err.message };
        }
        throw err;
      }
    }
    case "add_udhaar":
    case "record_udhaar_payment":
    case "send_udhaar_reminder":
      return runUdhaarStep(shopId, step);
    case "approve_orders":
      return runApproveOrdersStep(shopId, step);
    case "create_sku":
    case "update_sku":
    case "bulk_retire_skus":
    case "bulk_update_aliases":
    case "bulk_set_substitute_groups":
    case "bulk_import_skus":
    case "link_vendor_sku":
      return runCatalogueStep(shopId, step);
    case "add_vendor_bill":
    case "record_vendor_payment":
      return runVendorPayablesStep(shopId, step);
    case "add_expense":
      return runExpenseStep(shopId, step);
    case "record_counter_purchase":
      return runCounterPurchaseStep(shopId, step);
    case "create_counter_order":
      return runCounterOrderStep(shopId, step);
    case "send_owner_summary": {
      try {
        const sent = await sendDailySummary(shopId);
        const line = `Sent today's summary to your ${sent.channel === "telegram" ? "Telegram" : "WhatsApp"}`;
        return { ok: true, content: JSON.stringify({ summary_sent: sent }), summary: line, activity_line: line };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Summary could not be sent";
        return {
          ok: false,
          content: JSON.stringify({ error: message }),
          summary: message,
          recovery: { kind: "tool_failure", tool: "send_owner_summary", message, can_retry: true },
        };
      }
    }
    case "approve_reorder":
    case "send_po": {
      const reorderId = typeof step.args.reorder_id === "string" ? step.args.reorder_id : "";
      const sku = typeof step.args.sku === "string" ? step.args.sku : "";
      const mine = reorderId
        ? (await listReorders(shopId)).find((row) => String(row.id) === reorderId)
        : undefined;
      if (!mine) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Reorder not found for this shop" }),
          summary: "Reorder not found",
        };
      }
      if (step.tool === "approve_reorder") {
        await confirmReorder(reorderId);
        const line = `Approved reorder ${sku || String(mine.sku)}`;
        return { ok: true, content: JSON.stringify({ approved: reorderId }), summary: line, activity_line: line };
      }
      const sent = await notifyVendorForReorder(reorderId, { requireSend: true });
      const line = sent.sent ? `Sent PO for ${sku || String(mine.sku)}` : `PO for ${sku || String(mine.sku)} not sent`;
      return { ok: sent.ok, content: JSON.stringify({ vendor_notify: sent }), summary: line, activity_line: line };
    }
    case "create_po": {
      const sku = typeof step.args.sku === "string" ? step.args.sku : "";
      const qty = typeof step.args.qty === "number" ? step.args.qty : NaN;
      if (!sku || !Number.isFinite(qty) || qty <= 0) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Invalid purchase order plan" }),
          summary: "Invalid purchase order plan",
        };
      }
      const po = await createPurchaseOrder(shopId, sku, qty);
      const vendor_notify = await notifyVendorForReorder(po.reorder_id, { requireSend: false });
      const line = `Purchase order created: ${po.sku} × ${po.qty} from ${po.vendor_name}. Stock unchanged until received`;
      return {
        ok: true,
        content: JSON.stringify({ purchase_order: po, vendor_notify }),
        summary: line,
        activity_line: line,
        session_patch: { last_sku: po.sku, last_vendor_id: po.supplier_id, last_vendor_name: po.vendor_name },
      };
    }
    case "restock_sku": {
      const sku = typeof step.args.sku === "string" ? step.args.sku : "";
      if (!sku) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Invalid restock plan" }),
          summary: "Invalid restock plan",
        };
      }
      const result = await restockSku(shopId, sku);
      const reorder = asRecord(result.reorder);
      const qty =
        typeof reorder.suggested_qty === "number"
          ? Number(reorder.suggested_qty)
          : typeof step.args.suggested_qty === "number"
            ? Number(step.args.suggested_qty)
            : null;
      const reorderId = typeof reorder.id === "string" ? reorder.id : null;
      const vendor_notify = reorderId
        ? await notifyVendorForReorder(reorderId, { requireSend: false })
        : { ok: true, sent: false, skipped: true, channel: "none", error: null, message: null };
      const line = qty != null && qty > 0 ? `Reorder confirmed: ${sku} × ${qty}. Stock unchanged until received` : `Reorder confirmed: ${sku}`;
      return {
        ok: true,
        content: JSON.stringify({ ...result, vendor_notify }),
        summary: line,
        activity_line: line,
        session_patch: { last_sku: sku },
      };
    }
    case "update_sku_price": {
      const sku = typeof step.args.sku === "string" ? step.args.sku : "";
      const pricePaise =
        typeof step.args.price_paise === "number" ? Number(step.args.price_paise) : NaN;
      if (!sku || !Number.isFinite(pricePaise) || pricePaise < 0) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Invalid price plan" }),
          summary: "Invalid price plan",
        };
      }
      const product = await updateProduct(
        shopId,
        sku,
        { price_paise: Math.round(pricePaise) },
        { source: "owner_ai_ops" },
      );
      const line = `Priced ${product.sku} → ${product.price_display}`;
      return {
        ok: true,
        content: JSON.stringify({ updated: product }),
        summary: line,
        activity_line: line,
        session_patch: { last_sku: String(product.sku) },
      };
    }
    case "bulk_price_change": {
      const raw = Array.isArray(step.args.updates) ? step.args.updates : [];
      if (raw.length === 0) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Invalid bulk price plan" }),
          summary: "Invalid bulk price plan",
        };
      }
      const updated: string[] = [];
      const errors: Array<{ sku: string; error: string }> = [];
      for (const row of raw) {
        const item = asRecord(row);
        const sku = typeof item.sku === "string" ? item.sku : "";
        const pricePaise =
          typeof item.price_paise === "number" ? Number(item.price_paise) : NaN;
        if (!sku || !Number.isFinite(pricePaise) || pricePaise < 0) {
          errors.push({ sku: sku || "(missing)", error: "invalid row" });
          continue;
        }
        try {
          await updateProduct(
            shopId,
            sku,
            { price_paise: Math.round(pricePaise) },
            { source: "owner_ai_ops" },
          );
          updated.push(sku);
        } catch (err) {
          errors.push({ sku, error: err instanceof Error ? err.message : "failed" });
        }
      }
      const query = typeof step.args.query === "string" ? step.args.query : "SKUs";
      const line =
        updated.length > 0
          ? `Priced ${updated.length} “${query}” SKU${updated.length === 1 ? "" : "s"}`
          : errors[0]?.error || "Bulk price failed";
      return {
        ok: updated.length > 0,
        content: JSON.stringify({ updated, errors }),
        summary: line,
        activity_line: updated.length > 0 ? line : null,
        session_patch: { last_sku: updated[0] ?? null },
      };
    }
    case "send_vendor_email": {
      const sku = typeof step.args.sku === "string" ? step.args.sku : "";
      const subject = typeof step.args.subject === "string" ? step.args.subject : "";
      const body = typeof step.args.body === "string" ? step.args.body : "";
      const email = typeof step.args.email === "string" ? step.args.email : "";
      const reorderId =
        typeof step.args.reorder_id === "string" && UUID_RE.test(step.args.reorder_id)
          ? step.args.reorder_id
          : null;
      const sessionPatch: Partial<OwnerSessionMemory> = {
        last_sku: sku || null,
        last_vendor_id:
          typeof step.args.supplier_id === "string" ? step.args.supplier_id : null,
        last_vendor_name:
          typeof step.args.vendor_name === "string" ? step.args.vendor_name : null,
      };
      const draftPayload = {
        to: email || null,
        subject,
        body,
      };
      if (reorderId) {
        const notified = await notifyVendorForReorder(reorderId, { requireSend: true });
        const line = `Sent vendor PO for ${sku || "SKU"}`;
        if (notified.sent === true) {
          return {
            ok: true,
            content: JSON.stringify({ vendor_notify: notified }),
            summary: line,
            activity_line: line,
            session_patch: sessionPatch,
          };
        }
        const message = notified.error || "Vendor email failed";
        return {
          ok: false,
          content: JSON.stringify({ vendor_notify: notified, error: message }),
          summary: message,
          session_patch: sessionPatch,
          recovery: {
            kind: "tool_failure",
            tool: "send_vendor_email",
            message,
            can_retry: true,
            draft: {
              to: email || null,
              subject: subject || `PO ${sku || ""}`.trim(),
              body:
                typeof notified.message === "string" && notified.message
                  ? notified.message
                  : body,
            },
          },
        };
      }
      if (!email || !subject || !body) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Vendor email draft is incomplete" }),
          summary: "Incomplete vendor email",
          recovery: {
            kind: "tool_failure",
            tool: "send_vendor_email",
            message: email
              ? "Incomplete vendor email"
              : "Vendor has no email on file — copy the draft or add an email on Vendors",
            // Allow Retry when the draft body exists (mail may become configured / email added).
            can_retry: Boolean(subject && body),
            draft: draftPayload,
          },
        };
      }
      try {
        const sent = await sendVendorEmail({ to: email, subject, text: body });
        const mail = mailEnv();
        await getPool().query(
          `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'vendor_email_sent', $2::jsonb)`,
          [
            shopId,
            JSON.stringify({
              sku,
              email,
              subject,
              sent: true,
              provider: mail.resend ? "resend" : mail.sendgrid ? "sendgrid" : "email",
              message_id: sent.id,
              source: "owner_ai_ops",
            }),
          ],
        );
        const line = `Sent vendor email for ${sku}`;
        return {
          ok: true,
          content: JSON.stringify({ sent: true, message_id: sent.id, to: email, subject }),
          summary: line,
          activity_line: line,
          session_patch: sessionPatch,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Vendor email failed";
        const soft = /MAIL_FROM|RESEND|SENDGRID|not configured/i.test(message);
        await getPool().query(
          `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', $2, $3::jsonb)`,
          [
            shopId,
            soft ? "vendor_email_skipped" : "vendor_email_failed",
            JSON.stringify({
              sku,
              email,
              subject,
              sent: false,
              reason: soft ? "not_configured" : "provider_error",
              detail: message,
              source: "owner_ai_ops",
            }),
          ],
        );
        return {
          ok: false,
          content: JSON.stringify({ error: message, skipped: soft }),
          summary: message,
          session_patch: sessionPatch,
          recovery: {
            kind: "tool_failure",
            tool: "send_vendor_email",
            message,
            can_retry: true,
            draft: draftPayload,
          },
        };
      }
    }
    default:
      return {
        ok: false,
        content: JSON.stringify({ error: "Unknown pending action" }),
        summary: "Unknown pending action",
      };
  }
}

export async function executeConfirmedAction(
  shopId: string,
  action: PendingOwnerAction,
): Promise<OpsToolResult> {
  const steps =
    action.steps.length > 0
      ? action.steps
      : action.tool !== "multi_step_plan"
        ? [{ tool: action.tool, summary: action.summary, args: action.args }]
        : [];
  if (steps.length === 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: "Empty plan" }),
      summary: "Empty plan",
    };
  }

  const activityLines: string[] = [];
  let session: OwnerSessionMemory = emptySessionMemory();
  const results: Array<{ tool: string; ok: boolean; summary: string }> = [];

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    const executed = await executeSingleStep(shopId, step);
    results.push({ tool: step.tool, ok: executed.ok, summary: executed.summary });
    session = mergeSessionMemory(session, executed.session_patch);
    if (executed.activity_line) activityLines.push(executed.activity_line);
    if (!executed.ok) {
      const remaining = steps.slice(index);
      const retryAction = planFromSteps(remaining);
      const recovery: OpsRecovery = {
        kind: "tool_failure",
        tool: step.tool,
        message: executed.recovery?.message || executed.summary || "Step failed",
        can_retry: executed.recovery?.can_retry !== false,
        draft: executed.recovery?.draft,
        retry_action: retryAction,
      };
      const doneLabel =
        activityLines.length > 0
          ? `${activityLines.join(" · ")}. Then failed: ${recovery.message}`
          : recovery.message;
      return {
        ok: false,
        content: JSON.stringify({
          results,
          failed_at: index,
          recovery,
        }),
        summary: doneLabel,
        activity_lines: activityLines,
        activity_line: activityLines[activityLines.length - 1] ?? null,
        session_patch: session,
        recovery,
      };
    }
  }

  const summary =
    activityLines.length > 0 ? activityLines.join(" · ") : `Completed ${steps.length} step plan`;
  return {
    ok: true,
    content: JSON.stringify({ results, step_count: steps.length }),
    summary,
    activity_line: activityLines[0] ?? summary,
    activity_lines: activityLines,
    session_patch: session,
  };
}

/**
 * True when a tool result is a "which one do you mean?" answer (ambiguous=true in its JSON).
 * Every fuzzy-matching tool sets this flag, so the run loop uses this one check: such a
 * result is a question for the owner, never an activity line and never appended to the reply.
 */
export function isAmbiguousToolContent(content: string): boolean {
  if (!content || !content.includes("ambiguous")) return false;
  try {
    const parsed: unknown = JSON.parse(content);
    return typeof parsed === "object" && parsed !== null && (parsed as { ambiguous?: unknown }).ambiguous === true;
  } catch {
    return false;
  }
}

export function activityLineForTool(name: string, ok: boolean, summary: string): string | null {
  if (!ok || !summary.trim()) return null;
  if (summary.startsWith("Awaiting confirm:")) return null;
  if (
    name === "adjust_stock" ||
    name === "restock_sku" ||
    name === "restock_matching" ||
    name === "bulk_price_change" ||
    name === "update_sku" ||
    name === "create_sku" ||
    name === "draft_vendor_email" ||
    name === "create_purchase_order" ||
    name === "link_vendor_sku" ||
    name === "bulk_import_skus" ||
    name === "bulk_retire_skus" ||
    name === "bulk_update_aliases" ||
    name === "bulk_set_substitute_groups" ||
    name === "undo_last_change" ||
    name === "send_owner_summary" ||
    name === "add_udhaar" ||
    name === "record_udhaar_payment" ||
    name === "send_udhaar_reminder" ||
    name === "add_vendor_bill" ||
    name === "record_vendor_payment" ||
    name === "add_expense" ||
    name === "record_counter_purchase" ||
    name === "create_counter_order" ||
    name === "approve_orders" ||
    name === "confirm_pending_action"
  ) {
    return summary.trim();
  }
  return null;
}

export function sessionPromptBlock(session: OwnerSessionMemory): string {
  const parts: string[] = [];
  if (session.last_sku) parts.push(`last SKU: ${session.last_sku}`);
  if (session.last_vendor_name) {
    parts.push(
      `last vendor: ${session.last_vendor_name}${
        session.last_vendor_id ? ` (${session.last_vendor_id})` : ""
      }`,
    );
  }
  if (parts.length === 0) {
    return "Session memory: none yet. After the owner names a SKU or vendor, remember it for short follow-ups like \"make it 50\".";
  }
  return `Session memory (scoped to this chat): ${parts.join("; ")}. When the owner says "make it 50" or "restock it" without a SKU, use the last SKU.`;
}
