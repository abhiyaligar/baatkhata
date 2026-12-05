/**
 * Lexical / fuzzy alias scoring so brands like "parle-g" and staples like
 * "rice" / "biscuits" / "brush" / "milk" resolve without waiting on embeddings.
 */

import { phoneticKey } from "./translit";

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

/** Qty / pack / unit filler — never enough alone to pick a SKU. */
const MATCH_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "ek",
  "do",
  "teen",
  "char",
  "paanch",
  "panch",
  "पाँच",
  "पांच",
  "pack",
  "packet",
  "packets",
  "packs",
  "box",
  "boxe",
  "bottle",
  "pcs",
  "piece",
  "kg",
  "gm",
  "ml",
  "litre",
  "liter",
  "litres",
  "liters",
  "kilo",
  "kilos",
  "किलो",
  "bag",
  "bags",
  "pouch",
  "pouche",
  // Quantity softeners and fillers around a category word ("thoda atta bhi", "kuch dal").
  "thoda",
  "thodi",
  "thode",
  "bhi",
  "kuch",
  "zara",
  "jara",
  "little",
  "some",
  "wala",
  "wali",
  "wale",
  "size",
  "वाला",
  "वाली",
  // Short verbs and edit fillers ("2 kar do", "make it 2", "bill madi", "rendu podu"). They are never
  // product words, and as substrings they hit aliases like "shakkar", so they must not reach matching.
  "kar",
  "karo",
  "kardo",
  "karna",
  "kare",
  "kijiye",
  "kijie",
  "de",
  "dena",
  "dedo",
  "dijiye",
  "dijie",
  "madi",
  "maadi",
  "madu",
  "maadu",
  "podu",
  "poduga",
  "podunga",
  "cheyyi",
  "cheyyandi",
  "cheyyu",
  "chey",
  "aakku",
  "aakki",
  "make",
  "set",
  "it",
  "change",
  "please",
  "pls",
  "sirf",
  "only",
  "just",
  "more",
  "extra",
  "another",
  "कर",
  "करो",
  "कीजिए",
  "कीजिये",
  "दे",
  "दीजिए",
  "दीजिये",
  "ಮಾಡಿ",
  "ಮಾಡು",
  "ಹಾಕಿ",
  "போடு",
  "போடுங்க",
  "செய்",
  "చేయి",
  "చెయ్యి",
  "చేయండి",
  "ചെയ്യൂ",
]);

const DAIRY_TOKENS = new Set(["milk", "doodh", "दूध", "dairy", "amul", "taaza", "taza"]);

export function compactNorm(value: string): string {
  // Keep \p{M} (matras / virama) so Devanagari किलो / लाल stay whole words.
  return value.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, "").trim();
}

