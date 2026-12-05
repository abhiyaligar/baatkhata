/**
 * Deterministic Indic script to Latin transliteration (Devanagari, Telugu, Kannada,
 * Malayalam, Tamil) plus a phonetic key for brand matching. No model, no network.
 *
 * Output is a rough phonetic spelling, not a dictionary romanisation. It exists so a
 * native-script brand ("ಪಾರ್ಲೆ ಜಿ", "மேகி", "మాగి", "മാഗി") can be compared with Latin aliases
 * ("parle g", "maggi") by sound when the catalogue has no native-script alias yet.
 */

const INDIC_RE = /[\u0900-\u097F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F]/;

export function hasIndicScript(text: string): boolean {
  return INDIC_RE.test(text);
}

/** Devanagari, Telugu, Kannada and Malayalam share one layout, offset from the block start. */
const BRAHMIC_BASES = [0x0900, 0x0c00, 0x0c80, 0x0d00];

const VOWELS: Record<number, string> = {
  0x05: "a", 0x06: "aa", 0x07: "i", 0x08: "ee", 0x09: "u", 0x0a: "oo", 0x0b: "ru", 0x0c: "lu",
  0x0d: "e", 0x0e: "e", 0x0f: "ee", 0x10: "ai", 0x11: "o", 0x12: "o", 0x13: "oo", 0x14: "au",
};

const CONSONANTS: Record<number, string> = {
  0x15: "k", 0x16: "kh", 0x17: "g", 0x18: "gh", 0x19: "ng", 0x1a: "ch", 0x1b: "chh", 0x1c: "j", 0x1d: "jh", 0x1e: "ny",
  0x1f: "t", 0x20: "th", 0x21: "d", 0x22: "dh", 0x23: "n", 0x24: "t", 0x25: "th", 0x26: "d", 0x27: "dh", 0x28: "n",
  0x29: "n", 0x2a: "p", 0x2b: "ph", 0x2c: "b", 0x2d: "bh", 0x2e: "m", 0x2f: "y", 0x30: "r", 0x31: "r", 0x32: "l",
  0x33: "l", 0x34: "zh", 0x35: "v", 0x36: "sh", 0x37: "sh", 0x38: "s", 0x39: "h",
};

const MATRAS: Record<number, string> = {
  0x3e: "aa", 0x3f: "i", 0x40: "ee", 0x41: "u", 0x42: "oo", 0x43: "ru", 0x45: "e", 0x46: "e", 0x47: "ee", 0x48: "ai",
  0x49: "o", 0x4a: "o", 0x4b: "oo", 0x4c: "au",
};

const VIRAMA_OFFSET = 0x4d;

const MALAYALAM_CHILLU: Record<number, string> = {
  0x0d7a: "n", 0x0d7b: "n", 0x0d7c: "r", 0x0d7d: "l", 0x0d7e: "l", 0x0d7f: "k",
};

const TAMIL_VOWELS: Record<number, string> = {
  0x0b85: "a", 0x0b86: "aa", 0x0b87: "i", 0x0b88: "ee", 0x0b89: "u", 0x0b8a: "oo", 0x0b8e: "e", 0x0b8f: "ee",
  0x0b90: "ai", 0x0b92: "o", 0x0b93: "oo", 0x0b94: "au",
};

const TAMIL_CONSONANTS: Record<number, string> = {
  0x0b95: "k", 0x0b99: "ng", 0x0b9a: "ch", 0x0b9c: "j", 0x0b9e: "ny", 0x0b9f: "t", 0x0ba3: "n", 0x0ba4: "t",
  0x0ba8: "n", 0x0ba9: "n", 0x0baa: "p", 0x0bae: "m", 0x0baf: "y", 0x0bb0: "r", 0x0bb1: "r", 0x0bb2: "l",
  0x0bb3: "l", 0x0bb4: "zh", 0x0bb5: "v", 0x0bb6: "sh", 0x0bb7: "sh", 0x0bb8: "s", 0x0bb9: "h",
};

