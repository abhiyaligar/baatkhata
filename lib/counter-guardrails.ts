/**
 * Hard guardrails: Counter / customer paths must never invoke Owner AI tools
 * or owner-scoped ops data. UI hide is not enough — enforce on the server.
 *
 * Tool names are listed here (not imported from owner-assistant) so Counter
 * routes stay free of Owner SIE / Postgres import chains.
 */

/** Owner-assistant tool names (SKU + sales + pending confirm / vendor send). */
export const OWNER_ONLY_TOOL_NAMES: readonly string[] = Object.freeze([
  "list_skus",
  "search_products",
  "get_sku",
  "list_vendors",
  "create_sku",
  "update_sku",
  "bulk_retire_skus",
  "bulk_update_aliases",
  "bulk_set_substitute_groups",
  "bulk_import_skus",
  "link_vendor_sku",
  "undo_last_change",
  "adjust_stock",
  "restock_sku",
  "create_purchase_order",
  "list_stock_alerts",
  "daily_sales",
  "list_recent_orders",
  "draft_vendor_email",
  "restock_matching",
  "bulk_price_change",
  "compare_sales_days",
  "explain_sku_sales",
  "weekly_sku_sales",
  "margin_report",
  "top_customers",
  "customer_history",
  "sales_by_hour",
  "sales_period",
  "slow_movers",
  "get_vendor",
  "list_orders",
  "send_owner_summary",
  "estimate_reorder_cost",
  "udhaar_balances",
  "customer_udhaar",
  "add_udhaar",
  "record_udhaar_payment",
  "send_udhaar_reminder",
  "vendor_dues",
  "vendor_account",
  "add_vendor_bill",
  "record_vendor_payment",
  "add_expense",
  "record_counter_purchase",
  "create_counter_order",
  "expense_report",
  "payables_vs_receivables",
  "best_margin_items",
  "suggest_price",
  "clearance_suggestions",
  "get_daily_brief",
  "export_data",
  "export_tally",
  "approve_orders",
  "confirm_pending_action",
  "send_vendor_email",
]);

/** Owner-scoped surfaces Counter must not see or call. */
export const OWNER_ONLY_CAPABILITIES = Object.freeze([
  "owner_tools",
  "stock_ops",
  "vendor_drafts",
  "activity",
  "analytics",
  "pins_plans",
  "bulk_price",
  "recovery",
  "channel_secrets",
  "owner_session_memory",
  "command_palette",
] as const);

const OWNER_TOOL_SET = new Set(OWNER_ONLY_TOOL_NAMES.map((name) => name.toLowerCase()));

/** Form / JSON keys that only belong on Owner assistant requests. */
export const OWNER_SCOPED_REQUEST_KEYS = Object.freeze([
  "confirm_action",
  "cancel_pending",
  "session",
  "history",
  "image_data_url",
  "tools",
  "tool",
  "tool_name",
  "tool_call",
  "pending_action",
  "recovery",
  "pins",
  "plan",
  "bulk_price",
  "analytics",
  "activity",
  "vendor_draft",
  "channel_secret",
  "owner_memory",
] as const);

export function isOwnerOnlyTool(name: string | null | undefined): boolean {
  if (!name || typeof name !== "string") return false;
  return OWNER_TOOL_SET.has(name.trim().toLowerCase());
}

/**
 * Counter inbound must reject crafted payloads that try to smuggle Owner AI
 * tool / plan / session fields alongside a normal order message.
 */
export function findOwnerScopedCounterFields(
  source: FormData | Record<string, unknown> | URLSearchParams,
): string[] {
  const hits: string[] = [];
  for (const key of OWNER_SCOPED_REQUEST_KEYS) {
    if (source instanceof FormData) {
      const value = source.get(key);
      if (value != null && String(value).length > 0) hits.push(key);
      continue;
    }
    if (source instanceof URLSearchParams) {
      const value = source.get(key);
      if (value != null && value.trim()) hits.push(key);
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(source, key) && source[key] != null) {
      hits.push(key);
    }
  }

  for (const key of ["tool", "tool_name", "name"] as const) {
    let raw: unknown = null;
    if (source instanceof FormData) raw = source.get(key);
    else if (source instanceof URLSearchParams) raw = source.get(key);
    else raw = source[key];
    if (typeof raw === "string" && isOwnerOnlyTool(raw)) {
      if (!hits.includes(key)) hits.push(key);
    }
  }

  return hits;
}

export function counterOwnerToolRefusalMessage(fields?: string[]): string {
  const detail = fields && fields.length > 0 ? ` (${fields.join(", ")})` : "";
  return `Owner AI tools and ops data are not available on Counter${detail}.`;
}
