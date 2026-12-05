import { normalizeMatchPhrase } from "./agent/alias-match";

/** A shopper phrase the owner maps to a SKU becomes an alias only if it is safe to match on. */
export function cleanAliasPhrase(raw: unknown, existing: readonly string[] = []): string | null {
  if (typeof raw !== "string") return null;
  const phrase = raw.replace(/\s+/g, " ").trim().toLowerCase();
  if (phrase.length < 2 || phrase.length > 60) return null;
  if (/^[\d\s.,]+$/.test(phrase)) return null;
  const key = normalizeMatchPhrase(phrase);
  if (!key) return null;
  if (existing.some((alias) => alias.trim().toLowerCase() === phrase || normalizeMatchPhrase(alias) === key)) return null;
  return phrase;
}

export type UnmatchedRow = {
  phrase: string;
  at: string | Date;
  decision: string;
  /** Occurrences this row stands for (pre-aggregated rows); defaults to 1. */
  count?: number;
};

export type UnmatchedPhrase = {
  phrase: string;
  count: number;
  last_seen: string;
  /** "no_match" means nothing came close; "ask" means the shop had to ask the customer. */
  kind: "no_match" | "ask";
};

/** Group repeated phrases (case, digits and plurals folded) so the owner sees what to teach first. */
export function groupUnmatchedPhrases(
  rows: readonly UnmatchedRow[],
  knownAliases: readonly string[] = [],
  limit = 30,
): UnmatchedPhrase[] {
  const known = new Set(knownAliases.map((alias) => normalizeMatchPhrase(alias)));
  const groups = new Map<string, UnmatchedPhrase & { ms: number }>();
  for (const row of rows) {
    const weight = row.count && row.count > 0 ? row.count : 1;
    const display = row.phrase.replace(/\s+/g, " ").trim();
    if (!display) continue;
    const key = normalizeMatchPhrase(display);
    if (!key || known.has(key)) continue;
    const ms = row.at instanceof Date ? row.at.getTime() : Date.parse(String(row.at));
    const time = Number.isFinite(ms) ? ms : 0;
    const kind = row.decision === "no_match" ? "no_match" : "ask";
    const found = groups.get(key);
    if (!found) {
      groups.set(key, { phrase: key, count: weight, last_seen: new Date(time).toISOString(), kind, ms: time });
      continue;
    }
    found.count += weight;
    if (kind === "no_match") found.kind = "no_match";
    if (time > found.ms) {
      found.ms = time;
      found.last_seen = new Date(time).toISOString();
    }
  }
  return [...groups.values()]
    .sort((a, b) => b.count - a.count || b.ms - a.ms || a.phrase.localeCompare(b.phrase))
    .slice(0, limit)
    .map(({ ms: _ms, ...rest }) => rest);
}
