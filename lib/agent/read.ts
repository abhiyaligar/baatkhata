import { mkdir, copyFile, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { models, whisperChain } from "../config/models";
import { mediaModelCall } from "../config/timeouts";
import { failureReason, shouldTryNextModel } from "./chat-fallback";
import { normaliseOrientation, ocrLooksReadable, ocrQuality, rotatedCopy } from "./image-orient";
import { chat, extract, isSieOutage, SieAuthError, SieConfigError, SieRequestError } from "../sie";

export type UploadKind = "text" | "voice" | "image";

export type MediaFile = {
  bytes: Buffer;
  filename: string;
  mime: string;
};

export type ReadResult = {
  format: UploadKind;
  text: string;
  uploadPath: string | null;
};

export type UploadDirProbe = {
  ok: boolean;
  root: string;
  error?: string;
};

const AUDIO_FORMATS = new Set(["wav", "mp3", "ogg", "webm", "m4a", "flac", "mpeg", "mp4", "aac"]);
const IMAGE_FORMATS = new Set(["jpeg", "jpg", "png", "webp"]);
const UPLOAD_KINDS = ["voice", "image"] as const;

/**
 * Whisper treats params.instruction as prior transcript context (prompt_ids),
 * not as a command. Seed it with kirana / Kannada / Tamil list words so noisy
 * phone notes land on Maggi / soap / biscuit instead of gibberish.
 */
export const WHISPER_LIST_PROMPT = [
  "Shopping list note.",
  "Maggi 12 wala box, 2 colgate lal, atta 5kg, toothbrush, lux soap, sunflower oil.",
  "onda lux soap maata onda sunflower yanni.",
  "ಒಂದು ಲಕ್ಸ್ ಸೋಪ್ ಮತ್ತು ಒಂದು ಸನ್‌ಫ್ಲವರ್ ಎಣ್ಣೆ.",
  "oru biscuit appuram toothbrush.",
  "இரண்டு பிஸ்கட் மற்றும் ஒரு டூத் பிரஷ்.",
  "nange eradu lux soap matte onda sunflower yenni beku.",
].join(" ");

export function uploadRoot(): string {
  return process.env.UPLOAD_DIR?.trim() || "/var/data/uploads";
}

/**
 * Create the upload root + voice/image dirs and prove the mount is writable.
 * Used at boot (fixtures), on save, and by /api/health so a missing disk fails the check.
 */
export async function ensureUploadDir(): Promise<UploadDirProbe> {
  const root = uploadRoot();
  try {
    await mkdir(root, { recursive: true });
    for (const kind of UPLOAD_KINDS) {
      await mkdir(path.join(root, kind), { recursive: true });
    }
    const probe = path.join(root, `.write-ok-${process.pid}`);
    await writeFile(probe, `${Date.now()}\n`);
    await unlink(probe);
    return { ok: true, root };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, root, error: message };
  }
}

/** Copy fixtures into UPLOAD_DIR when they are not already there. Boot-safe and idempotent. */
export async function ensureUploadFixtures(): Promise<void> {
  const probe = await ensureUploadDir();
  if (!probe.ok) {
    throw new Error(`UPLOAD_DIR is not writable at ${probe.root}: ${probe.error ?? "unknown"}`);
  }
  const root = probe.root;
  const fixtures = path.join(process.cwd(), "fixtures");
  let names: string[] = [];
  try {
    names = await readdir(fixtures);
  } catch {
    return;
  }
  for (const name of names) {
    const src = path.join(fixtures, name);
    const info = await stat(src).catch(() => null);
    if (!info?.isFile()) continue;
    const dest = path.join(root, name);
    const existing = await stat(dest).catch(() => null);
    if (existing) continue;
    await copyFile(src, dest);
  }
}

