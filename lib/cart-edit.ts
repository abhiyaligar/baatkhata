/**
 * Deterministic cart edits said in plain words: "2 kar do", "make it 2", "lux 2 kar do", "ek aur",
 * "one more", "aur ek maggi", "eradu madi", and removals like "dudh hata do".
 *
 * Pure parsing only. orders.ts resolves the target against the open cart and applies the change.
 * None of these words ever reach the product matcher: a verb such as "kar" is a verb, not a product.
 */
import { normalizeSpokenList } from "./agent/extract";
import { WORD_QTY } from "./agent/rule-parse";
import { isRemoveLineText } from "./payment-choice";
import { toAsciiDigits } from "./languages";

export type QtyEdit = {
  /** set: the line becomes qty. add: qty is added to the line. */
  kind: "set" | "add";
  qty: number;
  /** Product words the customer named, "" when none (most recent / pending line). */
  target: string;
};

/** Words that say "make it that many". */
const SET_CUES = new Set([
  "kar", "karo", "kardo", "kare", "kr", "kijiye", "kijie", "make", "set", "change", "sirf", "only", "just", "bas", "exactly",
  "madi", "maadi", "madu", "maadu", "podu", "poduga", "podunga", "cheyyi", "cheyyandi", "cheyyu", "chey", "aakku", "aakki",
  "कर", "करो", "कीजिए", "कीजिये", "सिर्फ", "केवल",
  "ಮಾಡಿ", "ಮಾಡು", "ಮಾಡಿರಿ", "போடு", "போடுங்க", "செய்", "செய்யுங்க", "చేయి", "చెయ్యి", "చేయండి", "ചെയ്യൂ", "ആക്കൂ",
]);

/** "one more", "another", "ek aur": add to the line instead of replacing the count. */
const ADD_CUES = new Set(["aur", "और", "more", "extra", "another", "additional", "mazhe", "koode", "inka", "innu", "innoru"]);

/** Glue that carries no meaning in an edit. */
const GLUE = new Set([
  "it", "to", "the", "a", "an", "please", "pls", "plz", "ji", "bhaiya", "bhai", "yaar", "do", "de", "dena", "dedo", "dijiye", "dijie",
  "add", "ab", "abhi", "now", "ko", "ka", "ki", "ke", "se", "sir", "of", "pack", "packet", "packs", "packets", "piece", "pieces", "pcs",
  "दो", "दे", "कृपया", "जी", "bhi", "also", "me", "i", "want", "chahiye", "venum", "venam", "kavali", "beku",
]);

/** Words that say "take it off the bill" besides the cue itself. */
const REMOVE_GLUE = new Set([
  "remove", "hatao", "hata", "hatado", "hatana", "hatana", "hatha", "do", "de", "dena", "mat", "nahi", "nhi", "nahin", "chahiye", "dont", "don't",
  "want", "skip", "chhod", "chhodo", "chhodna", "chod", "bina", "the", "it", "this", "that", "from", "order", "bill", "cart", "please", "pls",
  "ji", "bhaiya", "bhai", "ab", "abhi", "ko", "ka", "ki", "ke", "se", "ye", "yeh", "wo", "woh", "ek", "i", "me", "not", "no", "delete", "cancel",
  "daliye", "dalo", "do", "not", "need", "a", "an",
  "हटाओ", "हटा", "दो", "छोड़ो", "छोड़", "नहीं", "चाहिए", "मत", "को", "का", "की", "के", "से",
]);

function prepare(text: string): string {
  let out = toAsciiDigits(text.toLowerCase()).replace(/[\u2018\u2019`]/g, "'");
  // "kar do" / "कर दो" are one verb, not the count 2.
  out = out.replace(/\b(kar|karo|kr)\s+(?:do|de|dijiye|dijie|dena|dedo)\b/g, " kar ");
  out = out.replace(/(कर|करो)\s*(?:दो|दे|दीजिए|दीजिये)/g, " कर ");
  out = out.replace(/\bkar\s*do\b/g, " kar ");
  return normalizeSpokenList(out)
    .replace(/[^\p{L}\p{N}\p{M}']+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function qtyOf(token: string): number | null {
  if (/^\d{1,3}$/.test(token)) {
    const value = Number(token);
    return value > 0 ? value : null;
  }
  const word = WORD_QTY[token];
  return word != null && token !== "do" ? word : null;
}

/** "2 kar do", "make it 2", "ek aur", "aur ek maggi". Null when the text is not a quantity edit. */
export function parseQtyEdit(text: string): QtyEdit | null {
  const tokens = prepare(text).split(" ").filter(Boolean);
  if (tokens.length === 0 || tokens.length > 8) return null;
  const qtys = tokens.map(qtyOf).filter((value): value is number => value != null);
  // "2 maggi aur 1 milk" is a list, not an edit.
  if (qtys.length > 1) return null;
  const hasSet = tokens.some((token) => SET_CUES.has(token));
  const hasAdd = tokens.some((token) => ADD_CUES.has(token));
  if (!hasSet && !hasAdd) return null;
  // "ek maggi aur add karo": the verb belongs to the add.
  const target = tokens
    .filter((token) => qtyOf(token) == null && !SET_CUES.has(token) && !ADD_CUES.has(token) && !GLUE.has(token))
    .join(" ");
  if (hasSet && !hasAdd) {
    // "bas" / "just" / "only" alone with a count and no verb are too loose: need the count.
    if (qtys.length !== 1) return null;
    return { kind: "set", qty: qtys[0]!, target };
  }
  // "aur" with nothing else is a conjunction, not "one more".
  if (qtys.length === 0 && target === "") return null;
  return { kind: "add", qty: qtys[0] ?? 1, target };
}

/**
 * "dudh hata do", "remove the soap", "milk aur soap skip": the product words to drop, one string per
 * product. An empty list means a removal with no product named ("hata do"). Null when this is not a removal.
 */
export function parseRemoveTargets(text: string): string[] | null {
  if (!isRemoveLineText(text)) return null;
  const tokens = prepare(text).split(" ").filter(Boolean);
  const groups: string[][] = [[]];
  for (const token of tokens) {
    if (token === "aur" || token === "and") {
      groups.push([]);
      continue;
    }
    if (REMOVE_GLUE.has(token) || qtyOf(token) != null) continue;
    groups[groups.length - 1]!.push(token);
  }
  return groups.map((group) => group.join(" ")).filter(Boolean);
}
