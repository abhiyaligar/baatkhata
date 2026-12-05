/**
 * Deterministic order-list parser. No network, no model.
 * Splits a Hinglish / Hindi / English kirana message into qty + product phrase
 * lines. Product choice still happens in match.ts (alias pass first).
 */
import { toAsciiDigits } from "../languages";
import { isPaymentDoneText } from "../payment-choice";
import { contentTokens } from "./alias-match";

export type RuleLine = {
  phrase: string;
  gloss: string | null;
  qty: number;
  unit: string | null;
  qtyUnclear: false;
  /** The customer wrote a count (digit / ek / do), not just a product. */
  explicitQty: boolean;
};

export type RuleParse = {
  lines: RuleLine[];
  /** Fragments that looked like items but had no product word. */
  unparsed: string[];
  /** Chat words (kya, status, thanks) mean this is probably not a plain list. */
  chatter: boolean;
  /** Every fragment became a line and the text reads like a list. */
  confident: boolean;
};

const FILLER = new Set([
  "bhaiya", "bhai", "bhaisahab", "yaar", "dost", "bro", "sir", "madam", "ji", "uncle", "aunty",
  "please", "pls", "plz", "kindly", "hello", "hi", "hey", "namaste", "namaskar", "hlo", "vanakkam", "namaskaram", "namaskkaram", "namaskara", "വണക്കം", "வணக்கம்",
  "de", "dena", "dedo", "dijiye", "dijie", "diji", "bhejo", "bhej", "bhejna", "bhijwa", "dalo", "daal",
  "chahiye", "chahie", "chaiye", "chahiyen", "chahiyee", "chahta", "chahti", "chahiyega",
  "bhi", "hai", "hain", "mujhe", "mereko", "mere", "mera", "meri", "liye", "hume", "humko", "hamko",
  "send", "give", "want", "need", "also", "and", "add", "kar", "karo", "karna", "ek", "just",
  "venum", "venam", "vendum", "kavali", "kaavali", "beku", "beka",
  "चाहिए", "चाहिये", "चाहिएं", "ಬೇಕು", "ಬೇಕಾಗಿದೆ", "வேண்டும்", "வேணும்", "வேண்டுமா", "కావాలి", "కావలెను", "വേണം", "വേണ്ടത്",
  "ka", "ki", "ke", "ko", "aur", "nd", "i", "me", "us", "total",
  // English request frames: "can I get two packs of maggi", "could you give me", "I would like".
  "can", "could", "would", "will", "you", "get", "have", "like", "id", "ill", "lets", "let", "thanks", "thank",
]);

/** Container words in "two packs of maggi" / "a bottle of oil": the count belongs to the product, not the pack. */
const CONTAINER = new Set([
  "pack", "packs", "packet", "packets", "pkt", "pkts", "piece", "pieces", "pc", "pcs", "bottle", "bottles",
  "box", "boxes", "bag", "bags", "pouch", "pouches", "tin", "tins", "jar", "jars",
]);

const CHATTER = new Set([
  "kya", "kaise", "kaisa", "kaisi", "kab", "kahan", "kyun", "kyon", "why", "how", "when", "where", "what",
  "status", "thanks", "thank", "thankyou", "shukriya", "dhanyavad", "ok", "okay", "haan", "han", "nahi", "nhi",
  "yes", "no", "cancel", "refund", "complaint", "late", "delivery", "cod",
]);

export const WORD_QTY: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10,
  dozen: 12, darjan: 12,
  onda: 1, ondu: 1, ondhu: 1, eradu: 2, yeradu: 2, mooru: 3, muru: 3, naalku: 4, nalku: 4, aidu: 5, ayidu: 5,
  ondru: 1, onnu: 1, irandu: 2, randu: 2, moonu: 3, moonnu: 3, moodu: 3, naalu: 4, nalugu: 4, anju: 5, anchu: 5,
  okati: 1, aaru: 6, ezhu: 7, ettu: 8, pathu: 10, padi: 10,
  "ಒಂದು": 1, "ಎರಡು": 2, "ಮೂರು": 3, "ನಾಲ್ಕು": 4, "ಐದು": 5,
};

/** A leading dozen word without a count in front of it. */
const BARE_PACK_WORD = /^(?:dozen|darjan|darzan|darzen|dzn)$/;

const PACK_UNIT = /^(?:kg|g|gm|gms|ml|l|ltr|kilo|kilos|किलो|लीटर|liter|litre|litres|liters)$/i;

export const SPLIT = /\s+(?:aur|and|और|plus|tatha|aani|matte|mattu|maata|ಮತ್ತು|pinne|appuram|mariyu|inko)\s+|[,;\n+।]|\.(?=\s|$)|\s&\s/i;

const NOT_A_NEW_ITEM = /^(?:kg|g|gm|gms|ml|l|ltr|kilo|kilos|pack|packs|packet|packets|pcs|pc|piece|pieces|rs|rupees|rupee|rupaye|re|x|minute|min|ka|ki|ke|wala|wali|wale)$/i;

/**
 * "2 maggi 1 paal" (counts from normalizeSpokenList, no "and" word, as in "rendu maggi oru paal venum")
 * is two lines. A line that starts with a count and has a second count after a product word is cut
 * before the second count, unless that number is a pack size, price or weight ("2 maggi 12 pack", "atta 5 kg").
 */