export async function readInbound(input: {
  text?: string | null;
  audio?: MediaFile | null;
  image?: MediaFile | null;
}): Promise<ReadResult> {
  const text = input.text?.trim() ? input.text.trim() : null;
  const audio = input.audio ?? null;
  const image = input.image ?? null;
  // Counter web sends exactly one modality. Bot channels may attach a caption with a photo.
  if (audio && (text || image)) {
    throw new ReadInputError("Send exactly one of text, audio, or image.");
  }
  if (!text && !audio && !image) {
    throw new ReadInputError("Send exactly one of text, audio, or image.");
  }
  if (text && !image) {
    return { format: "text", text, uploadPath: null };
  }
  if (audio) {
    const saved = await saveUpload("voice", audio);
    try {
      const transcript = await transcribe(audio);
      return { format: "voice", text: transcript.trim(), uploadPath: saved };
    } catch (err) {
      rethrowUnlessOutage(err);
      throw new MediaReadError("voice", saved);
    }
  }
  const saved = await saveUpload("image", image as MediaFile);
  try {
    const ocr = (await readPhoto(image as MediaFile)).trim();
    const combined = [text, ocr].filter(Boolean).join("\n").trim();
    if (!combined) throw new MediaReadError("image", saved);
    return { format: "image", text: combined, uploadPath: saved };
  } catch (err) {
    if (err instanceof MediaReadError) throw err;
    // Caption-only fallback when OCR is down keeps Telegram/WhatsApp lists moving.
    if (text) return { format: "image", text, uploadPath: saved };
    rethrowUnlessOutage(err);
    throw new MediaReadError("image", saved);
  }
}

export type MediaPreview = {
  format: "voice" | "image";
  /** Transcript or OCR text the shopper can correct before any bill is built. */
  text: string;
};

/** Shape the text shown for correction. Empty reads are an error, never a blank draft. */
export function buildMediaPreview(format: "voice" | "image", raw: string): MediaPreview {
  const text = raw.trim();
  if (!text) {
    throw new ReadInputError(
      format === "voice"
        ? "We could not hear any items in that voice note. Try again or type the list."
        : "We could not read any items in that photo. Try again or type the list.",
    );
  }
  return { format, text };
}

/**
 * Read a voice note or photo to text only. Nothing is saved, matched, priced, or ordered.
 * The shopper edits the text, then sends it as a normal text message.
 */
export async function previewMedia(input: {
  audio?: MediaFile | null;
  image?: MediaFile | null;
}): Promise<MediaPreview> {
  const audio = input.audio ?? null;
  const image = input.image ?? null;
  if ((audio ? 1 : 0) + (image ? 1 : 0) !== 1) {
    throw new ReadInputError("Send exactly one of audio or image.");
  }
  const file = (audio ?? image) as MediaFile;
  const format = audio ? "voice" : "image";
  if (file.bytes.length === 0) throw new ReadInputError(`The ${format} file is empty.`);
  if (file.bytes.length > 15 * 1024 * 1024) throw new ReadInputError(`The ${format} file is larger than 15 MB.`);
  try {
    const raw = audio ? await transcribe(audio) : await readPhoto(image as MediaFile);
    return buildMediaPreview(format, raw);
  } catch (err) {
    if (err instanceof ReadInputError) throw err;
    rethrowUnlessOutage(err);
    throw new MediaReadError(format, "");
  }
}

function rethrowUnlessOutage(err: unknown): void {
  if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
  if (err instanceof SieRequestError && err.status < 500 && err.status !== 429 && err.status !== 408) throw err;
  // Everything else becomes a MediaReadError for the user; keep the real cause in the server log.
  console.warn("Media read failed:", err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 200) : "unknown");
}

export class ReadInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReadInputError";
  }
}

/** The file is saved, and Whisper or OCR failed with a timeout or a server error. */
export class MediaReadError extends Error {
  format: "voice" | "image";
  uploadPath: string;
  constructor(format: "voice" | "image", uploadPath: string) {
    super("The shop could not read this message.");
    this.name = "MediaReadError";
    this.format = format;
    this.uploadPath = uploadPath;
  }
}

