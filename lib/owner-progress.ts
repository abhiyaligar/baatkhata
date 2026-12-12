/**
 * Owner AI progress labels. The owner assistant streams these as SSE `status` events {text, model, stage}.
 * Text is "SIE · <Model> <phrase>". Only a plain tool phrase is shown: never tool arguments, results or customer data.
 */
import { chatFallbacks, models } from "./config/models";
import { sieLabel, thinkingLabel, usingToolsLabel } from "./model-display";

export type OwnerStage = "thinking" | "tools" | "fallback";
export type OwnerStatusEvent = { text: string; model: string; stage: OwnerStage };

/** Phrase for a tool with no entry in the table (same words as usingToolsLabel). */
export const GENERIC_TOOL_PHRASE = "is using tools…";

const SALES = "is checking sales…";
const PRODUCTS = "is looking up products…";
const UDHAAR = "is checking udhaar…";
const VENDOR_DUES = "is reading vendor dues…";
const EXPENSES = "is checking expenses…";
const EXPORT = "is preparing an export…";
const CHANGE = "is preparing a change…";

/** One mapping table from owner tool name to the plain phrase shown while it runs. Unlisted tools use the generic phrase. */
export const OWNER_TOOL_PHRASES: Record<string, string> = {
  daily_sales: SALES,
  sales_period: SALES,
  sales_by_hour: SALES,
  compare_sales_days: SALES,
  weekly_sku_sales: SALES,
  explain_sku_sales: SALES,
  margin_report: SALES,
  top_customers: SALES,
  customer_history: SALES,
  slow_movers: SALES,
  list_recent_orders: SALES,
  list_orders: SALES,
  get_daily_brief: SALES,
  list_skus: PRODUCTS,
  search_products: PRODUCTS,
  get_sku: PRODUCTS,
  list_stock_alerts: PRODUCTS,
  best_margin_items: PRODUCTS,
  suggest_price: PRODUCTS,
  clearance_suggestions: PRODUCTS,
  list_vendors: PRODUCTS,
  get_vendor: PRODUCTS,
  udhaar_balances: UDHAAR,
  customer_udhaar: UDHAAR,
  add_udhaar: UDHAAR,
  record_udhaar_payment: UDHAAR,
  send_udhaar_reminder: UDHAAR,
  vendor_dues: VENDOR_DUES,
  vendor_account: VENDOR_DUES,
  add_vendor_bill: VENDOR_DUES,
  record_vendor_payment: VENDOR_DUES,
  payables_vs_receivables: VENDOR_DUES,
  add_expense: EXPENSES,
  record_counter_purchase: CHANGE,
  create_counter_order: CHANGE,
  expense_report: EXPENSES,
  export_data: EXPORT,
  export_tally: EXPORT,
  create_sku: CHANGE,
  update_sku: CHANGE,
  bulk_retire_skus: CHANGE,
  bulk_update_aliases: CHANGE,
  bulk_set_substitute_groups: CHANGE,
  bulk_import_skus: CHANGE,
  link_vendor_sku: CHANGE,
  undo_last_change: CHANGE,
  adjust_stock: CHANGE,
  restock_sku: CHANGE,
  create_purchase_order: CHANGE,
  restock_matching: CHANGE,
  bulk_price_change: CHANGE,
  approve_orders: CHANGE,
  confirm_pending_action: CHANGE,
  draft_vendor_email: "is drafting a vendor email…",
  estimate_reorder_cost: "is estimating the reorder cost…",
};

export function ownerToolPhrase(toolName: string): string {
  return Object.prototype.hasOwnProperty.call(OWNER_TOOL_PHRASES, toolName)
    ? OWNER_TOOL_PHRASES[toolName]!
    : GENERIC_TOOL_PHRASE;
}

export function ownerThinkingStatus(modelId: string = models.chat): OwnerStatusEvent {
  return { text: thinkingLabel(modelId), model: modelId, stage: "thinking" };
}

export function ownerToolStatus(toolName: string, modelId: string = models.chat): OwnerStatusEvent {
  const known = Object.prototype.hasOwnProperty.call(OWNER_TOOL_PHRASES, toolName);
  const text = known ? sieLabel(modelId, OWNER_TOOL_PHRASES[toolName]!) : usingToolsLabel(modelId);
  return { text, model: modelId, stage: "tools" };
}

/** Sent when the fallback model takes over, e.g. "SIE · Alibaba Qwen is thinking…". */
export function ownerFallbackStatus(modelId: string = chatFallbacks[0] ?? models.chat): OwnerStatusEvent {
  return { text: thinkingLabel(modelId), model: modelId, stage: "fallback" };
}
