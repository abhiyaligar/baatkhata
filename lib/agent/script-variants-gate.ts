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
  "toothbrush", "brush", "brushes", "paste", "toothpaste", "flour",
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
function skeleton(latin: string, isSource = false, tuneAsCh = false): string {
  const s = latin
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(isSource ? /(?<!g)g(?=[eiy])/g : /$^/g, "j")
    // English soft c ("rice", "city") is spelled with s in Indic text.
    .replace(isSource ? /c(?=[eiy])/g : /$^/g, "s")
    // English "-tune/-ture" is spoken with ch (fortune, nature), which Indic text spells with ch.
    .replace(isSource && tuneAsCh ? /t(?=u(?:ne|re)\b)/g : /$^/g, "ch")
    .replace(/chy/g, "t")
    .replace(/sh|ch/g, "s")
    .replace(/([bcdfgkpt])h/g, "$1")
    .replace(/x/g, "ks")
    // A nasal before p/b is spelled m or n depending on script (Telugu anusvara: sanpanna, sampann).
    .replace(/[mn](?=[pb])/g, "")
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
  // A single Latin letter ("G" in Parle-G) is spoken by its letter name: ji/jee/je/ಜಿ/ಜೆ. Compare the
  // consonant skeleton so vowel spelling does not matter. Vowel letters fall back to the spoken form.
  if (source.length === 1 && LETTER_NAMES[source]) {
    const name = LETTER_NAMES[source]!;
    const sk = skeleton(name);
    return sk ? skeletonSimilarity(sk, skeleton(cand)) : skeletonSimilarity(spoken(name), spoken(cand));
  }
  // A source token without vowels is an acronym (MTR) and is spelled by letter names in Indic text.
  if (source.length >= 2 && !/[aeiou]/.test(source)) {
    const spelled = [...source].map((c) => LETTER_NAMES[c] ?? c).join("");
    return skeletonSimilarity(spoken(spelled), spoken(cand));
  }
  const plural = cand.endsWith("s") ? skeleton(cand.slice(0, -1)) : "";
  let best = 0;
  for (const tune of [false, true]) {
    const x = skeleton(source, true, tune);
    best = Math.max(best, skeletonSimilarity(x, skeleton(cand)), plural ? skeletonSimilarity(x, plural) : 0);
  }
  return best;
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
      // "CrissCross" or "toothbrush" written as three script words.
      if (i + 2 < out.length) {
        const triple = similarity(token, candidate + out[i + 1]! + out[i + 2]!);
        if (triple > best.score) best = { score: triple, used: [i, i + 1, i + 2] };
      }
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
  // Words missing from the name are caught by the unmatched-token count below; a source word split in
  // two or three script words ("టూత్ బ్రష్") makes the output longer than the name legitimately.
  if (out.length > source.length * 2 + 1) return fail("longer than the source");

  const needed = source.filter((token) => !CATEGORY_WORDS.has(token));
  const required = needed.length > 0 ? needed : source;
  const used = new Set<number>();
  let weakest = 1;
  const scores = new Map<string, number>();
  for (const token of required) {
    const match = bestMatch(token, out);
    scores.set(token, match.score);
    if (match.score >= SIMILARITY_THRESHOLD) match.used.forEach((i) => used.add(i));
  }
  // "Parle-G" may be written as one word ("parlej"): try a name token joined with a following single letter.
  source.forEach((token, i) => {
    const prev = source[i - 1];
    if (i === 0 || !prev || token.length !== 1 || !LETTER_NAMES[token]) return;
    if (!required.includes(token) || !required.includes(prev)) return;
    const joined = bestMatch(prev + LETTER_NAMES[token], out);
    if (joined.score < SIMILARITY_THRESHOLD) return;
    scores.set(token, Math.max(scores.get(token) ?? 0, joined.score));
    scores.set(prev, Math.max(scores.get(prev) ?? 0, joined.score));
    joined.used.forEach((k) => used.add(k));
  });
  for (const token of required) weakest = Math.min(weakest, scores.get(token) ?? 0);
  // Category words may match too, which keeps them from counting as added words.
  for (const token of source.filter((t) => CATEGORY_WORDS.has(t))) {
    const match = bestMatch(token, out);
    if (match.score >= SIMILARITY_THRESHOLD) match.used.forEach((i) => used.add(i));
  }
  const rounded = Math.round(weakest * 100) / 100;
  if (weakest < SIMILARITY_THRESHOLD) return fail("too different from the name", rounded);
  if (out.length - used.size > 1) return fail("extra words", rounded);
  // A saved alias must also pass the stricter existing-alias gate (backfill --revalidate). The generator
  // tolerates one unmatched word and category words with no known native spelling; the revalidator does not.
  // Accepting here and removing there made every dry run add and then drop the same aliases.
  const saved = gateExistingAlias(text, name);
  if (!saved.ok) return fail(`would be removed on revalidate: ${saved.reason}`, rounded);
  return { ok: true, similarity: rounded, text };
}