async function saveUpload(kind: "voice" | "image", file: MediaFile): Promise<string> {
  if (file.bytes.length === 0) {
    throw new ReadInputError(`The ${kind} file is empty.`);
  }
  if (file.bytes.length > 15 * 1024 * 1024) {
    throw new ReadInputError(`The ${kind} file is larger than 15 MB.`);
  }
  const probe = await ensureUploadDir();
  if (!probe.ok) {
    throw new ReadInputError(`Upload disk is not writable at ${probe.root}.`);
  }
  const root = probe.root;
  const base = safeName(file.filename);
  let relative = `${kind}/${base}`;
  let dest = path.join(root, relative);
  const existing = await stat(dest).catch(() => null);
  if (existing) {
    relative = `${kind}/${Date.now()}-${base}`;
    dest = path.join(root, relative);
  }
  // Atomic write: temp beside the final path, then rename onto the disk.
  const tmp = `${dest}.tmp-${process.pid}-${Date.now()}`;
  try {
    await writeFile(tmp, file.bytes);
    await rename(tmp, dest);
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
  return relative;
}

function safeName(name: string): string {
  const base = path.basename(name || "upload").replace(/[^a-zA-Z0-9._-]/g, "_");
  return (base || "upload").slice(0, 80);
}

function extension(file: MediaFile, allowed: Set<string>, fallback: string): string {
  const fromName = path.extname(file.filename).replace(".", "").toLowerCase();
  if (allowed.has(fromName)) return fromName === "jpg" ? "jpeg" : fromName === "mpeg" ? "mp3" : fromName;
  const mime = file.mime.toLowerCase();
  for (const format of allowed) {
    if (mime.includes(format)) return format === "jpg" ? "jpeg" : format === "mpeg" ? "mp3" : format;
  }
  return fallback;
}

/**
 * Runtime options the SIE Whisper adapter accepts (adapter.py _RUNTIME_OPTIONS). Any other key makes
 * the adapter raise "unsupported Whisper options", so `task` must never be sent.
 */
export const WHISPER_RUNTIME_OPTIONS: ReadonlySet<string> = new Set(["language", "temperature", "timestamp_granularities"]);

/** Keep `instruction` (prior-context prompt) plus only the runtime options Whisper supports. */
export function sanitizeWhisperParams(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (key === "instruction" || WHISPER_RUNTIME_OPTIONS.has(key)) out[key] = value;
  }
  return out;
}

/** Params for Whisper extract. instruction is prior-context vocab, not a command. `language` is optional. */
export function whisperExtractParams(hints: { language?: string } = {}): Record<string, unknown> {
  return sanitizeWhisperParams({
    instruction: WHISPER_LIST_PROMPT,
    language: hints.language,
  });
}

const reportedWhisperFailures = new Set<string>();

/** Test hook: forget which whisper failures were already logged. */
export function resetWhisperFailureReports(): void {
  reportedWhisperFailures.clear();
}

/** Log why a whisper model failed, once per model and status per process. No audio, no secrets. */
function logWhisperFailure(model: string, err: unknown, willFallBack: boolean): void {
  const status = err instanceof SieRequestError ? err.status : "n/a";
  const key = `${model}|${status}`;
  if (reportedWhisperFailures.has(key)) return;
  reportedWhisperFailures.add(key);
  const reason = err instanceof SieRequestError ? err.message.replace(/\s+/g, " ").slice(0, 160) : failureReason(err);
  console.warn(`[whisper] ${model} failed (status ${status}: ${reason})${willFallBack ? "; trying next model" : "; no more models"}`);
}

/** First error that is not MODEL_NOT_FOUND, else the last error. */
function reportedError(errors: unknown[]): Error {
  const real = errors.find((err) => !(err instanceof SieRequestError && /MODEL_NOT_FOUND/i.test(err.message)));
  const chosen = real ?? errors[errors.length - 1];
  return chosen instanceof Error ? chosen : new SieRequestError("Whisper failed.", 502);
}