function splitAtInnerQty(part: string): string[] {
  const words = part.trim().split(/\s+/);
  if (words.length < 4 || !/^\d{1,3}$/.test(words[0]!)) return [part];
  const out: string[] = [];
  let start = 0;
  for (let index = 2; index < words.length - 1; index += 1) {
    const word = words[index]!;
    const before = words[index - 1]!;
    const after = words[index + 1]!;
    if (!/^\d{1,3}$/.test(word) || /^\d+$/.test(before) || !/^\p{L}/u.test(after) || NOT_A_NEW_ITEM.test(after)) continue;
    if (/^(?:x|of|no|number|size)$/i.test(before)) continue;
    out.push(words.slice(start, index).join(" "));
    start = index;
  }
  out.push(words.slice(start).join(" "));
  return out;
}

/** `text` should already be through normalizeSpokenList. */
export function parseListByRules(text: string): RuleParse {
  const parts = toAsciiDigits(text)
    .split(SPLIT)
    .flatMap(splitAtInnerQty)
    .map((part) => part.trim())
    .filter(Boolean);
  const lines: RuleLine[] = [];
  const unparsed: string[] = [];
  let chatter = false;
  for (const part of parts) {
    if (isPaymentDoneText(part)) {
      chatter = true;
      continue;
    }
    const words = part.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.some((word) => CHATTER.has(word.replace(/[^\p{L}\p{N}\p{M}]/gu, "")))) chatter = true;
    const parsed = parsePart(words);
    if (parsed === "empty") continue;
    if (parsed === null) {
      unparsed.push(part);
      continue;
    }
    lines.push(parsed);
  }
  const explicit = lines.some((line) => line.explicitQty);
  const confident =
    lines.length > 0 && unparsed.length === 0 && !chatter && (explicit || wordCount(lines) <= 3);
  return { lines, unparsed, chatter, confident };
}

function wordCount(lines: RuleLine[]): number {
  return lines.reduce((sum, line) => sum + line.phrase.split(/\s+/).length, 0);
}

function clean(word: string): string {
  return word.replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, "");
}

function parsePart(rawWords: string[]): RuleLine | null | "empty" {
  let words = rawWords.map(clean).filter(Boolean);
  // "chotu mere liye 2 biscuits": the name is not a product.
  const liye = /^(?:liye|lie|lye)$/;
  if (words.length > 3 && /^(?:mere|mera|meri)$/.test(words[1]!) && liye.test(words[2]!)) {
    words = words.slice(3);
  } else if (words.length > 2 && liye.test(words[1]!)) {
    // normalizeSpokenList already dropped "mere".
    words = words.slice(2);
  }
  // Address / request filler at the edges. "ek" is a count, never filler, at the start.
  const edge = (word: string) => FILLER.has(word) && word !== "ek";
  while (words.length > 0 && edge(words[0]!)) words = words.slice(1);
  while (words.length > 0 && (edge(words[words.length - 1]!) || words[words.length - 1] === "do")) {
    words = words.slice(0, -1);
  }
  if (words.length === 0) return "empty";

  let qty: number | null = null;
  let first = words[0]!;
  // "a couple of eggs" = 2, "a dove soap" = 1. Needs a product word after it.
  if (first === "a" && words[1] === "couple" && words.length > 2) {
    words = words.slice(words[2] === "of" ? 3 : 2);
    qty = 2;
    first = words[0] ?? "";
  } else if ((first === "a" || first === "an") && words.length > 1) {
    words = words.slice(1);
    qty = 1;
    first = words[0] ?? "";
  }
  if (qty != null) {
    // already read
  } else if (BARE_PACK_WORD.test(first) && words.length > 1) {
    // "dozen ande" is one dozen: the word stays in the phrase so the matcher can pick the 12 pack.
    qty = 1;
  } else if (/^\d{1,3}$/.test(first) && /^(?:wala|wale|wali)$/.test(words[1] ?? "") && words.length > 2) {
    // "12 wala ande": 12 is the pack size, not how many to buy.
    qty = 1;
  } else if (/^\d{1,3}$/.test(first) && words.length > 1 && !PACK_UNIT.test(words[1]!)) {
    qty = Number(first);
    words = words.slice(1);
  } else if (!/^\d/.test(first) && WORD_QTY[first] != null && words.length > 1) {
    qty = WORD_QTY[first]!;
    words = words.slice(1);
  } else {
    // "atta 2" / "maggi 12 wala 2" style trailing counts are left to the matcher as pack size.
  }
  // "packs of maggi", "bottles of oil", "kg of sugar": the container word is not part of the product.
  if (words.length > 2 && words[1] === "of" && (CONTAINER.has(words[0]!) || PACK_UNIT.test(words[0]!))) {
    words = PACK_UNIT.test(words[0]!) ? [words[0]!, ...words.slice(2)] : words.slice(2);
  } else if (words.length > 1 && CONTAINER.has(words[0]!) && qty != null) {
    words = words.slice(1);
  }
  // "2 kg of sugar": the unit keeps its count as a pack size, only the "of" goes.
  words = words.filter((word, index) => !(word === "of" && index > 0 && PACK_UNIT.test(words[index - 1]!)));
  // Drop "bhi / chahiye" glue left inside the phrase ("rice bhi chahiye" was trimmed at the edges).
  words = words.filter((word, index) => !(FILLER.has(word) && word !== "ek" && index > 0 && index === words.length - 1));
  const phrase = words.join(" ").trim();
  if (!phrase || contentTokens(phrase).length === 0) return null;
  if (!/[\p{L}]/u.test(phrase)) return null;
  const unitWord = words.find((word) => PACK_UNIT.test(word));
  const unit = unitWord && /^(?:kg|kilo|kilos|किलो)$/i.test(unitWord) ? "kg" : null;
  return {
    phrase: phrase.slice(0, 240),
    gloss: /[A-Za-z]/.test(phrase) ? phrase.slice(0, 240) : null,
    qty: qty ?? 1,
    unit,
    qtyUnclear: false,
    explicitQty: qty != null || /\d/.test(phrase),
  };
}
