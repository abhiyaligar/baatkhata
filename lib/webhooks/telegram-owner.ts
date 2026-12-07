import { timingSafeEqual } from "node:crypto";
import type { MediaFile } from "../agent/read";
import { OWNER_TOKEN_GAP } from "../channels";
import { ownerBotTokenValue, ownerWebhookSecret } from "../telegram-config-values";
import {
  audioDocument,
  downloadTelegramFile,
  imageDocument,
  largestPhoto,
  trimOrNull,
  type TelegramFile,
  type TelegramPhoto,
} from "./telegram";

/** Telegram caps a message at 4096 characters. Stay under it. */
export const OWNER_TG_MAX_TEXT = 4000;

type OwnerTgMessage = {
  message_id?: number;
  chat?: { id?: number | string; type?: string };
  text?: string;
  caption?: string;
  voice?: TelegramFile;
  audio?: TelegramFile;
  photo?: TelegramPhoto[];
  document?: TelegramFile;
};

type OwnerTgUpdate = {
  update_id?: number;
  message?: OwnerTgMessage;
  callback_query?: {
    id?: string;
    data?: string;
    message?: OwnerTgMessage;
  };
};

export type OwnerTgEvent =
  | {
      kind: "message";
      updateId: number | null;
      chatId: string;
      messageId: number | null;
      text: string | null;
      voice: { fileId: string; mime: string } | null;
      photo: { fileId: string; mime: string; name: string } | null;
      /** A non-image, non-audio file (csv, xlsx, pdf...). `size` is Telegram's declared byte count when known. */
      document: { fileId: string; mime: string; name: string; size: number | null } | null;
    }
  | {
      kind: "callback";
      updateId: number | null;
      chatId: string;
      callbackId: string;
      data: string;
      messageId: number | null;
    };

