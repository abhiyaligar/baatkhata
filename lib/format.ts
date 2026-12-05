/** Shared display formatters for owner and counter surfaces. */

/** 0.7142857 -> "71%". Values outside 0..1 are clamped; non-finite values give an em dash placeholder. */
export function formatPercent(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "—";
  const clamped = Math.min(1, Math.max(0, n));
  return `${Math.round(clamped * 100)}%`;
}

/** pluralize(1, "unit") -> "1 unit", pluralize(2, "unit") -> "2 units". */
export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Next default chat title that does not collide with an existing one ("Chat 1", "Chat 2", ...). */
export function nextChatTitle(existingTitles: readonly string[]): string {
  const taken = new Set(existingTitles.map((title) => title.trim().toLowerCase()));
  let n = existingTitles.length + 1;
  while (taken.has(`chat ${n}`)) n += 1;
  return `Chat ${n}`;
}
