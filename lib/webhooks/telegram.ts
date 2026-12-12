import type { MediaFile } from "../agent/read";
import { missingBotEnv, providerFailureMessage } from "../channels";
import { loadTelegramConfig, userBotToken, userSecretMustBlock, userWebhookSecret } from "../telegram-config";

export type TelegramInbound = {
  remoteId: string;
  text: string | null;
  audio: MediaFile | null;
  image: MediaFile | null;
  messageId: number | null;
  isPrivate: boolean;
  /** A shared contact (the "Share my phone number" button). Null for every other message. */
  contact?: TelegramSharedContact | null;
};

/** `userId` is the Telegram user the number belongs to, `fromId` the sender. Login needs them equal. */
export type TelegramSharedContact = { phone: string; userId: string | null; fromId: string | null };

export type TelegramFile = { file_id: string; mime_type?: string; file_name?: string; file_size?: number };
export type TelegramPhoto = { file_id: string; file_size?: number; width?: number; height?: number };
type TelegramMessage = {
  message_id?: number;
  chat?: { id?: number | string; type?: string };
  text?: string;
  caption?: string;
  voice?: TelegramFile;
  audio?: TelegramFile;
  photo?: TelegramPhoto[];
  document?: TelegramFile;
  from?: { id?: number };
  contact?: { phone_number?: string; user_id?: number };
};

type TelegramUpdate = {
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
};

/**
 * Telegram re-sends an update until the webhook answers 2xx, and a voice note or photo takes long
 * enough (download, Whisper or OCR, extract, reply) to trip that retry. Each update_id is claimed
 * once per process, so a re-delivery is acked without a second reply. Single instance on Render.
 */
const CLAIM_LIMIT = 1000;
const claimedUpdates = new Map<number, true>();

export function telegramUpdateId(body: unknown): number | null {
  const id = body && typeof body === "object" ? (body as { update_id?: unknown }).update_id : null;
  return typeof id === "number" && Number.isFinite(id) ? id : null;
}

/** True when this update was not seen before. Updates without an id are always processed. */
export function claimTelegramUpdate(updateId: number | null): boolean {
  if (updateId == null) return true;
  if (claimedUpdates.has(updateId)) return false;
  claimedUpdates.set(updateId, true);
  if (claimedUpdates.size > CLAIM_LIMIT) {
    const oldest = claimedUpdates.keys().next().value;
    if (oldest !== undefined) claimedUpdates.delete(oldest);
  }
  return true;
}

/** Let a failed update be processed again when Telegram re-sends it. */
export function releaseTelegramUpdate(updateId: number | null): void {
  if (updateId != null) claimedUpdates.delete(updateId);
}

export function resetTelegramClaims(): void {
  claimedUpdates.clear();
}

/** When a customer bot webhook secret is set, require the matching Telegram header. */
export function telegramSecretOk(headerValue: string | null): boolean {
  // Fail closed when a saved secret cannot be read or the saved settings could not be loaded.
  if (userSecretMustBlock()) return false;
  const expected = userWebhookSecret();
  if (!expected) return true;
  return Boolean(headerValue && headerValue === expected);
}

export function describeTelegramUpdate(body: unknown): {
  remoteId: string;
  messageId: number | null;
  isPrivate: boolean;
  text: string | null;
  voiceFileId: string | null;
  voiceMime: string | null;
  photoFileId: string | null;
  photoMime: string | null;
  photoName: string | null;
  contact?: TelegramSharedContact | null;
} | null {
  if (!body || typeof body !== "object") return null;
  const update = body as TelegramUpdate;
  const message = update.message ?? update.edited_message;
  const chatId = message?.chat?.id;
  if (chatId == null || !message) return null;

  const voice = message.voice ?? message.audio ?? audioDocument(message.document);
  const photo = largestPhoto(message.photo) ?? imageDocument(message.document);
  const text = trimOrNull(message.text);
  const messageId = typeof message.message_id === "number" ? message.message_id : null;
  const isPrivate = message.chat?.type === "private";
  const caption = trimOrNull(message.caption);

  if (photo) {
    return {
      remoteId: String(chatId),
      messageId,
      isPrivate,
      // Keep captions with photos (Counter/WhatsApp parity for captioned lists).
      text: caption,
      voiceFileId: null,
      voiceMime: null,
      photoFileId: photo.file_id,
      photoMime: photo.mime_type || "image/jpeg",
      photoName: photo.file_name || "photo.jpg",
    };
  }
  if (voice) {
    return {
      remoteId: String(chatId),
      messageId,
      isPrivate,
      text: null,
      voiceFileId: voice.file_id,
      voiceMime: voice.mime_type || "audio/ogg",
      photoFileId: null,
      photoMime: null,
      photoName: null,
    };
  }
  const shared = message.contact;
  if (shared && typeof shared.phone_number === "string" && shared.phone_number.trim()) {
    return {
      remoteId: String(chatId),
      messageId,
      isPrivate,
      text: null,
      voiceFileId: null,
      voiceMime: null,
      photoFileId: null,
      photoMime: null,
      photoName: null,
      contact: {
        phone: shared.phone_number.trim(),
        userId: typeof shared.user_id === "number" ? String(shared.user_id) : null,
        fromId: typeof message.from?.id === "number" ? String(message.from.id) : null,
      },
    };
  }
  if (!text && !caption) return null;
  return {
    remoteId: String(chatId),
    messageId,
    isPrivate,
    text: text ?? caption,
    voiceFileId: null,
    voiceMime: null,
    photoFileId: null,
    photoMime: null,
    photoName: null,
  };
}

