/**
 * What the Owner AI can do, grouped for the Chat mode Tools panel.
 * Client-safe (no server imports). tests/owner-chat-mode.test.ts checks every tool in the real
 * registries is listed here or in INTERNAL_TOOL_GROUPING, so a new tool cannot be forgotten.
 */
export type OwnerToolGroupId = "reports" | "stock" | "udhaar" | "payables" | "expenses" | "pricing" | "brief";

export type OwnerToolGroup = {
  id: OwnerToolGroupId;
  label: string;
  description: string;
  example: string;
  /** Registry tool names that this card covers. */
  tools: readonly string[];
};

export const OWNER_TOOL_GROUPS: readonly OwnerToolGroup[] = [
  {
    id: "reports",
    label: "Reports",
    description: "Sales, profit and margin, top customers, busy hours, slow movers, order lists and vendor details, plus Excel, CSV and Tally downloads.",
    example: "what was my profit and margin this week?",
    tools: [
      "daily_sales", "list_recent_orders", "compare_sales_days", "weekly_sku_sales", "explain_sku_sales",
      "margin_report", "top_customers", "customer_history", "sales_by_hour", "sales_period", "slow_movers",
      "get_vendor", "list_orders", "export_data", "export_tally",
    ],
  },
  {
    id: "stock",
    label: "Stock",
    description: "Find and edit SKUs, adjust or restock with a confirm step, bulk edits, undo, vendor PO drafts, counter purchases, counter sales and summaries.",
    example: "what's low?",
    tools: [
      "list_skus", "search_products", "get_sku", "list_vendors", "create_sku", "update_sku", "bulk_retire_skus",
      "bulk_update_aliases", "bulk_set_substitute_groups", "bulk_import_skus", "link_vendor_sku", "undo_last_change",
      "adjust_stock", "restock_sku", "create_purchase_order", "list_stock_alerts", "draft_vendor_email", "restock_matching",
      "estimate_reorder_cost", "send_owner_summary", "record_counter_purchase",
      "create_counter_order",
    ],
  },
  {
    id: "udhaar",
    label: "Udhaar",
    description: "Who owes you, one customer's khata, add udhaar, record payments and send reminders (each asks you to confirm).",
    example: "who owes me money (udhaar)?",
    tools: ["udhaar_balances", "customer_udhaar", "add_udhaar", "record_udhaar_payment", "send_udhaar_reminder"],
  },
  {
    id: "payables",
    label: "Payables",
    description: "What you owe vendors, one vendor's account, record vendor bills and payments, and payables against udhaar.",
    example: "which vendors do I need to pay, and how much?",
    tools: ["vendor_dues", "vendor_account", "add_vendor_bill", "record_vendor_payment", "payables_vs_receivables"],
  },
  {
    id: "expenses",
    label: "Expenses",
    description: "Record counter expenses like tea, transport or rent (asks you to confirm) and see expenses by period, with Counter profit next to Actual profit.",
    example: "aaj chai pe 50 kharcha",
    tools: ["add_expense", "expense_report"],
  },
  {
    id: "pricing",
    label: "Pricing",
    description: "Best margin items, a suggested price for one item, clearance ideas and bulk price changes with a confirm step.",
    example: "what price should I keep for atta?",
    tools: ["best_margin_items", "suggest_price", "clearance_suggestions", "bulk_price_change"],
  },
  {
    id: "brief",
    label: "Daily brief",
    description: "Preview the morning brief on demand. Schedule and channel are set under Scheduled.",
    example: "show me my daily brief",
    tools: ["get_daily_brief"],
  },
];

/** Tool names that exist in the registry but are deliberately not shown as their own card. */
export const INTERNAL_TOOL_GROUPING: Readonly<Record<string, string>> = {};

export function toolGroupFor(toolName: string): OwnerToolGroup | null {
  return OWNER_TOOL_GROUPS.find((group) => group.tools.includes(toolName)) ?? null;
}
