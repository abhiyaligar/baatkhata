/**
 * Which language the Counter should answer a customer in.
 * Pure and deterministic: script first, then marker words. Digits, product
 * names and bare "no", "ok", "bill" never decide the language.
 */
import { isLanguageId, type LanguageId } from "./languages";
import { isBareAffirmative } from "./payment-choice";

export type MessageLanguage =
  | "kn" | "hi" | "ta" | "te" | "ml"
  | "kanglish" | "hinglish" | "tanglish" | "telgish" | "malayalish"
  | "en";

export type MessageLanguageResult = {
  language: MessageLanguage | null;
  confident: boolean;
};

const KANGLISH_WORDS = [
  "onda", "ondu", "ondhu", "eradu", "mooru", "moru", "naalku", "nalku", "aidu", "beku", "bekku", "bekagide",
  "haudu", "houdu", "sari", "swalpa", "kodi", "kodthira", "nanage", "nange", "aytu", "aaytu", "saaku",
  "innu", "enadru", "athava", "madi", "maadi", "madana", "matte", "mattu", "yaava", "hesru", "eshtu", "ide",
];

/** Kanglish words that are also common names or product words: one alone never decides the language. */
const KANGLISH_WEAK = new Set(["sari", "kodi", "madi", "ide", "matte", "madana", "innu"]);

/** Tamil in Latin script. "rendu" and "naalu" are shared with Telugu / Malayalam, so they appear on both lists and tie. */
const TANGLISH_WORDS = [
  "venum", "venumna", "venumaa", "vendum", "ondru", "irandu", "rendu", "moonu", "moondru", "naalu", "anju", "aindhu",
  "appuram", "aparam", "aprom", "sollunga", "tharuveengala", "vanakkam", "podhum", "pothum", "poodhum", "porum",
  "mudinjathu", "mudinjadhu", "mudinchudhu", "innoru", "irukku", "podunga", "poduga",
];

/** Telugu in Latin script. */
const TELGISH_WORDS = [
  "kavali", "kavala", "okati", "okka", "inko", "inka", "mariyu", "cheppandi", "isthara", "rendu", "moodu", "nalugu",
  "naalugu", "chalu", "saripoyindi", "aipoyindi", "veyyandi", "cheyyandi", "namaskaram", "pampandi", "raayandi",
];

/** Malayalam in Latin script. */
const MALAYALISH_WORDS = [
  "venam", "pinne", "koode", "onnu", "randu", "moonnu", "naalu", "anchu", "mathi", "mathiyayi", "mathiyaayi",
  "parayu", "tharamo", "ayakku", "cheyyu", "ningal", "njan", "namaskkaram", "venda",
];

/** Words that are also ordinary product or name words: one alone never decides the language. */
const SOUTH_WEAK = new Set(["mathi", "chalu", "porum", "inka", "ningal", "irukku", "venda", "naalu", "rendu"]);

const HINGLISH_WORDS = [
  "hai", "hain", "chahiye", "chahie", "aur", "nahi", "nahin", "dena", "dedo", "kuch", "kitna", "kitne", "bhi",
  "bhej", "bhejo", "karo", "kar", "mujhe", "hame", "humein", "aapko", "theek", "haan", "bas", "banao", "banaun",
  "de", "ek", "do", "teen", "char", "paanch", "wala", "mein", "ka", "ki", "ke", "ko", "se",
  "bhaiya", "bhaiyya", "bhai", "yaar", "chahiyo",
];

/** Two-word Hinglish phrases whose parts ("de", "do", "kar") are too short to count alone. */
const HINGLISH_PHRASES = /\b(?:de|dedo|kar|karo)\s+(?:do|dena|na)\b|\bdo\s+na\b|\bde\s+na\b|\bdedo\b/;

/** Short words shared with English or other languages: they never score. */
const AMBIGUOUS = new Set(["do", "de", "ek", "ka", "ki", "ke", "ko", "se", "char", "kar", "bas", "mein"]);

const ENGLISH_WORDS = [
  "please", "want", "need", "the", "and", "with", "thanks", "thank", "you", "hello", "hi", "send", "give", "add",
  "anything", "else", "also", "more", "order", "pack", "packet", "packets", "of", "for", "me", "can", "get", "i",
  "bill", "pay", "counter", "cancel", "total", "yes", "no", "ok", "okay", "is", "my", "a", "to",
];

/** Never evidence of language: they appear in every language of the shop. */
const NEUTRAL = new Set(["bill", "pay", "counter", "cancel", "total", "yes", "no", "ok", "okay", "order", "pack", "packet", "packets", "hi", "a"]);

function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]+/g) ?? []);
}

function score(tokens: string[], list: string[], skip: Set<string>): number {
  const set = new Set(list);
  let total = 0;
  for (const token of tokens) {
    if (skip.has(token)) continue;
    if (set.has(token)) total += 1;
  }
  return total;
}

/**
 * Question words that only one language's Latin spelling uses ("maggi ideya?", "lux soap evvalavu?").
 * A short stock or price question carries no other evidence, so each of these decides the language.
 * Bare "ide" counts only with a '?': on its own it is a weak Kannada word.
 */
