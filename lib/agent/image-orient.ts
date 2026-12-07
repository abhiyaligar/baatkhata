/**
 * Photo orientation for OCR. Phone photos of a list often arrive sideways: the EXIF tag says "rotate", or the
 * page was simply shot in portrait with the writing running bottom to top. OCR on a sideways page returns
 * garbage or, worse, nothing the reader can tell from a real list. Helpers here normalise EXIF, make
 * 90 / 180 / 270 degree copies, and score how much a text looks like words so the best orientation wins.
 * Everything fails soft: bytes sharp cannot decode come back unchanged.
 */
import type { MediaFile } from "./read";

type SharpFn = (input: Buffer) => {
  rotate: (angle?: number) => { jpeg: (options?: { quality?: number }) => { toBuffer: () => Promise<Buffer> } };
};

async function loadSharp(): Promise<SharpFn | null> {
  try {
    const mod = (await import("sharp")) as unknown as { default?: SharpFn };
    return (mod.default ?? (mod as unknown as SharpFn)) || null;
  } catch {
    return null;
  }
}

async function transform(file: MediaFile, angle: number | undefined): Promise<MediaFile> {
  const sharp = await loadSharp();
  if (!sharp) return file;
  try {
    // rotate() with no angle applies the EXIF orientation and clears the tag.
    const bytes = await sharp(file.bytes).rotate(angle).jpeg({ quality: 90 }).toBuffer();
    return { bytes, mime: "image/jpeg", filename: file.filename };
  } catch {
    return file;
  }
}

/** The image with its EXIF orientation applied. Undecodable bytes are returned as they came. */
export function normaliseOrientation(file: MediaFile): Promise<MediaFile> {
  return transform(file, undefined);
}

/** A copy turned clockwise by 90, 180 or 270 degrees. EXIF is applied first so the angle is from upright. */
export async function rotatedCopy(file: MediaFile, angle: 90 | 180 | 270): Promise<MediaFile | null> {
  const sharp = await loadSharp();
  if (!sharp) return null;
  try {
    const upright = await sharp(file.bytes).rotate().jpeg({ quality: 90 }).toBuffer();
    const bytes = await sharp(upright).rotate(angle).jpeg({ quality: 90 }).toBuffer();
    return { bytes, mime: "image/jpeg", filename: file.filename };
  } catch {
    return null;
  }
}

export type OcrQuality = { words: number; junk: number; score: number };

const VOWEL = /[aeiouyAEIOUY]/;
const SIZE_TOKEN = /^\d+(?:\.\d+)?(?:kg|g|gm|gms|ml|l|ltr|pcs|pc|pack|packs)$/i;

/**
 * How word-like an OCR text is. A "word" is three or more letters with a vowel and no run of five
 * consonants (any non-Latin letters count). Rotated pages read as strings like "ɹǝpuǝ xxk 8L" and score zero.
 */
export function ocrQuality(text: string): OcrQuality {
  let words = 0;
  let junk = 0;
  for (const token of text.split(/[^\p{L}\p{N}\p{M}]+/u)) {
    if (!token || SIZE_TOKEN.test(token)) continue;
    const letters = token.replace(/[^\p{L}\p{M}]/gu, "");
    if (letters.length < 3) continue;
    const latinOnly = /^[A-Za-z]+$/.test(letters);
    const mixedDigits = /\d/.test(token) && /\p{L}/u.test(token);
    const plausible = !mixedDigits && (!latinOnly || (VOWEL.test(letters) && !/[^aeiouyAEIOUY]{5,}/.test(letters)));
    if (plausible) words += 1;
    else junk += 1;
  }
  return { words, junk, score: words - junk };
}

/** True when the text has readable words and no more than a third of its tokens are junk. */
export function ocrLooksReadable(text: string): boolean {
  const quality = ocrQuality(text);
  return quality.words >= 1 && quality.junk * 2 <= quality.words;
}