export async function transcribe(file: MediaFile): Promise<string> {
  const format = extension(file, AUDIO_FORMATS, "wav");
  const item = { audio: { data: file.bytes.toString("base64"), format } };
  const params = sanitizeWhisperParams(whisperExtractParams());
  const modelsToTry = whisperChain.filter((id, index, all) => Boolean(id) && all.indexOf(id) === index);
  const errors: unknown[] = [];
  for (let index = 0; index < modelsToTry.length; index += 1) {
    const model = modelsToTry[index]!;
    const hasNext = index < modelsToTry.length - 1;
    try {
      const result = await extract(model, [item], params, mediaModelCall);
      const text = cleanTranscript(textFromExtract(result.items[0]));
      if (!text.trim()) {
        throw new SieRequestError("Whisper returned an empty transcript.", 502);
      }
      return text;
    } catch (err) {
      errors.push(err);
      // Model missing (any status carrying MODEL_NOT_FOUND), erroring or too slow: try the next whisper model.
      const next = hasNext && shouldTryNextModel(err);
      logWhisperFailure(model, err, next);
      if (next) continue;
      // A later model's MODEL_NOT_FOUND must not hide the real failure of an earlier model.
      throw reportedError(errors);
    }
  }
  throw reportedError(errors);
}

/**
 * Strip Whisper noise: leading spaces, stuffed repeats, and empty filler that
 * shows up on short noisy Kannada / Tamil phone notes.
 */
