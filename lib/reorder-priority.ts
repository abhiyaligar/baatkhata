/**
 * Reorder priorities for the owner assistant. Pure: joins stock alerts with open
 * reorder drafts and purchase orders so a SKU that already has a draft or PO is not
 * listed as "needs reorder" again. The one-tap actions are plans the owner confirms.
 */

export type PriorityAlert = {
  sku: string;
  name: string;
  on_hand: number;
  suggested_qty: number;
  reason: string;
  days_cover_display?: string;
  confidence_percent?: number;
  confidence_reason?: string;
};

export type PriorityDraft = {
  id: string;
  sku: string;
  status: string;
  suggested_qty: number;
  supplier_name?: string | null;
};

export type PriorityState = "needs_draft" | "draft_pending" | "po_open";

export type PriorityActionKind = "restock_sku" | "approve_reorder" | "send_po" | "adjust_stock";

export type PriorityAction = {
  kind: PriorityActionKind;
  label: string;
  /** Step to confirm in one tap. Absent when the owner has to type a value (adjust stock). */
  step?: { tool: "restock_sku" | "approve_reorder" | "send_po"; summary: string; args: Record<string, unknown> };
  /** Text to prefill in the chat box when a value is needed. */
  prompt?: string;
};

export type PriorityRow = {
  sku: string;
  name: string;
  on_hand: number;
  reason: string;
  suggested_qty: number;
  state: PriorityState;
  state_label: string;
  confidence_percent: number | null;
  confidence_reason: string | null;
  open_reorder_id: string | null;
  actions: PriorityAction[];
};

const OPEN = new Set(["pending_owner", "auto_created", "confirmed"]);

function stateLabel(state: PriorityState, draft: PriorityDraft | null): string {
  if (state === "draft_pending") return `Draft waiting for your approval (${draft?.suggested_qty ?? 0})`;
  if (state === "po_open") {
    const to = draft?.supplier_name ? ` to ${draft.supplier_name}` : "";
    return `Purchase order open${to} (${draft?.suggested_qty ?? 0}), waiting for delivery`;
  }
  return "No draft yet";
}

/** Most urgent first: needs a draft, then draft waiting, then PO already open. */
const STATE_RANK: Record<PriorityState, number> = { needs_draft: 0, draft_pending: 1, po_open: 2 };

export function buildReorderPriorities(alerts: PriorityAlert[], drafts: PriorityDraft[]): PriorityRow[] {
  const bySku = new Map<string, PriorityDraft>();
  for (const draft of drafts) {
    if (!OPEN.has(draft.status)) continue;
    const key = draft.sku.toLowerCase();
    const prev = bySku.get(key);
    // pending_owner needs the owner now, so it wins over an already confirmed PO.
    if (!prev || (draft.status === "pending_owner" && prev.status !== "pending_owner")) bySku.set(key, draft);
  }
  const rows = alerts.map((alert): PriorityRow => {
    const draft = bySku.get(alert.sku.toLowerCase()) ?? null;
    const state: PriorityState = !draft ? "needs_draft" : draft.status === "pending_owner" ? "draft_pending" : "po_open";
    const actions: PriorityAction[] = [];
    if (state === "needs_draft") {
      actions.push({
        kind: "restock_sku",
        label: `Restock ${alert.suggested_qty}`,
        step: {
          tool: "restock_sku",
          summary: `Restock ${alert.sku} (+${alert.suggested_qty}) and send the PO`,
          args: { sku: alert.sku, suggested_qty: alert.suggested_qty },
        },
      });
    } else if (state === "draft_pending" && draft) {
      actions.push({
        kind: "approve_reorder",
        label: "Approve draft",
        step: {
          tool: "approve_reorder",
          summary: `Approve the reorder draft for ${alert.sku} (${draft.suggested_qty})`,
          args: { reorder_id: draft.id, sku: alert.sku },
        },
      });
    } else if (draft) {
      actions.push({
        kind: "send_po",
        label: "Send PO",
        step: {
          tool: "send_po",
          summary: `Send the purchase order for ${alert.sku} (${draft.suggested_qty}) to the vendor`,
          args: { reorder_id: draft.id, sku: alert.sku },
        },
      });
    }
    actions.push({ kind: "adjust_stock", label: "Adjust stock", prompt: `Set ${alert.sku} on hand to ` });
    return {
      sku: alert.sku,
      name: alert.name,
      on_hand: alert.on_hand,
      reason: alert.reason,
      suggested_qty: alert.suggested_qty,
      state,
      state_label: stateLabel(state, draft),
      confidence_percent: alert.confidence_percent ?? null,
      confidence_reason: alert.confidence_reason ?? null,
      open_reorder_id: draft?.id ?? null,
      actions,
    };
  });
  return rows.sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state]);
}

/** Short plain summary the assistant can read out, never re-listing handled SKUs as to-do. */
export function summarisePriorities(rows: PriorityRow[]): string {
  if (rows.length === 0) return "Nothing is low right now.";
  const todo = rows.filter((row) => row.state === "needs_draft").length;
  const pending = rows.filter((row) => row.state === "draft_pending").length;
  const open = rows.filter((row) => row.state === "po_open").length;
  const parts = [];
  if (todo) parts.push(`${todo} need a new reorder`);
  if (pending) parts.push(`${pending} have a draft waiting for approval`);
  if (open) parts.push(`${open} already have a purchase order open`);
  return `${rows.length} low: ${parts.join(", ")}.`;
}
