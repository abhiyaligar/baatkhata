/** Connector cards for the owner desk. Status comes from /api/owner/connectors/status; copy and actions live here. */

export type ConnectorState = "connected" | "ready" | "limited" | "needs_setup" | "coming_soon";
export type ConnectorStatus = { id: string; name: string; state: ConnectorState; label: string; note: string };

/** What the card opens: an inline working area, a jump to Health, or nothing (Coming soon). */
export type ConnectorAction = "excel" | "tally" | "khatabook" | "sheets" | "health" | "none";

export type ConnectorCardDef = {
  id: string;
  name: string;
  purpose: string;
  /** Status ids merged into this card. The first one with a state decides the chip. */
  statusIds: readonly string[];
  action: ConnectorAction;
  actionLabel: string;
};

export const CONNECTOR_CARDS: readonly ConnectorCardDef[] = [
  { id: "excel", name: "Excel / CSV", purpose: "Export stock, sales, udhaar, vendors and orders. Import products from a file.", statusIds: ["excel"], action: "excel", actionLabel: "Open" },
  { id: "tally", name: "Tally", purpose: "Download sales and purchase vouchers as Tally XML or a day-book CSV.", statusIds: ["tally"], action: "tally", actionLabel: "Open" },
  { id: "khatabook", name: "Khatabook / OkCredit", purpose: "Bring an existing udhaar ledger into Baatkhata from a file.", statusIds: ["khatabook"], action: "khatabook", actionLabel: "Open" },
  { id: "telegram", name: "Telegram", purpose: "Owner and customer messages on Telegram.", statusIds: ["telegram"], action: "health", actionLabel: "View in Health" },
  { id: "whatsapp", name: "WhatsApp Business", purpose: "Owner and customer messages on WhatsApp.", statusIds: ["whatsapp"], action: "health", actionLabel: "View in Health" },
  { id: "email", name: "Email", purpose: "Vendor orders and reports by email.", statusIds: ["email"], action: "health", actionLabel: "View in Health" },
  { id: "google_sheets", name: "Google Sheets", purpose: "Push any export to a tab in your Google Sheet.", statusIds: ["google_sheets"], action: "sheets", actionLabel: "Open" },
  { id: "razorpay", name: "Razorpay", purpose: "Online payment links and settlements.", statusIds: ["razorpay"], action: "none", actionLabel: "Coming soon" },
  { id: "upi_apps", name: "UPI business apps", purpose: "PhonePe, Paytm and Google Pay for Business payments.", statusIds: ["phonepe", "paytm", "gpay"], action: "none", actionLabel: "Coming soon" },
  { id: "ondc_gbp", name: "ONDC / Google Business Profile", purpose: "Sell on ONDC and keep your Google listing current.", statusIds: ["ondc", "google_business"], action: "none", actionLabel: "Coming soon" },
];

export type ResolvedCard = ConnectorCardDef & { state: ConnectorState | "unknown"; label: string; note: string };

/** Join card definitions with the status payload. A missing payload gives "Status unavailable" chips, never a fake Connected. */
export function resolveCards(statuses: readonly ConnectorStatus[] | null): ResolvedCard[] {
  return CONNECTOR_CARDS.map((def) => {
    const found = def.statusIds.map((id) => statuses?.find((s) => s.id === id)).find((s) => s !== undefined);
    if (def.action === "none") return { ...def, state: "coming_soon", label: "Coming soon", note: found?.note ?? "Not available yet." };
    if (!found) return { ...def, state: "unknown", label: "Status unavailable", note: "" };
    return { ...def, state: found.state, label: found.label, note: found.note };
  });
}

export type Period = "today" | "7d" | "30d" | "last_month" | "custom";
export const PERIOD_OPTIONS: readonly { value: Period; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "last_month", label: "Last month" },
  { value: "custom", label: "Custom dates" },
];

export const EXPORT_KIND_OPTIONS: readonly { value: string; label: string; dated: boolean }[] = [
  { value: "stock", label: "Stock", dated: false },
  { value: "sales", label: "Sales by item", dated: true },
  { value: "orders", label: "Orders", dated: true },
  { value: "udhaar", label: "Udhaar balances", dated: false },
  { value: "udhaar-ledger", label: "Udhaar ledger", dated: true },
  { value: "vendors", label: "Vendor dues", dated: false },
  { value: "vendor-ledger", label: "Vendor ledger", dated: true },
  { value: "expenses", label: "Expenses", dated: true },
];

/** Query string for an export or Tally request. Custom dates are sent only for the custom period. */
export function exportQuery(input: { shopId: string; period?: string; from?: string; to?: string; extra?: Record<string, string> }): string {
  const q = new URLSearchParams({ shop_id: input.shopId });
  if (input.period) q.set("period", input.period);
  if (input.period === "custom") {
    if (input.from) q.set("from", input.from);
    if (input.to) q.set("to", input.to);
  }
  for (const [key, value] of Object.entries(input.extra ?? {})) if (value.trim()) q.set(key, value.trim());
  return q.toString();
}
