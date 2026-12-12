const CATALOGUE_ACTIONS = new Set(["sku_created", "sku_updated", "stock_adjusted", "sku_linked", "sku_bulk_import"]);
const TRUST_EMAIL_ACTIONS = new Set([
  "receipt_email_sent",
  "receipt_email_skipped",
  "receipt_email_failed",
  "password_reset_email_sent",
  "password_reset_email_skipped",
  "password_reset_email_failed",
  "vendor_email_sent",
  "vendor_email_skipped",
  "vendor_email_failed",
  "welcome_email_sent",
  "welcome_email_skipped",
  "welcome_email_failed",
]);

const ACTION_LABELS: Record<string, string> = {
  sku_created: "Catalogue · created",
  sku_updated: "Catalogue · updated",
  stock_adjusted: "Stock · adjusted",
  sku_linked: "Catalogue · vendor link",
  sku_bulk_import: "Catalogue · bulk import",
  receipt_email_sent: "Mail · receipt sent",
  receipt_email_skipped: "Mail · receipt skipped",
  receipt_email_failed: "Mail · receipt failed",
  password_reset_email_sent: "Mail · reset notice sent",
  password_reset_email_skipped: "Mail · reset notice skipped",
  password_reset_email_failed: "Mail · reset notice failed",
  vendor_email_sent: "Mail · vendor PO sent",
  vendor_email_skipped: "Mail · vendor PO skipped",
  vendor_email_failed: "Mail · vendor PO failed",
  welcome_email_sent: "Mail · welcome sent",
  welcome_email_skipped: "Mail · welcome skipped",
  welcome_email_failed: "Mail · welcome failed",
  owner_counter_sale: "Order · counter sale",
  reorder_vendor_notified: "Stock · vendor notified",
  reorder_confirmed: "Stock · restock confirmed",
  reorder_rejected: "Stock · restock rejected",
};

export function isCatalogueActivity(action: string): boolean {
  return CATALOGUE_ACTIONS.has(action);
}

export function isTrustEmailActivity(action: string): boolean {
  return TRUST_EMAIL_ACTIONS.has(action);
}

export function isOpsAuditActivity(action: string): boolean {
  return isCatalogueActivity(action) || isTrustEmailActivity(action) || action === "reorder_vendor_notified";
}

/** Short human label for the Activity table Action column. */
export function formatActivityAction(action: string): string {
  return ACTION_LABELS[action] ?? action.replace(/_/g, " ");
}

function formatPatchSummary(patch: unknown): string | null {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return null;
  const entries = Object.entries(patch as Record<string, unknown>)
    .filter(([key]) => key !== "on_hand_delta")
    .slice(0, 6)
    .map(([key, value]) => {
      if (typeof value === "number" || typeof value === "boolean") return `${key}=${value}`;
      if (typeof value === "string") return `${key}=${value.slice(0, 40)}`;
      if (Array.isArray(value)) return `${key}=[${value.length}]`;
      return key;
    });
  return entries.length > 0 ? `changed ${entries.join(", ")}` : null;
}

function reasonLabel(reason: unknown): string | null {
  if (typeof reason !== "string" || !reason) return null;
  const map: Record<string, string> = {
    not_configured: "mail unset",
    no_recipient: "no email",
    provider_error: "provider error",
    no_channel: "no channel",
    owner_adjust: "owner adjust",
    order_hold: "order hold",
    delivery: "delivery",
    seed: "seed",
  };
  return map[reason] ?? reason.replace(/_/g, " ");
}

export function formatActivityDetail(detail: string): string {
  const trimmed = detail.trim();
  if (!trimmed) return "—";
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return trimmed;
    const record = parsed as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof record.sku === "string") parts.push(`sku ${record.sku}`);
    if (typeof record.next_sku === "string" && record.next_sku !== record.sku) {
      parts.push(`→ ${record.next_sku}`);
    }
    if (typeof record.name === "string") parts.push(record.name);
    if (typeof record.delta === "number") {
      parts.push(`Δ ${record.delta > 0 ? "+" : ""}${record.delta}`);
    }
    if (typeof record.on_hand === "number") parts.push(`on hand ${record.on_hand}`);
    if (typeof record.source === "string") parts.push(record.source.replace(/_/g, " "));
    const reason = reasonLabel(record.reason);
    if (reason) parts.push(reason);
    if (typeof record.channel === "string" && record.channel !== "none") {
      parts.push(`via ${record.channel}`);
    }
    if (typeof record.order_id === "string") parts.push(`order ${record.order_id.slice(0, 8)}…`);
    if (typeof record.reorder_id === "string") parts.push(`PO ${record.reorder_id.slice(0, 8)}…`);
    if (typeof record.pay_method === "string") parts.push(record.pay_method);
    if (typeof record.email === "string") parts.push(record.email);
    if (typeof record.subject === "string") parts.push(`“${record.subject.slice(0, 48)}”`);
    if (record.sent === true) parts.push("delivered");
    if (typeof record.provider === "string") parts.push(record.provider);
    if (typeof record.detail === "string" && record.detail && record.detail !== reason) {
      parts.push(record.detail.slice(0, 80));
    }
    const patchSummary = formatPatchSummary(record.patch);
    if (patchSummary) parts.push(patchSummary);
    if (parts.length > 0) return parts.join(" · ");
    return trimmed;
  } catch {
    return trimmed;
  }
}
