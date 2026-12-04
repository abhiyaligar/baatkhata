export type CommandItemBase = {
  id: string;
  label: string;
  hint?: string;
  group: string;
  keywords?: string[];
  disabled?: boolean;
};

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Lightweight fuzzy score: subsequence match with bonus for contiguous / word-start hits. */
export function fuzzyScore(query: string, haystack: string): number {
  const q = normalize(query);
  const h = normalize(haystack);
  if (!q) return 1;
  if (!h) return 0;
  if (h === q) return 1000;
  if (h.startsWith(q)) return 900 - Math.min(h.length - q.length, 80);
  if (h.includes(q)) return 700 - Math.min(h.indexOf(q), 60);

  let qi = 0;
  let score = 0;
  let streak = 0;
  let last = -2;
  for (let hi = 0; hi < h.length && qi < q.length; hi += 1) {
    if (h[hi] !== q[qi]) {
      streak = 0;
      continue;
    }
    streak += 1;
    score += 12 + streak * 4;
    if (hi === 0 || h[hi - 1] === " " || h[hi - 1] === "-" || h[hi - 1] === "/") score += 18;
    if (hi === last + 1) score += 10;
    last = hi;
    qi += 1;
  }
  if (qi < q.length) return 0;
  return score - Math.min(h.length - q.length, 40);
}

function itemHaystack(item: CommandItemBase): string {
  return [item.label, item.hint ?? "", item.group, ...(item.keywords ?? [])].join(" ");
}

export function filterCommandItems<T extends CommandItemBase>(items: T[], query: string): T[] {
  const q = normalize(query);
  if (!q) return items;
  return items
    .map((item) => ({ item, score: fuzzyScore(q, itemHaystack(item)) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label))
    .map((row) => row.item);
}

export function groupCommandItems<T extends CommandItemBase>(
  items: T[],
): Array<{ group: string; items: T[] }> {
  const order: string[] = [];
  const map = new Map<string, T[]>();
  for (const item of items) {
    if (!map.has(item.group)) {
      map.set(item.group, []);
      order.push(item.group);
    }
    map.get(item.group)!.push(item);
  }
  return order.map((group) => ({ group, items: map.get(group)! }));
}