export async function loadTelegramInbound(body: unknown): Promise<TelegramInbound | null> {
  const described = describeTelegramUpdate(body);
  if (!described) return null;
  if (described.voiceFileId) {
    const audio = await downloadTelegramFile(
      described.voiceFileId,
      described.voiceMime || "audio/ogg",
      "voice.ogg",
    );
    return { remoteId: described.remoteId, text: null, audio, image: null, messageId: described.messageId, isPrivate: described.isPrivate };
  }
  if (described.photoFileId) {
    const image = await downloadTelegramFile(
      described.photoFileId,
      described.photoMime || "image/jpeg",
      described.photoName || "photo.jpg",
    );
    return { remoteId: described.remoteId, text: described.text, audio: null, image, messageId: described.messageId, isPrivate: described.isPrivate };
  }
  if (described.contact) {
    return { remoteId: described.remoteId, text: null, audio: null, image: null, messageId: described.messageId, isPrivate: described.isPrivate, contact: described.contact };
  }
  if (described.text) {
    return { remoteId: described.remoteId, text: described.text, audio: null, image: null, messageId: described.messageId, isPrivate: described.isPrivate };
  }
  return null;
}

/** `botToken` lets a second bot (the owner bot) reuse this helper. Omitted, it is the customer bot. */
export async function downloadTelegramFile(
  fileId: string,
  mime: string,
  filename: string,
  botToken?: string,
): Promise<MediaFile> {
  const token = await resolveToken(botToken);
  const metaRes = await fetch(`https://api.telegram.org/bot${token}/getFile`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_id: fileId }),
  });
  const meta = (await metaRes.json().catch(() => null)) as { ok?: boolean; result?: { file_path?: string } } | null;
  if (!metaRes.ok || !meta?.ok || !meta.result?.file_path) {
    throw new Error("Telegram did not return a downloadable file.");
  }
  const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${meta.result.file_path}`);
  if (!fileRes.ok) throw new Error("Telegram file download failed.");
  const bytes = Buffer.from(await fileRes.arrayBuffer());
  return { bytes, filename, mime };
}

export async function sendTelegramText(
  chatId: string,
  text: string,
  botToken?: string,
  replyMarkup?: Record<string, unknown>,
): Promise<void> {
  const token = await resolveToken(botToken);
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || (body && typeof body === "object" && (body as { ok?: boolean }).ok === false)) {
    throw new Error(providerFailureMessage("Telegram", body, "Telegram did not accept the reply."));
  }
}

/** Remove a message from a chat (used to take a typed password out of view). Customer bot unless `botToken` is given. */
export async function deleteTelegramMessage(chatId: string, messageId: number, botToken?: string): Promise<void> {
  const token = await resolveToken(botToken);
  const response = await fetch(`https://api.telegram.org/bot${token}/deleteMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, message_id: messageId }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || (body && typeof body === "object" && (body as { ok?: boolean }).ok === false)) {
    throw new Error("Telegram did not delete the message.");
  }
}

async function resolveToken(botToken?: string): Promise<string> {
  if (botToken) return botToken;
  await loadTelegramConfig();
  const gap = missingBotEnv("telegram");
  if (gap) throw new Error(gap);
  return userBotToken();
}

export function largestPhoto(photos: TelegramPhoto[] | undefined): (TelegramPhoto & { mime_type?: string; file_name?: string }) | null {
  if (!Array.isArray(photos) || photos.length === 0) return null;
  return photos.reduce((best, item) => ((item.file_size ?? 0) >= (best.file_size ?? 0) ? item : best));
}

export function audioDocument(doc: TelegramFile | undefined): TelegramFile | null {
  if (!doc?.file_id) return null;
  const mime = (doc.mime_type || "").toLowerCase();
  if (mime.startsWith("audio/") || mime.includes("ogg") || mime.includes("mpeg")) return doc;
  return null;
}

/** Uncompressed shopping-list photos often arrive as documents. */
export function imageDocument(doc: TelegramFile | undefined): TelegramFile | null {
  if (!doc?.file_id) return null;
  const mime = (doc.mime_type || "").toLowerCase();
  const name = (doc.file_name || "").toLowerCase();
  if (mime.startsWith("image/")) return doc;
  if (/\.(jpe?g|png|webp)$/.test(name)) {
    return { ...doc, mime_type: doc.mime_type || mimeFromName(name) };
  }
  return null;
}

function mimeFromName(name: string): string {
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

export function trimOrNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed : null;
}
