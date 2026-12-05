export type OpenDraftRow = {
  id?: unknown;
  status?: unknown;
  suggested_qty?: unknown;
  created_at?: unknown;
};

export type OpenDraft = { id: string; status: string };

/**
 * One open reorder draft per SKU. When more than one open row exists (legacy data),
 * keep the newest, breaking ties on the larger suggested qty. Callers update this
 * row instead of inserting a second draft.
 */
export function pickOpenDraft(rows: OpenDraftRow[]): OpenDraft | null {
  if (rows.length === 0) return null;
  const time = (row: OpenDraftRow) => {
    const value = row.created_at instanceof Date ? row.created_at.getTime() : Date.parse(String(row.created_at ?? ""));
    return Number.isFinite(value) ? value : 0;
  };
  const best = [...rows].sort(
    (a, b) => time(b) - time(a) || Number(b.suggested_qty ?? 0) - Number(a.suggested_qty ?? 0),
  )[0];
  return { id: String(best.id), status: String(best.status) };
}