/** The secret is required for this bot. A missing or different header is rejected. Constant time compare. */
export function ownerTelegramSecretOk(headerValue: string | null): boolean {
  const expected = ownerWebhookSecret();
  if (!expected || !headerValue) return false;
  const a = Buffer.from(headerValue);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Parse one update. Returns null for anything that is not a private-chat message or button tap. */
export function describeOwnerTelegramUpdate(body: unknown): OwnerTgEvent | null {
  if (!body || typeof body !== "object") return null;
  const update = body as OwnerTgUpdate;
  const updateId = typeof update.update_id === "number" ? update.update_id : null;

  if (update.callback_query) {
    const cb = update.callback_query;
    const chat = cb.message?.chat;
    if (!cb.id || typeof cb.data !== "string" || chat?.id == null || chat.type !== "private") return null;
    return {
      kind: "callback",
      updateId,
      chatId: String(chat.id),
      callbackId: cb.id,
      data: cb.data,
      messageId: typeof cb.message?.message_id === "number" ? cb.message.message_id : null,
    };
  }

  const message = update.message;
  if (!message || message.chat?.id == null || message.chat.type !== "private") return null;
  const chatId = String(message.chat.id);
  const messageId = typeof message.message_id === "number" ? message.message_id : null;
  const photo = largestPhoto(message.photo) ?? imageDocument(message.document);
  const voice = message.voice ?? message.audio ?? audioDocument(message.document);
  const caption = trimOrNull(message.caption);
  const text = trimOrNull(message.text);

  if (photo) {
    const withMeta = photo as TelegramFile;
    return {
      kind: "message",
      updateId,
      chatId,
      messageId,
      text: caption,
      voice: null,
      photo: { fileId: photo.file_id, mime: withMeta.mime_type || "image/jpeg", name: withMeta.file_name || "photo.jpg" },
      document: null,
    };
  }
  if (voice) {
    return {
      kind: "message",
      updateId,
      chatId,
      messageId,
      text: null,
      voice: { fileId: voice.file_id, mime: voice.mime_type || "audio/ogg" },
      photo: null,
      document: null,
    };
  }
  const doc = message.document;
  if (doc?.file_id) {
    return {
      kind: "message",
      updateId,
      chatId,
      messageId,
      text: caption,
      voice: null,
      photo: null,
      document: {
        fileId: doc.file_id,
        mime: doc.mime_type || "application/octet-stream",
        name: doc.file_name || "file",
        size: typeof doc.file_size === "number" ? doc.file_size : null,
      },
    };
  }
  if (!text) return null;
  return { kind: "message", updateId, chatId, messageId, text, voice: null, photo: null, document: null };
}

export function ownerBotToken(): string {
  const token = ownerBotTokenValue();
  if (!token) throw new Error(OWNER_TOKEN_GAP);
  return token;
}

export function downloadOwnerTelegramFile(fileId: string, mime: string, filename: string): Promise<MediaFile> {
  return downloadTelegramFile(fileId, mime, filename, ownerBotToken());
}

/** Split on paragraph, line, then space boundaries so no chunk passes the Telegram limit. */
export function splitTelegramText(text: string, max = OWNER_TG_MAX_TEXT): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n\n", max);
    if (cut < max / 2) cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) cut = rest.lastIndexOf(" ", max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export type InlineKeyboard = Array<Array<{ text: string; callback_data: string }>>;

async function call(method: string, payload: Record<string, unknown>): Promise<{ ok: boolean; result?: unknown }> {
  const token = ownerBotToken();
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = (await response.json().catch(() => null)) as { ok?: boolean; result?: unknown } | null;
  if (!response.ok || body?.ok === false) {
    // The provider body can carry details. It is not forwarded anywhere.
    throw new Error(`Telegram ${method} was not accepted.`);
  }
  return { ok: true, result: body?.result };
}

/** Sends one or more messages. The keyboard goes on the last chunk. Returns the last message id. */
export async function sendOwnerMessage(chatId: string, text: string, keyboard?: InlineKeyboard): Promise<number | null> {
  const chunks = splitTelegramText(text || " ");
  let lastId: number | null = null;
  for (let i = 0; i < chunks.length; i += 1) {
    const payload: Record<string, unknown> = { chat_id: chatId, text: chunks[i] };
    if (keyboard && i === chunks.length - 1) payload.reply_markup = { inline_keyboard: keyboard };
    const res = await call("sendMessage", payload);
    const id = (res.result as { message_id?: number } | undefined)?.message_id;
    if (typeof id === "number") lastId = id;
  }
  return lastId;
}

/** Telegram lets a bot upload up to 50 MB with sendDocument. */
export const OWNER_TG_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
/** getFile only serves files up to 20 MB. */
export const OWNER_TG_MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

/** Uploads one file to the chat. Throws a generic error on any failure, never the provider body or the token. */
export async function sendOwnerDocument(chatId: string, filename: string, bytes: Buffer, caption?: string): Promise<void> {
  if (bytes.length === 0 || bytes.length > OWNER_TG_MAX_UPLOAD_BYTES) throw new Error("Telegram sendDocument was not accepted.");
  const token = ownerBotToken();
  const form = new FormData();
  form.append("chat_id", chatId);
  if (caption) form.append("caption", caption.slice(0, 1000));
  form.append("document", new Blob([new Uint8Array(bytes)]), filename);
  const response = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: "POST", body: form });
  const body = (await response.json().catch(() => null)) as { ok?: boolean } | null;
  if (!response.ok || body?.ok === false) throw new Error("Telegram sendDocument was not accepted.");
}

/** Edits the text of a message the bot sent (used for the live status line). */
export async function editOwnerMessage(chatId: string, messageId: number, text: string): Promise<void> {
  await call("editMessageText", { chat_id: chatId, message_id: messageId, text: text.slice(0, OWNER_TG_MAX_TEXT) });
}

export async function sendOwnerTyping(chatId: string): Promise<void> {
  await call("sendChatAction", { chat_id: chatId, action: "typing" });
}

export async function answerOwnerCallback(callbackId: string, text?: string): Promise<void> {
  await call("answerCallbackQuery", { callback_query_id: callbackId, ...(text ? { text: text.slice(0, 190) } : {}) });
}

export async function deleteOwnerMessage(chatId: string, messageId: number): Promise<void> {
  await call("deleteMessage", { chat_id: chatId, message_id: messageId });
}

export async function clearOwnerKeyboard(chatId: string, messageId: number): Promise<void> {
  await call("editMessageReplyMarkup", {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: { inline_keyboard: [] },
  });
}
