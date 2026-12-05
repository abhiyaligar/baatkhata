/**
 * Validation gate for generated script variants. A variant is an alias that feeds
 * the product embedding and alias match, so a translated or hallucinated one
 * ("mother's milk" for Mother Dairy, "metro rail department" for MTR) is worse than none.
 *
 * The variant is transliterated back to Latin (lib/agent/translit.ts) and each
 * brand/product token of the source name must find a sound-alike token in it.
 *
 * Decisions:
 *  - Sizes and units (1kg, 1L, 250g, 12-pack, "1 ಕೆಜಿ") are not part of a variant. The source loses
 *    them before generation and the output loses everything from its first digit token onward.
 *  - Generic category words (milk, oil, rice, ...) are not required to match: a shopkeeper writes
 *    them in the local language. They still count as matches when transliterated, so
 *    "லக்ஸ் சோப்பு" and "లక్స్ సోప్" both pass for "Lux soap". Every other source token must match,
 *    which is what forces the brand to be spelled out.
 *  - One output token may stay unmatched (a translated category word, e.g. "ചായ" for tea). More than one
 *    unmatched token, or more tokens than the source has plus one, means words were added.
 *  - Similarity is 1 - edit distance / length on a consonant skeleton of the transliteration, because
 *    Indic spellings of English vowels vary a lot (maggi/maagi/meki) while consonants stay stable.
 *    Threshold 0.8 was calibrated on tests/script-variants.test.ts fixtures: it rejects "മധുരം" for
 *    Madhur (0.75) and keeps genuine spellings (>= 0.83).
 */
import { hasIndicScript, transliterateIndic } from "./translit";

export const SIMILARITY_THRESHOLD = 0.8;

const CATEGORY_WORDS = new Set([
  "milk", "oil", "rice", "sugar", "tea", "chai", "soap", "salt", "dal", "atta", "flour", "ghee", "curd",
  "butter", "coffee", "water", "juice", "biscuit", "biscuits", "noodles", "powder", "paneer", "bread",
]);

const SIZE_RE = /\b\d+(?:\.\d+)?\s*-?\s*(?:kg|kgs|g|gm|gms|gram|grams|l|ltr|litre|liter|litres|liters|ml|pack|packs|pcs|pc|pieces)\b/gi;

/** Brand plus short product name: drops sizes and units such as 1kg, 250 g, 12-pack. */
export function stripSizes(name: string): string {
  return name.replace(SIZE_RE, " ").replace(/\b\d+\b/g, " ").replace(/\s+/g, " ").trim();
}

/** Drops the size tail of generated text: everything from the first token that holds a digit. */
export function stripOutputSizes(text: string): string {
  const tokens = text.split(/\s+/).filter(Boolean);
  const cut = tokens.findIndex((token) => /\d/.test(token));
  const kept = cut >= 0 ? tokens.slice(0, cut) : tokens;
  return kept.join(" ").replace(/[\s\-–.,:;]+$/g, "").trim();
}

/** `isSource`: English spelling, where a single g before e/i/y is soft ("engine"). Indic text spells sounds. */
function skeleton(latin: string, isSource = false): string {
  const s = latin
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(isSource ? /(?<!g)g(?=[eiy])/g : /$^/g, "j")
    .replace(/chy/g, "t")
    .replace(/sh|ch/g, "s")
    .replace(/([bcdfgkpt])h/g, "$1")
    .replace(/x/g, "ks")
    .replace(/[bf]/g, "p")
    .replace(/[wv]/g, "v")
    .replace(/[zj]/g, "s")
    .replace(/[ckqg]/g, "k")
    .replace(/d/g, "t")
    .replace(/[aeiouyh]/g, "");
  return s.replace(/(.)\1+/g, "$1");
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length]!;
}

function skeletonSimilarity(x: string, y: string): number {
  if (!x || !y) return 0;
  return 1 - distance(x, y) / Math.max(x.length, y.length);
}

const LETTER_NAMES: Record<string, string> = {
  a: "e", b: "pi", c: "si", d: "ti", e: "i", f: "ep", g: "ji", h: "ec", i: "ai", j: "se", k: "ke", l: "el",
  m: "em", n: "en", o: "o", p: "pi", q: "kiu", r: "ar", s: "es", t: "ti", u: "iu", v: "vi", w: "tapliu",
  x: "eks", y: "vai", z: "ji",
};

