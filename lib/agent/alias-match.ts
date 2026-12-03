/**
 * Lexical / fuzzy alias scoring so brands like "parle-g" and staples like
 * "rice" / "biscuits" / "brush" resolve without waiting on embeddings.
 */

export type AliasProduct = {
  id: string;
  sku: string;
  name: string;
  aliases: string[];
};

export type AliasCandidate = {
  product: AliasProduct;
  score: number;
};

export function compactNorm(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").trim();
}

export function softNorm(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Light English plurals including brushes → brush, biscuits → biscuit. */
export function singularizeToken(token: string): string {
  const lower = token.toLowerCase();
  if (lower.length < 4) return lower;
  if (/ies$/i.test(lower) && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (/(?:xes|ches|sses|shes)$/i.test(lower)) return lower.replace(/es$/i, "");
  if (/s$/i.test(lower) && !/(?:ss|ous|us)$/i.test(lower)) return lower.slice(0, -1);
  return lower;
}

export function normalizeMatchPhrase(text: string): string {
  let out = softNorm(text).replace(/^\d+\s+/, "").trim();
  out = out
    .split(" ")
    .filter(Boolean)
    .map((token) => singularizeToken(token))
    .join(" ");
  return out || softNorm(text);
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const next = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    next[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      next[j] = Math.min(prev[j]! + 1, next[j - 1]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = next[j]!;
  }
  return prev[b.length]!;
}

/** Score how well a phrase hits one alias / name string. Higher is better. */
export function aliasHitScore(phrase: string, alias: string): number {
  const phraseSoft = normalizeMatchPhrase(phrase);
  const aliasSoft = softNorm(alias);
  if (!phraseSoft || !aliasSoft) return 0;

  const phraseCompact = compactNorm(phraseSoft);
  const aliasCompact = compactNorm(aliasSoft);
  if (!phraseCompact || !aliasCompact) return 0;

  if (phraseSoft === aliasSoft || phraseCompact === aliasCompact) {
    return 1;
  }
  // Prefer the shorter string being a real alias, not a longer name/SKU that
  // merely contains "biscuit" / "brush" / "oil" (e.g. "Parle-G Glucose Biscuits").
  if (phraseSoft.includes(aliasSoft) || aliasSoft.includes(phraseSoft)) {
    const shorter = Math.min(phraseSoft.length, aliasSoft.length);
    const phraseTokens = phraseSoft.split(" ").filter(Boolean);
    const aliasTokens = aliasSoft.split(" ").filter(Boolean);
    const phraseIsShorter = phraseSoft.length <= aliasSoft.length;
    const longerHasMoreTokens = aliasTokens.length > phraseTokens.length;
    if (phraseIsShorter && longerHasMoreTokens) {
      return 0.68 + shorter / 1000;
    }
    return 0.92 + shorter / 1000;
  }
  if (phraseCompact.includes(aliasCompact) || aliasCompact.includes(phraseCompact)) {
    const shorter = Math.min(phraseCompact.length, aliasCompact.length);
    if (shorter >= 4 && phraseCompact.length < aliasCompact.length) {
      return 0.66;
    }
    if (shorter >= 4) return 0.88;
  }

  const phraseTokens = phraseSoft.split(" ").filter(Boolean);
  const aliasTokens = aliasSoft.split(" ").filter(Boolean);
  let shared = 0;
  let fuzzyBrand = 0;
  for (const left of phraseTokens) {
    const leftSing = singularizeToken(left);
    const leftCompact = compactNorm(leftSing);
    for (const right of aliasTokens) {
      const rightSing = singularizeToken(right);
      const rightCompact = compactNorm(rightSing);
      if (leftSing === rightSing || leftCompact === rightCompact) {
        shared += 1;
        continue;
      }
      if (leftCompact.length >= 4 && rightCompact.length >= 4) {
        const dist = editDistance(leftCompact, rightCompact);
        const allowed = Math.max(leftCompact.length, rightCompact.length) >= 7 ? 2 : 1;
        if (dist > 0 && dist <= allowed) fuzzyBrand = Math.max(fuzzyBrand, 0.82 - dist * 0.04);
      }
    }
  }
  if (shared > 0) {
    return 0.7 + shared * 0.08;
  }
  return fuzzyBrand;
}

export function bestAliasScore(phrase: string, product: AliasProduct): number {
  let best = aliasHitScore(phrase, product.name);
  best = Math.max(best, aliasHitScore(phrase, product.sku));
  for (const alias of product.aliases) {
    best = Math.max(best, aliasHitScore(phrase, alias));
  }
  return best;
}

export function rankAliasCandidates(phrase: string, products: AliasProduct[]): AliasCandidate[] {
  return products
    .map((product) => ({ product, score: bestAliasScore(phrase, product) }))
    .filter((row) => row.score + 1e-9 >= 0.55)
    .sort((a, b) => b.score - a.score);
}
