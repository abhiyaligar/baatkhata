/** Owner Overview cards: the registry of known card ids and layout validation. Pure, shared by server and UI. */

export const OVERVIEW_CARD_IDS = [
  "sales_today",
  "stock_alerts",
  "orders_pending",
  "udhaar",
  "vendor_dues",
  "vendors",
  "top_skus",
  "daily_brief",
  "expenses",
] as const;

export type OverviewCardId = (typeof OVERVIEW_CARD_IDS)[number];

export const DEFAULT_LAYOUT: readonly OverviewCardId[] = [
  "sales_today",
  "stock_alerts",
  "orders_pending",
  "udhaar",
  "vendor_dues",
  "top_skus",
];

export const OVERVIEW_CARD_META: Record<OverviewCardId, { title: string; hint: string; tab: string }> = {
  sales_today: { title: "Sales today", hint: "Today's value, units and orders", tab: "analytics" },
  stock_alerts: { title: "Stock alerts", hint: "Items that are out or running low", tab: "stock" },
  orders_pending: { title: "Orders pending", hint: "Orders waiting on you", tab: "orders" },
  udhaar: { title: "Udhaar", hint: "Customers who owe you", tab: "udhaar" },
  vendor_dues: { title: "Vendor dues", hint: "What you owe vendors", tab: "payables" },
  vendors: { title: "Vendors", hint: "Your vendors", tab: "vendors" },
  top_skus: { title: "Top SKUs", hint: "Best sellers this week", tab: "analytics" },
  daily_brief: { title: "Daily brief", hint: "Morning summary settings", tab: "channels" },
  expenses: { title: "Expenses", hint: "This month, with Counter profit and Actual profit", tab: "expenses" },
};

export function isOverviewCardId(value: unknown): value is OverviewCardId {
  return typeof value === "string" && (OVERVIEW_CARD_IDS as readonly string[]).includes(value);
}

/** Keeps known card ids once each, in order. Returns null when the input is not an array. */
export function sanitizeLayout(input: unknown): OverviewCardId[] | null {
  if (!Array.isArray(input)) return null;
  const seen = new Set<string>();
  const out: OverviewCardId[] = [];
  for (const item of input) {
    if (isOverviewCardId(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/** The layout to show: the saved one (an explicitly empty list stays empty), or the default when nothing valid is saved. */
export function resolveLayout(saved: unknown): OverviewCardId[] {
  return sanitizeLayout(saved) ?? [...DEFAULT_LAYOUT];
}

export function moveCard(layout: readonly OverviewCardId[], id: OverviewCardId, delta: -1 | 1): OverviewCardId[] {
  const from = layout.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= layout.length) return [...layout];
  const next = [...layout];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

export function toggleCard(layout: readonly OverviewCardId[], id: OverviewCardId): OverviewCardId[] {
  return layout.includes(id) ? layout.filter((item) => item !== id) : [...layout, id];
}