export function cleanTranscript(text: string): string {
  let out = text.replace(/\u0000/g, " ").replace(/\s+/g, " ").trim();
  if (!out) return "";
  // Collapse identical short phrases repeated 3+ times (classic Whisper loop).
  out = out.replace(/\b(.{2,40}?)(?:\s+\1){2,}\b/gi, "$1");
  out = out.replace(/^(?:thank you[.!]?\s*)+$/i, "");
  out = out.replace(/^(?:thanks for watching[.!]?\s*)+$/i, "");
  out = out.replace(/^(?:subscribe[.!]?\s*)+$/i, "");
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Raw OCR text of an image data URL with its line breaks kept (cleanOcrList would flatten a list into one line).
 * Used by the owner bot to tell a written stock note from a product pack. Throws on SIE trouble.
 */
export async function ocrImageText(dataUrl: string, options: { thorough?: boolean } = {}): Promise<string> {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(dataUrl);
  if (!match) return "";
  const file: MediaFile = { bytes: Buffer.from(match[2]!, "base64"), mime: match[1]!.toLowerCase(), filename: "photo" };
  return readPhotoRaw(file, options.thorough === true);
}

async function ocrOnce(file: MediaFile): Promise<string> {
  const format = extension(file, IMAGE_FORMATS, "jpeg");
  const result = await extract(
    models.ocr,
    [{ images: [{ data: file.bytes.toString("base64"), format }] }],
    undefined,
    mediaModelCall,
  );
  return textFromExtract(result.items[0]);
}

/**
 * Raw OCR text of a photo, line breaks kept. The EXIF turn is applied first. When the text does not look like
 * words (a page shot sideways reads as noise), the page is also read turned 90 and 270 degrees and the most
 * readable text wins. `thorough` tries every turn, used when the customer says the first read was wrong.
 * The chat model only reads what OCR could not, and is told not to guess.
 */
async function readPhotoRaw(file: MediaFile, thorough = false): Promise<string> {
  const upright = await normaliseOrientation(file);
  const first = await ocrOnce(upright);
  let best = looksEmpty(first) ? "" : first;
  let bestFile = upright;
  if (thorough || !ocrLooksReadable(best)) {
    const tryAngle = async (angle: 90 | 270 | 180): Promise<{ text: string; file: MediaFile } | null> => {
      const turned = await rotatedCopy(upright, angle);
      if (!turned) return null;
      try {
        const text = await ocrOnce(turned);
        return looksEmpty(text) ? null : { text, file: turned };
      } catch (err) {
        if (isSieOutage(err) || err instanceof SieRequestError) return null;
        throw err;
      }
    };
    const consider = (found: { text: string; file: MediaFile } | null) => {
      if (found && ocrQuality(found.text).score > ocrQuality(best).score) {
        best = found.text;
        bestFile = found.file;
      }
    };
    if (thorough) {
      // The turns are independent, so they run together and the re-read costs one OCR round trip, not three.
      for (const found of await Promise.all(([90, 270, 180] as const).map(tryAngle))) consider(found);
    } else {
      for (const angle of [90, 270, 180] as const) {
        if (ocrLooksReadable(best)) break;
        consider(await tryAngle(angle));
      }
    }
  }
  if (ocrLooksReadable(best)) return best;
  if (thorough) return "";
  const fallback = await ocrFallback(bestFile, extension(bestFile, IMAGE_FORMATS, "jpeg"));
  return !looksEmpty(fallback) && ocrLooksReadable(fallback) ? fallback : "";
}

async function readPhoto(file: MediaFile, thorough = false): Promise<string> {
  return cleanOcrList(await readPhotoRaw(file, thorough));
}

const STORED_MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

/**
 * Read a saved photo again (the customer said the first read was wrong). Tries every turn of the page and never
 * asks the chat model to guess. Returns "" when the file is gone or nothing readable is found.
 */
export async function rereadStoredPhoto(uploadPath: string): Promise<string> {
  const root = path.resolve(uploadRoot());
  const full = path.resolve(root, uploadPath);
  if (full !== root && !full.startsWith(root + path.sep)) return "";
  const ext = path.extname(full).slice(1).toLowerCase();
  const mime = STORED_MIME[ext];
  if (!mime) return "";
  let bytes: Buffer;
  try {
    bytes = await readFile(full);
  } catch {
    return "";
  }
  try {
    return (await readPhoto({ bytes, mime, filename: path.basename(full) }, true)).trim();
  } catch (err) {
    rethrowUnlessOutage(err);
    return "";
  }
}

/**
 * Turn OCR markdown / sparse line breaks into a single extractable shopping list.
 * Counter photos of handwritten chits often arrive one item per line.
 */
const OCR_HEADER = /^(?:list|shopping\s*list|items?|grocery|kirana|note|notes|chit)$/i;

const SIZE = String.raw`\d+(?:\.\d+)?\s?(?:kg|kgs|g|gm|gms|ml|l|ltr|litre|liter)`;
const QTY_UNIT = String.raw`(?:pack|packs|pkt|pkts|packet|packets|pcs|pc|pieces|piece|nos|no|bottle|bottles|btl|box|boxes|bag|bags|tin|tins|units?)`;
/** "Coca-Cola - 750ml - 10": the size and the count are separated by dashes. Drops the dash before the size. */
const DASH_BEFORE_SIZE = new RegExp(String.raw`\s[-\u2013\u2014:]\s*(?=${SIZE}\b)`, "i");
/** "name - 2", "name x 2", "name : 2 pack": a count after a separator. */
const TRAILING_SEP_QTY = new RegExp(String.raw`^(.*?\p{L}.*?)\s*(?:\s[-\u2013\u2014:]\s*|\s[x×]\s*|\s*[x×]\s)(\d{1,3})(?:\s?${QTY_UNIT})?\.?$`, "iu");
/** "Coca-Cola 750ml 10": a bare count right after a size token. */
const TRAILING_BARE_QTY = new RegExp(String.raw`^(.*?\p{L}.*?\b${SIZE})\s+(\d{1,3})\.?$`, "iu");

/**
 * Handwritten lists put the count last ("Coca-Cola - 750ml - 10", "Atta 5kg - 2 pack"). The rules read a
 * leading count as the buy count and a trailing number as a pack size, so a trailing count is moved to the
 * front: "10 Coca-Cola 750ml". A pack size in the name itself ("Maggi 12 pack") has no separator and stays.
 */
export function leadingQty(line: string): string {
  if (/^\d{1,3}\s+\p{L}/u.test(line)) return line;
  const spaced = line.replace(DASH_BEFORE_SIZE, " ");
  const match = TRAILING_SEP_QTY.exec(spaced) ?? TRAILING_BARE_QTY.exec(spaced);
  if (!match) return spaced === line ? line : spaced.replace(/\s+/g, " ").trim();
  const name = match[1]!.replace(/\s*[-\u2013\u2014:]\s*$/, "").replace(/\s+/g, " ").trim();
  const qty = Number(match[2]);
  if (!name || qty < 1) return line;
  return `${qty} ${name}`;
}

export function cleanOcrList(text: string): string {
  if (!text.trim()) return "";
  const lines = text
    .replace(/\r\n/g, "\n")
    .replace(/```(?:\w+)?/g, " ")
    .split("\n")
    .map((line) => {
      let out = line.trim();
      out = out.replace(/^#{1,6}\s*/, "");
      out = out.replace(/^[-*•·]+\s*/, "");
      // "1. atta" / "2) biscuits" → keep the buy count, drop the markdown marker.
      out = out.replace(/^(\d+)[.)]\s+/, "$1 ");
      out = out.replace(/[*_`~]/g, "");
      return leadingQty(out.replace(/\s+/g, " ").trim());
    })
    .filter((line) => line.length > 0 && !looksEmpty(line) && !OCR_HEADER.test(line));
  if (lines.length === 0) return "";
  // One line → keep as-is. Several lines → comma list for extractOrder / heuristics.
  if (lines.length === 1) return lines[0]!;
  return lines.join(", ");
}

