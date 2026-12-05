/**
 * Which language the Counter should answer a customer in.
 * Pure and deterministic: script first, then marker words. Digits, product
 * names and bare "no", "ok", "bill" never decide the language.
 */
import { isLanguageId, type LanguageId } from "./languages";

export type MessageLanguage = "kn" | "hi" | "kanglish" | "hinglish" | "en";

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

const HINGLISH_WORDS = [
  "hai", "hain", "chahiye", "chahie", "aur", "nahi", "nahin", "dena", "dedo", "kuch", "kitna", "kitne", "bhi",
  "bhej", "bhejo", "karo", "kar", "mujhe", "hame", "humein", "aapko", "theek", "haan", "bas", "banao", "banaun",
  "de", "ek", "do", "teen", "char", "paanch", "wala", "mein", "ka", "ki", "ke", "ko", "se",
];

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

export function detectMessageLanguage(text: string): MessageLanguageResult {
  const source = String(text ?? "");
  const kannada = (source.match(/\p{Script=Kannada}/gu) ?? []).length;
  const devanagari = (source.match(/\p{Script=Devanagari}/gu) ?? []).length;
  if (kannada >= 2 && kannada >= devanagari) return { language: "kn", confident: true };
  if (devanagari >= 2) return { language: "hi", confident: true };

  const tokens = words(source);
  if (tokens.length === 0) return { language: null, confident: false };

  const knAll = score(tokens, KANGLISH_WORDS, AMBIGUOUS);
  const knStrong = score(tokens, KANGLISH_WORDS, new Set([...AMBIGUOUS, ...KANGLISH_WEAK]));
  const kn = knStrong > 0 || knAll >= 2 ? knAll : 0;
  const hi = score(tokens, HINGLISH_WORDS, AMBIGUOUS);
  const en = score(tokens, ENGLISH_WORDS, NEUTRAL);

  if (kn > 0 && kn >= hi && kn >= en) return { language: "kanglish", confident: true };
  if (hi > 0 && hi > kn && hi >= en) return { language: "hinglish", confident: true };
  if (en >= 1 && en > kn && en > hi) return { language: "en", confident: true };
  return { language: null, confident: false };
}

function supported(value: string | null | undefined): LanguageId | null {
  return value && isLanguageId(value) ? value : null;
}

/**
 * Latest confident message wins. Otherwise the most recent confident earlier
 * turn (newest first), then the saved default, then Hinglish.
 */
export function resolveReplyLanguage(input: {
  latest: string;
  recent?: string[];
  saved?: string | null;
}): LanguageId {
  const now = detectMessageLanguage(input.latest);
  if (now.confident && now.language) return now.language;
  for (const turn of input.recent ?? []) {
    const earlier = detectMessageLanguage(turn);
    if (earlier.confident && earlier.language) return earlier.language;
  }
  return supported(input.saved) ?? "hinglish";
}