/*
 * Gate for aliases that are already saved on a product (backfill --revalidate).
 *
 * The direction differs from gateVariant. A generated variant must cover the whole name (name subset of
 * variant). A saved alias may be shorter than the name: brand only ("ಕಾಲ್ಗೇಟ್", "गुड डे") or brand plus
 * category ("कोलगेट ब्रश"). So here every alias token must be explained, and a brand must be present:
 *  - each alias token sounds like a name token, or is a category word (milk, atta, toothbrush, ...) in
 *    any of the six scripts, or is a short descriptor that shopkeepers translate (red, soft, fresh);
 *  - at least one alias token sounds like a non-category name token (the brand or product word).
 * Any unexplained token ("fragrant", "tooth powder", "G-speech", "toner", "British India") rejects it.
 * An alias with category words only ("ब्रश", "ಆಟಾ") is kept only if the caller says the category is unique
 * to this product (`isUniqueConcept`); aliases from the seed data are protected before this gate runs.
 */
type Concept = { latin: string[]; native: string[] };

const CONCEPTS: Record<string, Concept> = {
  brush: {
    latin: ["toothbrush", "brush", "brushes"],
    native: [
      "टूथब्रश", "ब्रश", "ಟೂತ್ಬ್ರಶ್", "ಟೂತ್ಬ್ರಷ್", "ಬ್ರಶ್", "ಬ್ರಷ್", "பிரஷ்", "பல் துலக்கு", "பல்துலக்கு", "டூத்பிரஷ்",
      "టూత్బ్రష్", "బ్రష్", "ടൂത്ത്ബ്രഷ്", "ബ്രഷ്", "പല്ലുതേപ്പ്", "പല്ല് തേപ്പ്",
    ],
  },
  paste: {
    latin: ["paste", "toothpaste"],
    native: [
      "टूथपेस्ट", "पेस्ट", "ಟೂತ್ಪೇಸ್ಟ್", "ಪೇಸ್ಟ್", "பற்பசை", "டூத்பேஸ்ட்", "பேஸ்ட்", "టూత్పేస్ట్", "పేస్ట్",
      "ടൂത്ത്പേസ്റ്റ്", "പേസ്റ്റ്",
    ],
  },
  biscuit: {
    latin: ["biscuit", "biscuits"],
    native: [
      "बिस्किट", "बिस्कुट", "ಬಿಸ್ಕೆಟ್", "ಬಿಸ್ಕತ್ತು", "ಬಿಸ್ಕಿಟ್", "பிஸ்கட்", "பிஸ்கெட்", "బిస్కెట్", "బిస్కట్", "ബിസ്കറ്റ്",
      "ബിസ്ക്കറ്റ്", "ബിസ്കെറ്റ്",
    ],
  },
  atta: {
    latin: ["atta", "aata", "flour"],
    native: [
      "आटा", "आटे", "ಆಟಾ", "ಆಟ್ಟಾ", "ಅಟ್ಟಾ", "ಹಿಟ್ಟು", "அட்டா", "ஆட்டா", "மாவு", "అట్టా", "ఆటా", "పిండి", "అటా",
      "അട്ട", "ആട്ട", "ഗോതമ്പ് പൊടി",
    ],
  },
  noodles: {
    latin: ["noodles"],
    native: ["नूडल्स", "नूडल", "ನೂಡಲ್ಸ್", "நூடுல்ஸ்", "నూడిల్స్", "నూడుల్స్", "നൂഡിൽസ്", "നൂഡിൽസ്"],
  },
  oil: { latin: ["oil"], native: ["तेल", "ಎಣ್ಣೆ", "எண்ணெய்", "నూనె", "എണ്ണ"] },
  milk: { latin: ["milk"], native: ["दूध", "ಹಾಲು", "பால்", "పాలు", "పాల", "പാൽ", "പാല്"] },
  rice: { latin: ["rice"], native: ["चावल", "ಅಕ್ಕಿ", "அரிசி", "బియ్యం", "അരി"] },
  dal: {
    latin: ["dal"],
    native: ["दाल", "ದಾಲ್", "ಬೇಳೆ", "தால்", "பருப்பு", "దాల్", "పప్పు", "ദാൽ", "പരിപ്പ്"],
  },
  soap: {
    latin: ["soap"],
    native: ["साबुन", "सोप", "ಸೋಪ್", "ಸೋಪು", "ಸಾಬೂನು", "சோப்", "சோப்பு", "సోప్", "సబ్బు", "സോപ്പ്"],
  },
  tea: {
    latin: ["tea", "chai"],
    native: ["चाय", "ಚಹಾ", "ಟೀ", "தேநீர்", "டீ", "టీ", "ఛాయ్", "చాయ్", "ചായ", "ടീ"],
  },
  sugar: {
    latin: ["sugar"],
    native: ["चीनी", "शक्कर", "ಸಕ್ಕರೆ", "சர்க்கரை", "சீனி", "చక్కెర", "పంచదార", "പഞ്ചസാര"],
  },
};