/** Handwritten Indic / Latin chits that come back empty use the chat model as image input. */
async function ocrFallback(file: MediaFile, format: string): Promise<string> {
  const mime = format === "png" ? "image/png" : format === "webp" ? "image/webp" : "image/jpeg";
  try {
    const completion = await chat({
      model: models.chat,
      temperature: 0,
      max_tokens: 800,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: [
                "Transcribe this handwritten shopping list exactly.",
                "The page may be rotated or upside down: turn it in your head and read it upright.",
                "Never guess, never complete, and never add products that are not written on the page.",
                "Copy each quantity (like 2, x3, 10 pack) next to its product on the same line.",
                "Keep Kannada, Tamil, Hindi, Hinglish, Kanglish, Tanglish, or any Latin mix as written.",
                "One product per line. Return only the words on the page.",
                "If the page has no words, return an empty string.",
              ].join(" "),
            },
            {
              type: "image_url",
              image_url: { url: `data:${mime};base64,${file.bytes.toString("base64")}` },
            },
          ],
        },
      ],
    }, mediaModelCall);
    return looksEmpty(completion.content) ? "" : completion.content.trim();
  } catch (err) {
    if (isSieOutage(err)) throw err;
    return "";
  }
}

export function textFromExtract(item: Record<string, unknown> | undefined): string {
  if (!item) return "";
  const data = item.data;
  if (typeof data === "string") return data;
  if (data && typeof data === "object") {
    const text = (data as { text?: unknown }).text;
    if (typeof text === "string" && text.trim()) return text;
  }
  const entities = Array.isArray(item.entities) ? item.entities : [];
  const parts = entities
    .map((entity) => {
      if (!entity || typeof entity !== "object") return "";
      const text = (entity as { text?: unknown }).text;
      return typeof text === "string" ? text : "";
    })
    .filter(Boolean);
  return parts.join("\n");
}

function looksEmpty(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 2) return true;
  return /^(empty|blank|unreadable|no text|nothing|i cannot|i can't|i can’t)/i.test(trimmed);
}