/** Vowel-aware form used for acronyms: long vowels folded, doubles collapsed. */
function spoken(latin: string): string {
  return latin
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/aa/g, "a")
    .replace(/ee|ii/g, "i")
    .replace(/oo|uu/g, "u")
    .replace(/rr/g, "t")
    .replace(/([bcdfgkpt])h/g, "$1")
    .replace(/[dg]/g, (c) => (c === "d" ? "t" : "k"))
    .replace(/(.)\1+/g, "$1");
}

// Native words that sound like a brand but were produced by translating it (seen in production dry runs).
// Tamil taattaa is "grandfather", not Tata.
const NATIVE_LOOKALIKES: Record<string, string> = { tata: "taattaa" };

function similarity(source: string, candidate: string): number {
  if (NATIVE_LOOKALIKES[source] === candidate) return 0;
  const cand = candidate.toLowerCase().replace(/rr/g, "t");
  // A source token without vowels is an acronym (MTR) and is spelled by letter names in Indic text.
  if (source.length >= 2 && !/[aeiou]/.test(source)) {
    const spelled = [...source].map((c) => LETTER_NAMES[c] ?? c).join("");
    return skeletonSimilarity(spoken(spelled), spoken(cand));
  }
  const x = skeleton(source, true);
  const plural = cand.endsWith("s") ? skeleton(cand.slice(0, -1)) : "";
  const direct = skeletonSimilarity(x, skeleton(cand));
  return Math.max(direct, plural ? skeletonSimilarity(x, plural) : 0);
}

function tokensOf(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);
}

export type GateResult = { ok: boolean; similarity: number; text: string; reason?: string };

/** Best match for one source token among the output tokens, also trying two adjacent tokens joined. */
function bestMatch(token: string, out: string[]): { score: number; used: number[] } {
  let best = { score: 0, used: [] as number[] };
  out.forEach((candidate, i) => {
    const single = similarity(token, candidate);
    if (single > best.score) best = { score: single, used: [i] };
    if (i + 1 < out.length) {
      const pair = similarity(token, candidate + out[i + 1]!);
      if (pair > best.score) best = { score: pair, used: [i, i + 1] };
    }
  });
  return best;
}

/**
 * Check a generated variant against the product name. `similarity` is the weakest brand/product token match
 * (0 to 1). `text` is the variant without its size tail, which is what should be stored.
 */
export function gateVariant(raw: string, name: string): GateResult {
  const trimmed = raw.trim();
  const fail = (reason: string, score = 0): GateResult => ({ ok: false, similarity: score, text: trimmed, reason });
  if (!trimmed) return fail("empty");
  if (!/^\p{L}/u.test(trimmed)) return fail("leading punctuation or digit");
  const text = stripOutputSizes(trimmed);
  if (!text) return fail("only a size");
  if (/[A-Za-z]/.test(text)) return fail("Latin letters mixed in");
  if (!hasIndicScript(text)) return fail("no Indic script");

  const source = tokensOf(stripSizes(name));
  if (source.length === 0) return fail("no brand in source");
  const out = tokensOf(transliterateIndic(text));
  if (out.length > source.length + 1) return fail("longer than the source");

  const needed = source.filter((token) => !CATEGORY_WORDS.has(token));
  const required = needed.length > 0 ? needed : source;
  const used = new Set<number>();
  let weakest = 1;
  for (const token of required) {
    const match = bestMatch(token, out);
    weakest = Math.min(weakest, match.score);
    if (match.score >= SIMILARITY_THRESHOLD) match.used.forEach((i) => used.add(i));
  }
  // Category words may match too, which keeps them from counting as added words.
  for (const token of source.filter((t) => CATEGORY_WORDS.has(t))) {
    const match = bestMatch(token, out);
    if (match.score >= SIMILARITY_THRESHOLD) match.used.forEach((i) => used.add(i));
  }
  const rounded = Math.round(weakest * 100) / 100;
  if (weakest < SIMILARITY_THRESHOLD) return fail("too different from the name", rounded);
  if (out.length - used.size > 1) return fail("extra words", rounded);
  return { ok: true, similarity: rounded, text };
}