const TAMIL_MATRAS: Record<number, string> = {
  0x0bbe: "aa", 0x0bbf: "i", 0x0bc0: "ee", 0x0bc1: "u", 0x0bc2: "oo", 0x0bc6: "e", 0x0bc7: "ee", 0x0bc8: "ai",
  0x0bca: "o", 0x0bcb: "oo", 0x0bcc: "au",
};

const TAMIL_VIRAMA = 0x0bcd;

type Piece = { consonant: string } | { text: string } | { virama: true } | { matra: string };

function brahmicOffset(code: number): { offset: number } | null {
  for (const base of BRAHMIC_BASES) {
    if (code >= base && code < base + 0x80) return { offset: code - base };
  }
  return null;
}

function classify(code: number): Piece | null {
  const chillu = MALAYALAM_CHILLU[code];
  if (chillu) return { text: chillu };
  if (code >= 0x0b80 && code < 0x0c00) {
    if (TAMIL_VOWELS[code]) return { text: TAMIL_VOWELS[code]! };
    if (TAMIL_CONSONANTS[code]) return { consonant: TAMIL_CONSONANTS[code]! };
    if (TAMIL_MATRAS[code]) return { matra: TAMIL_MATRAS[code]! };
    if (code === TAMIL_VIRAMA) return { virama: true };
    if (code === 0x0b82) return { text: "m" };
    return null;
  }
  const hit = brahmicOffset(code);
  if (!hit) return null;
  const { offset } = hit;
  if (VOWELS[offset]) return { text: VOWELS[offset]! };
  if (CONSONANTS[offset]) return { consonant: CONSONANTS[offset]! };
  if (MATRAS[offset]) return { matra: MATRAS[offset]! };
  if (offset === VIRAMA_OFFSET) return { virama: true };
  if (offset === 0x01 || offset === 0x02) return { text: "n" };
  if (offset === 0x03) return { text: "h" };
  return null;
}

/** Transliterate every Indic-script run in `text` to lowercase Latin. Other characters pass through. */
export function transliterateIndic(text: string): string {
  const chars = Array.from(text.normalize("NFC"));
  let out = "";
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i]!;
    const piece = classify(char.codePointAt(0)!);
    if (!piece) {
      // Zero-width joiners and nukta carry no sound; everything else is kept as is.
      if (!/[\u200c\u200d\u093c]/.test(char)) out += char;
      continue;
    }
    if ("consonant" in piece) {
      const nextCode = chars[i + 1]?.codePointAt(0);
      const next = nextCode == null ? null : classify(nextCode);
      if (next && "matra" in next) {
        out += piece.consonant + next.matra;
        i += 1;
      } else if (next && "virama" in next) {
        out += piece.consonant;
        i += 1;
      } else {
        out += `${piece.consonant}a`;
      }
      continue;
    }
    if ("text" in piece) out += piece.text;
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Sound-alike key for a Latin string: vowels and h dropped, voiced/unvoiced and b/p, d/t, g/k pairs merged,
 * repeats collapsed. "maggi", "maagi", "meki" all give "mk"; "parle g" and "paarle ji" give "prlk".
 * A trailing standalone "ji" after another word is the letter G (Parle-G), not the polite suffix.
 */
export function phoneticKey(text: string): string {
  const tokens = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (tokens.length > 1 && /^j(?:i|ee)$/.test(tokens[tokens.length - 1]!)) tokens[tokens.length - 1] = "g";
  const merged = tokens.join("").replace(/ph/g, "p").replace(/sh/g, "s").replace(/ch/g, "s");
  let key = "";
  for (const letter of merged) {
    const mapped = PHONE_MAP[letter];
    if (mapped === undefined || mapped === "") continue;
    if (key[key.length - 1] !== mapped) key += mapped;
  }
  return key;
}

const PHONE_MAP: Record<string, string> = {
  a: "", e: "", i: "", o: "", u: "", y: "", h: "",
  b: "p", p: "p", f: "p",
  c: "k", k: "k", g: "k", q: "k", x: "k",
  d: "t", t: "t",
  j: "j", z: "j",
  s: "s",
  v: "v", w: "v",
  l: "l", m: "m", n: "n", r: "r",
};
