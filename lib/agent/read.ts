import { mkdir, copyFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { models } from "../config/models";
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

const AUDIO_FORMATS = new Set(["wav", "mp3", "ogg", "webm", "m4a", "flac", "mpeg", "mp4", "aac"]);
const IMAGE_FORMATS = new Set(["jpeg", "jpg", "png", "webp"]);

export function uploadRoot(): string {
  return process.env.UPLOAD_DIR?.trim() || "/var/data/uploads";
}

/** Copy fixtures into UPLOAD_DIR when they are not already there. Boot-safe and idempotent. */
export async function ensureUploadFixtures(): Promise<void> {
  const root = uploadRoot();
  await mkdir(root, { recursive: true });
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
  const present = [text, audio, image].filter(Boolean).length;
  if (present !== 1) {
    throw new ReadInputError("Send exactly one of text, audio, or image.");
  }
  if (text) {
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
    const ocr = await readPhoto(image as MediaFile);
    return { format: "image", text: ocr.trim(), uploadPath: saved };
  } catch (err) {
    rethrowUnlessOutage(err);
    throw new MediaReadError("image", saved);
  }
}

function rethrowUnlessOutage(err: unknown): void {
  if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
  if (err instanceof SieRequestError && err.status < 500 && err.status !== 429 && err.status !== 408) throw err;
  if (!isSieOutage(err) && !(err instanceof SieRequestError)) throw err;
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
  const root = uploadRoot();
  const dir = path.join(root, kind);
  await mkdir(dir, { recursive: true });
  const base = safeName(file.filename);
  let relative = `${kind}/${base}`;
  let dest = path.join(root, relative);
  const existing = await stat(dest).catch(() => null);
  if (existing) {
    relative = `${kind}/${Date.now()}-${base}`;
    dest = path.join(root, relative);
  }
  await writeFile(dest, file.bytes);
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

async function transcribe(file: MediaFile): Promise<string> {
  const format = extension(file, AUDIO_FORMATS, "wav");
  // Multilingual large-v3; auto language detect keeps Kannada / Kanglish lists intact.
  const result = await extract(
    models.whisper,
    [{ audio: { data: file.bytes.toString("base64"), format } }],
    { task: "transcribe" },
  );
  const text = textFromExtract(result.items[0]);
  if (!text.trim()) {
    throw new SieRequestError("Whisper returned an empty transcript.", 502);
  }
  return text;
}

async function readPhoto(file: MediaFile): Promise<string> {
  const format = extension(file, IMAGE_FORMATS, "jpeg");
  const result = await extract(models.ocr, [
    { images: [{ data: file.bytes.toString("base64"), format }] },
  ]);
  const text = textFromExtract(result.items[0]);
  if (!looksEmpty(text)) return text;
  return ocrFallback(file, format);
}

/** Handwritten Devanagari that comes back empty uses the chat model as image input only. */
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
              text: "Transcribe this handwritten shopping note exactly. Keep Hindi or Hinglish. Return only the words on the page. If the page has no words, return an empty string.",
            },
            {
              type: "image_url",
              image_url: { url: `data:${mime};base64,${file.bytes.toString("base64")}` },
            },
          ],
        },
      ],
    });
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
    if (typeof text === "string") return text;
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