/** Words a shopkeeper translates but that do not change which product it is: red, soft, fresh. */
const DESCRIPTORS = [
  "लाल", "ಕೆಂಪು", "சிவப்பு", "ఎరుపు", "ചുവപ്പ്",
  "मुलायम", "ಮೃದು", "மென்", "மென்மை", "మృదువైన", "మృదు", "മൃദു",
  "ताज़ा", "ताजा", "ತಾಜಾ", "புதிய", "తాజా", "പുതിയ",
];

/** Native words that translate a brand ("Tata" read as the Tamil words for grandfather). The transliteration cannot tell them from the brand. */
const TRANSLATED_BRAND_WORDS = new Set(["தாதா", "தாத்தா"]);

/** Drops zero-width joiners (they split Kannada/Malayalam words), composes nukta, lowercases. */
function normNative(text: string): string {
  return text.replace(/[\u200b-\u200d\u2060\ufeff]/g, "").replace(/\u093c/g, "").normalize("NFC").toLowerCase();
}

const NATIVE_CONCEPT = new Map<string, string>();
for (const [concept, entry] of Object.entries(CONCEPTS)) {
  for (const word of entry.native) NATIVE_CONCEPT.set(normNative(word), concept);
}
const NATIVE_DESCRIPTOR = new Set(DESCRIPTORS.map(normNative));
const LATIN_CONCEPT = new Map<string, string>();
for (const [concept, entry] of Object.entries(CONCEPTS)) {
  for (const word of entry.latin) LATIN_CONCEPT.set(word, concept);
}

/** Category concepts named by the Latin words of a product name ("Colgate Soft Toothbrush" -> brush). */
export function conceptsOfName(name: string): Set<string> {
  const found = new Set<string>();
  for (const token of tokensOf(stripSizes(name))) {
    const concept = LATIN_CONCEPT.get(token);
    if (concept) found.add(concept);
  }
  return found;
}