const QUESTION_MARKERS: Record<string, MessageLanguage> = {
  ideya: "kanglish", idya: "kanglish", ideyaa: "kanglish", idyaa: "kanglish",
  evvalavu: "tanglish", evalavu: "tanglish", evlo: "tanglish", evvalo: "tanglish", irukka: "tanglish", iruka: "tanglish", irukkaa: "tanglish",
  entha: "telgish", enta: "telgish", unnaya: "telgish", unnaaya: "telgish", unda: "telgish",
  ethra: "malayalish", undo: "malayalish", undoo: "malayalish",
};

function questionMarkerLanguage(tokens: string[], source: string): MessageLanguage | null {
  const found = new Set<MessageLanguage>();
  for (const token of tokens) {
    const language = QUESTION_MARKERS[token];
    if (language) found.add(language);
  }
  if (found.size === 0 && tokens.includes("ide") && /[?\uff1f]/.test(source)) found.add("kanglish");
  return found.size === 1 ? [...found][0]! : null;
}

export function detectMessageLanguage(text: string): MessageLanguageResult {
  const source = String(text ?? "");
  // A bare "yes" ("haan", "sare", "ok") is said in every language of the shop and never decides it.
  if (isBareAffirmative(source)) return { language: null, confident: false };
  const kannada = (source.match(/\p{Script=Kannada}/gu) ?? []).length;
  const devanagari = (source.match(/\p{Script=Devanagari}/gu) ?? []).length;
  if (kannada >= 2 && kannada >= devanagari) return { language: "kn", confident: true };
  if (devanagari >= 2) return { language: "hi", confident: true };
  const tamil = (source.match(/\p{Script=Tamil}/gu) ?? []).length;
  const telugu = (source.match(/\p{Script=Telugu}/gu) ?? []).length;
  const malayalam = (source.match(/\p{Script=Malayalam}/gu) ?? []).length;
  const southScript = Math.max(tamil, telugu, malayalam);
  if (southScript >= 2) {
    const language = southScript === tamil ? "ta" : southScript === telugu ? "te" : "ml";
    return { language, confident: true };
  }

  const tokens = words(source);
  if (tokens.length === 0) return { language: null, confident: false };

  const marker = questionMarkerLanguage(tokens, source);
  if (marker) return { language: marker, confident: true };

  const knAll = score(tokens, KANGLISH_WORDS, AMBIGUOUS);
  const knStrong = score(tokens, KANGLISH_WORDS, new Set([...AMBIGUOUS, ...KANGLISH_WEAK]));
  const kn = knStrong > 0 || knAll >= 2 ? knAll : 0;
  const hi = score(tokens, HINGLISH_WORDS, AMBIGUOUS) + (HINGLISH_PHRASES.test(source.toLowerCase()) ? 1 : 0);
  const en = score(tokens, ENGLISH_WORDS, NEUTRAL);

  const south = (list: string[]): number => {
    const all = score(tokens, list, AMBIGUOUS);
    const strong = score(tokens, list, new Set([...AMBIGUOUS, ...SOUTH_WEAK]));
    return strong > 0 || all >= 2 ? all : 0;
  };
  const ta = south(TANGLISH_WORDS);
  const te = south(TELGISH_WORDS);
  const ml = south(MALAYALISH_WORDS);
  const topSouth = Math.max(ta, te, ml);
  // Two southern mixes tied on evidence (shared "rendu"): not confident, keep the last language.
  const southTied = topSouth > 0 && [ta, te, ml].filter((value) => value === topSouth).length > 1;

  if (southTied && topSouth >= kn && topSouth >= hi && topSouth >= en) return { language: null, confident: false };
  if (topSouth > 0 && topSouth > kn && topSouth > hi && topSouth >= en) {
    const language = topSouth === ta ? "tanglish" : topSouth === te ? "telgish" : "malayalish";
    return { language, confident: true };
  }
  if (kn > 0 && kn >= hi && kn >= en && kn >= topSouth) return { language: "kanglish", confident: true };
  if (hi > 0 && hi > kn && hi >= en && hi > topSouth) return { language: "hinglish", confident: true };
  if (en >= 1 && en > kn && en > hi && en > topSouth) return { language: "en", confident: true };
  return { language: null, confident: false };
}

function supported(value: string | null | undefined): LanguageId | null {
  return value && isLanguageId(value) ? value : null;
}

/**
 * A language the customer locked with "/language" wins. Otherwise the latest confident message wins. Otherwise the most recent confident earlier
 * turn (newest first), then the saved default, then Hinglish.
 */
export function resolveReplyLanguage(input: {
  latest: string;
  recent?: string[];
  saved?: string | null;
  /** Language chosen with "/language": wins over detection until the customer resets it. */
  locked?: string | null;
}): LanguageId {
  const lockedLanguage = supported(input.locked);
  if (lockedLanguage) return lockedLanguage;
  const now = detectMessageLanguage(input.latest);
  if (now.confident && now.language) return now.language;
  for (const turn of input.recent ?? []) {
    const earlier = detectMessageLanguage(turn);
    if (earlier.confident && earlier.language) return earlier.language;
  }
  return supported(input.saved) ?? "hinglish";
}
