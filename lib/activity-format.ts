const CATALOGUE_ACTIONS = new Set(["sku_created", "sku_updated", "stock_adjusted"]);
const TRUST_EMAIL_ACTIONS = new Set([
  "receipt_email_sent",
  "receipt_email_skipped",
  "receipt_email_failed",
  "password_reset_email_sent",
  "password_reset_email_skipped",
  "password_reset_email_failed",
]);

export function isCatalogueActivity(action: string): boolean {
  return CATALOGUE_ACTIONS.has(action);
}

export function isTrustEmailActivity(action: string): boolean {
  return TRUST_EMAIL_ACTIONS.has(action);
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
    if (typeof record.reason === "string") parts.push(record.reason);
    if (typeof record.order_id === "string") parts.push(`order ${record.order_id.slice(0, 8)}…`);
    if (typeof record.pay_method === "string") parts.push(record.pay_method);
    if (typeof record.email === "string") parts.push(record.email);
    if (record.sent === true) parts.push("delivered");
    if (typeof record.provider === "string") parts.push(record.provider);
    const patchSummary = formatPatchSummary(record.patch);
    if (patchSummary) parts.push(patchSummary);
    if (parts.length > 0) return parts.join(" · ");
    return trimmed;
  } catch {
    return trimmed;
  }
}