export type AliasGateOptions = { isUniqueConcept?: (concept: string) => boolean };

export function gateExistingAlias(raw: string, name: string, options: AliasGateOptions = {}): GateResult {
  const trimmed = raw.trim();
  const fail = (reason: string, score = 0): GateResult => ({ ok: false, similarity: score, text: trimmed, reason });
  if (!trimmed) return fail("empty");
  if (!/^\p{L}/u.test(trimmed)) return fail("leading punctuation or digit");
  const text = stripOutputSizes(trimmed);
  if (!text) return fail("only a size");
  if (/[A-Za-z]/.test(text)) return fail("Latin letters mixed in");
  if (!hasIndicScript(text)) return fail("no Indic script");

  const nameTokens = tokensOf(stripSizes(name));
  if (nameTokens.length === 0) return fail("no brand in source");
  const brandTokens = nameTokens.filter((t) => !CATEGORY_WORDS.has(t));
  // Name units: each token, and a token joined with a following single letter ("parle" + "g" -> "parleji").
  const units = [...(brandTokens.length ? brandTokens : nameTokens)];
  nameTokens.forEach((token, i) => {
    const prev = nameTokens[i - 1];
    if (prev && token.length === 1 && LETTER_NAMES[token] && !CATEGORY_WORDS.has(prev)) units.push(prev + LETTER_NAMES[token]);
  });

  const words = normNative(text).split(/[^\p{L}\p{M}]+/u).filter(Boolean);
  const concepts = new Set<string>();
  let brandCount = 0;
  let weakestBrand = 1;
  for (let i = 0; i < words.length; ) {
    // Category phrases may span words ("பல் துலக்கு").
    let hit = 0;
    for (let len = Math.min(3, words.length - i); len >= 1 && !hit; len -= 1) {
      const phrase = words.slice(i, i + len).join(" ");
      const concept = NATIVE_CONCEPT.get(phrase);
      if (concept) {
        concepts.add(concept);
        hit = len;
      } else if (len === 1 && NATIVE_DESCRIPTOR.has(phrase)) {
        hit = 1;
      }
    }
    if (hit) {
      i += hit;
      continue;
    }
    const word = words[i]!;
    if (TRANSLATED_BRAND_WORDS.has(word)) return fail(`word "${word}" is a translation, not the brand`);
    // One English word may be written as several script words ("toothbrush" as "టూత్ బ్రష్"): try the
    // word alone, then joined with the next one or two words.
    let matched = 0;
    let best = 0;
    let weakest = 1;
    for (let len = 1; len <= Math.min(3, words.length - i) && !matched; len += 1) {
      const latin = tokensOf(transliterateIndic(words.slice(i, i + len).join(""))).join("");
      let unitBest = 0;
      for (const unit of units) unitBest = Math.max(unitBest, similarity(unit, latin));
      if (len === 1) best = unitBest;
      if (unitBest >= SIMILARITY_THRESHOLD) {
        brandCount += 1;
        weakest = unitBest;
        matched = len;
        break;
      }
      // Name tokens that are category words in the name itself ("toothbrush", "rice") also match by sound.
      if (nameTokens.some((t) => CATEGORY_WORDS.has(t) && similarity(t, latin) >= SIMILARITY_THRESHOLD)) matched = len;
    }
    if (matched) {
      weakestBrand = Math.min(weakestBrand, weakest);
      i += matched;
      continue;
    }
    return fail(`word "${words[i]}" is not in the name`, Math.round(best * 100) / 100);
  }
  if (brandCount > 0) return { ok: true, similarity: Math.round(weakestBrand * 100) / 100, text };
  if (concepts.size === 0) return fail("no brand word");
  const unique = options.isUniqueConcept;
  if (unique && [...concepts].every((c) => unique(c))) return { ok: true, similarity: 1, text };
  return fail("category word only, shared with other products");
}
