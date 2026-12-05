/** Grouping, status chips and bulk-approve selection for shelf reorder drafts. */

export type DraftLike = { id: string | null; sku: string; status: string };

export type DraftTone = "pending" | "confirmed" | "delivered" | "rejected" | "other";

export function draftTone(status: string): DraftTone {
  if (status === "pending_owner") return "pending";
  if (status === "confirmed" || status === "auto_created") return "confirmed";
  if (status === "received" || status === "delivered") return "delivered";
  if (status === "rejected") return "rejected";
  return "other";
}

export function draftStatusLabel(status: string): string {
  const tone = draftTone(status);
  if (tone === "pending") return "Pending";
  if (tone === "confirmed") return "Confirmed";
  if (tone === "delivered") return "Delivered";
  if (tone === "rejected") return "Rejected";
  return status || "—";
}

export type DraftGroup<T extends DraftLike> = { sku: string; drafts: T[]; pendingCount: number };

const TONE_RANK: Record<DraftTone, number> = { pending: 0, confirmed: 1, other: 2, delivered: 3, rejected: 4 };

/** One group per SKU. Groups with pending drafts come first, then by SKU. */
export function groupDraftsBySku<T extends DraftLike>(drafts: readonly T[]): DraftGroup<T>[] {
  const bySku = new Map<string, T[]>();
  for (const draft of drafts) {
    const key = draft.sku || "—";
    const list = bySku.get(key);
    if (list) list.push(draft);
    else bySku.set(key, [draft]);
  }
  const groups = [...bySku.entries()].map(([sku, list]) => ({
    sku,
    drafts: [...list].sort((a, b) => TONE_RANK[draftTone(a.status)] - TONE_RANK[draftTone(b.status)]),
    pendingCount: list.filter((draft) => draftTone(draft.status) === "pending").length,
  }));
  return groups.sort((a, b) => {
    if ((b.pendingCount > 0 ? 1 : 0) !== (a.pendingCount > 0 ? 1 : 0)) return b.pendingCount > 0 ? 1 : -1;
    return a.sku.localeCompare(b.sku);
  });
}

/** Ids that bulk approve may confirm: pending drafts with an id, de-duplicated. */
export function approvableDraftIds(drafts: readonly DraftLike[], selected?: ReadonlySet<string>): string[] {
  const ids: string[] = [];
  for (const draft of drafts) {
    if (!draft.id || draftTone(draft.status) !== "pending") continue;
    if (selected && !selected.has(draft.id)) continue;
    if (!ids.includes(draft.id)) ids.push(draft.id);
  }
  return ids;
}