export function softNorm(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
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

export function isMatchStopword(token: string): boolean {
  const singular = singularizeToken(token);
  if (MATCH_STOPWORDS.has(token) || MATCH_STOPWORDS.has(singular)) return true;
  // "12pack" / "5kg" style tokens are size/qty, not product identity.
  if (/^\d+(?:pack|packet|kg|g|gm|ml|l|litre|liter|kilo)?$/i.test(token)) return true;
  return false;
}

/** Product-bearing tokens after dropping qty / pack / unit filler. */
export function contentTokens(text: string): string[] {
  return softNorm(text)
    .split(" ")
    .filter(Boolean)
    .map((token) => singularizeToken(token))
    .filter((token) => token.length > 0 && !isMatchStopword(token) && !/^\d+$/.test(token));
}

const PRICE_WORD =
  "(?:\\d+|ek|do|teen|char|paanch|panch|chhe|saat|aath|nau|das|dus|bees|pachees|pachas|sau)";

/** "das rupee ka" / "10 rs wala" is a price hint on the product, not part of its name. */
export function stripPriceHint(text: string): string {
  const stripped = text
    .replace(new RegExp(`\\s+${PRICE_WORD}\\s*(?:rupee|rupees|rupaye|rupay|rupaya|rs\\.?|₹)(?:\\s+(?:ka|ki|ke|wala|wali|wale|ke\\s+liye))?\\s*$`, "iu"), "")
    .trim();
  return stripped.length > 0 ? stripped : text;
}

/**
 * Strip leading buy-counts and pack/unit filler when a real product token remains
 * so "One pack milk" / "1 litre milk" score as "milk", not as Maggi/pins via "pack".
 */
export function normalizeMatchPhrase(text: string): string {
  let out = softNorm(stripPriceHint(text)).replace(/^\d+\s+/, "").trim();
  let tokens = out
    .split(" ")
    .filter(Boolean)
    .map((token) => singularizeToken(token));

  while (tokens.length > 0 && isMatchStopword(tokens[0]!) && contentTokens(tokens.slice(1).join(" ")).length > 0) {
    tokens = tokens.slice(1);
  }

  const content = tokens.filter((token) => !isMatchStopword(token) || /^\d+$/.test(token));
  if (contentTokens(tokens.join(" ")).length > 0) {
    tokens = content.length > 0 ? content : tokens;
  }

  out = tokens.join(" ").trim();
  return out || softNorm(text);
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const next = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i < a.length + 1; i += 1) {
    next[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      next[j] = Math.min(prev[j]! + 1, next[j - 1]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = next[j]!;
  }
  return prev[b.length]!;
}

/**
 * True when `shorter` sits inside `longer` starting at a word start, with or without spaces
 * ("parle g" in "parle g biscuit", "parleg" in "parle-g biscuit"). A hit inside a word does not count:
 * "bru" is not in "toothbrush", "oil" is not in "boiled", "milk" is not in "buttermilk".
 */
function startsAtWord(longer: string, shorter: string): boolean {
  const want = compactNorm(shorter);
  if (!want) return false;
  const tokens = longer.split(" ").filter(Boolean);
  for (let index = 0; index < tokens.length; index += 1) {
    if (!compactNorm(tokens.slice(index).join(" ")).startsWith(want)) continue;
    // A short word must also end on a word end: "dal" is not "dalia", "bru" is not "brush", "salt" is not
    // "salted". Five letters or more may stop inside a word ("maggi" / "maggie", "parle" / "parleji").
    if (want.length >= MIN_OPEN_PREFIX) return true;
    for (let end = index; end < tokens.length; end += 1) {
      const joined = compactNorm(tokens.slice(index, end + 1).join(" "));
      if (joined === want) return true;
      if (joined.length > want.length) break;
    }
  }
  return false;
}

const MIN_OPEN_PREFIX = 5;

function hasContentOverlap(left: string, right: string): boolean {
  const a = contentTokens(left);
  const b = new Set(contentTokens(right));
  if (a.length === 0) return false;
  return a.some((token) => {
    if (b.has(token)) return true;
    const compact = compactNorm(token);
    for (const other of b) {
      const otherCompact = compactNorm(other);
      const prefix = (a: string, b: string) => a.startsWith(b) && b.length >= MIN_OPEN_PREFIX;
      if (compact && otherCompact && (compact === otherCompact || prefix(compact, otherCompact) || prefix(otherCompact, compact))) {
        return true;
      }
    }
    return false;
  });
}

/** Score how well a phrase hits one alias / name string. Higher is better. */
export function aliasHitScore(phrase: string, alias: string): number {
  const phraseSoft = normalizeMatchPhrase(phrase);
  const aliasSoft = softNorm(alias);
  if (!phraseSoft || !aliasSoft) return 0;

  const phraseCompact = compactNorm(phraseSoft);
  const aliasCompact = compactNorm(aliasSoft);
  if (!phraseCompact || !aliasCompact) return 0;

  // Packing-only queries ("pack", "one pack") must not hitch a ride on "12-pack" names.
  if (contentTokens(phraseSoft).length === 0) return 0;

  if (phraseSoft === aliasSoft || phraseCompact === aliasCompact) {
    return 1;
  }
  // Prefer the shorter string being a real alias, not a longer name/SKU that
  // merely contains "biscuit" / "brush" / "oil" (e.g. "Parle-G Glucose Biscuits").
  if (startsAtWord(phraseSoft, aliasSoft) || startsAtWord(aliasSoft, phraseSoft)) {
    if (!hasContentOverlap(phraseSoft, aliasSoft)) return 0;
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
  if (startsAtWord(phraseSoft, aliasCompact) || startsAtWord(aliasSoft, phraseCompact)) {
    if (!hasContentOverlap(phraseSoft, aliasSoft)) return 0;
    const shorter = Math.min(phraseCompact.length, aliasCompact.length);
    if (shorter >= 4 && phraseCompact.length < aliasCompact.length) {
      return 0.66;
    }
    if (shorter >= 4) return 0.88;
  }

  const phraseTokens = [...new Set(contentTokens(phraseSoft))];
  const aliasTokens = [...new Set(contentTokens(aliasSoft))];
  let shared = 0;
  let fuzzyBrand = 0;
  for (const leftSing of phraseTokens) {
    const leftCompact = compactNorm(leftSing);
    for (const rightSing of aliasTokens) {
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

function dairyBoost(phrase: string, product: AliasProduct): number {
  const want = contentTokens(normalizeMatchPhrase(phrase));
  if (!want.some((token) => DAIRY_TOKENS.has(token))) return 0;
  const hay = contentTokens([product.name, product.sku, ...product.aliases].join(" "));
  if (!hay.some((token) => DAIRY_TOKENS.has(token))) return 0;
  return 0.06;
}

export function bestAliasScore(phrase: string, product: AliasProduct): number {
  let best = aliasHitScore(phrase, product.name);
  best = Math.max(best, aliasHitScore(phrase, product.sku));
  for (const alias of product.aliases) {
    best = Math.max(best, aliasHitScore(phrase, alias));
  }
  if (best <= 0) return 0;
  return Math.min(1, best + dairyBoost(phrase, product));
}

/** Minimum phonetic key length: shorter keys ("l" for "haalu") are too ambiguous to pick a product. */
const MIN_PHONETIC_KEY = 2;

/**
 * Sound-alike score for a transliterated native-script phrase against one product.
 * Whole-name/alias key equal scores 0.92, equal to a leading word of a longer name scores 0.86.
 * Only used for phrases that were Indic script, never for typed Latin text.
 */
export function phoneticScore(latinPhrase: string, product: AliasProduct): number {
  const want = phoneticKey(latinPhrase);
  if (want.length < MIN_PHONETIC_KEY) return 0;
  let best = 0;
  for (const text of [product.name, ...product.aliases]) {
    const tokens = text.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token && !/^\d+$/.test(token));
    if (tokens.length === 0) continue;
    if (phoneticKey(tokens.join(" ")) === want) return 0.92;
    for (let n = 1; n < tokens.length; n += 1) {
      if (phoneticKey(tokens.slice(0, n).join(" ")) === want) best = Math.max(best, 0.86);
    }
  }
  return best;
}

export function rankPhoneticCandidates(latinPhrase: string, products: AliasProduct[]): AliasCandidate[] {
  return products
    .map((product) => ({ product, score: phoneticScore(latinPhrase, product) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score);
}

export function rankAliasCandidates(phrase: string, products: AliasProduct[]): AliasCandidate[] {
  return products
    .map((product) => ({ product, score: bestAliasScore(phrase, product) }))
    .filter((row) => row.score + 1e-9 >= 0.55)
    .sort((a, b) => b.score - a.score);
}

/** True when the query still names a product token that appears on the SKU. */
export function sharesContentToken(phrase: string, product: AliasProduct): boolean {
  return hasContentOverlap(normalizeMatchPhrase(phrase), [product.name, product.sku, ...product.aliases].join(" "));
}

/** Pooled singular tokens of a product's name, sku and aliases (stop words dropped). */
export function poolTokens(product: AliasProduct & { substituteGroup?: string | null }): string[] {
  return [...new Set(contentTokens([product.name, product.sku, ...product.aliases].join(" ")))];
}

/** True when every product word the customer said also appears on this SKU. */
export function coversPhrase(phrase: string, product: AliasProduct): boolean {
  const want = contentTokens(normalizeMatchPhrase(phrase));
  if (want.length === 0) return false;
  const pool = poolTokens(product).map(compactNorm);
  return want.every((token) => pool.includes(compactNorm(token)));
}

/**
 * Category words that separate look-alike SKUs sharing a brand ("colgate toothbrush" vs "colgate toothpaste").
 * Latin and Indic forms; a phrase naming one category never matches a SKU that only names another.
 */
const CATEGORY_WORDS: Record<string, string[]> = {
  brush: ["toothbrush", "brush", "brushe", "ब्रश", "टूथब्रश", "ಬ್ರಶ್", "ಟೂತ್ಬ್ರಶ್", "பிரஷ்", "டூத்பிரஷ்", "బ్రష్", "ബ്രഷ്"],
  paste: ["toothpaste", "paste", "टूथपेस्ट", "पेस्ट", "ಪೇಸ್ಟ್", "ಟೂತ್ಪೇಸ್ಟ್", "பேஸ்ட்", "பற்பசை", "పేస్ట్", "పేస్టు", "പേസ്റ്റ്"],
};

function categoriesIn(text: string): Set<string> {
  const found = new Set<string>();
  const tokens = softNorm(text).split(" ").filter(Boolean);
  const joined = tokens.map((token) => singularizeToken(token));
  for (const [category, words] of Object.entries(CATEGORY_WORDS)) {
    if (joined.some((token) => words.includes(token)) || tokens.some((token) => words.includes(token))) found.add(category);
  }
  return found;
}

/** The customer named a category and this SKU belongs only to other categories. */
export function categoryConflict(phrase: string, product: AliasProduct & { substituteGroup?: string | null }): boolean {
  const wanted = categoriesIn(phrase);
  if (wanted.size === 0) return false;
  const have = categoriesIn([product.name, product.sku, product.substituteGroup ?? "", ...product.aliases].join(" "));
  if (have.size === 0) return false;
  return ![...wanted].some((category) => have.has(category));
}
