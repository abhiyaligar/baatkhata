import { getPool } from "./db";
import { loadTelegramConfig } from "./telegram-config";
import { loadWhatsAppConfig } from "./whatsapp-config";
import type { BotChannel } from "./channels";
import { missingBotEnv } from "./channels";
import type { MediaFile } from "./agent/read";
import { resolveBotPeer } from "./chats";
import { peerReplyLanguage } from "./peer-language";
import { getShop, handleInbound, HttpError } from "./orders";
import { isLanguageCommandWord } from "./chat-language-command";
import { isLanguageId, type LanguageId } from "./languages";
import { templatesFor } from "./reply-templates";
import { handleTelegramCustomerInput } from "./telegram-customer-commands";
import { sendTelegramText } from "./webhooks/telegram";
import { sendWhatsAppText } from "./webhooks/whatsapp";

export type BotMessageInput = {
  channel: BotChannel;
  remoteId: string;
  text: string | null;
  audio: MediaFile | null;
  image: MediaFile | null;
  /** Owner/E2E simulate: run extract/match/pay without calling Telegram/WhatsApp send. */
  skipReply?: boolean;
  /** Telegram only: id of the inbound message (so a typed password can be deleted) and whether the chat is private. */
  messageId?: number | null;
  isPrivate?: boolean;
  /** Telegram only: a contact shared with the "Share my phone number" button. */
  contact?: { phone: string; userId: string | null; fromId: string | null } | null;
};

export { paymentMethodFromText } from "./payment-choice";

const OPEN_STATUSES = new Set([
  "needs_name",
  "needs_clarification",
  "confirming_done",
  "awaiting_payment_choice",
]);

const HELP_MESSAGE =
  "BaatKhata Counter ready hai. Shopping list bhejo — jaise Maggi 2 ya doodh 1L. Match ke baad Counter pe doge ya UPI choose karo. /help ya /cancel bhi chalega.";

/** Parse a Telegram-style slash command (`/start`, `/start@Bot`, `/cancel now`). */
export function parseBotCommand(text: string | null | undefined): { command: string; args: string } | null {
  if (!text) return null;
  const trimmed = text.trim();
  const match = /^\/([a-zA-Z0-9_]+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return null;
  return { command: match[1].toLowerCase(), args: (match[2] ?? "").trim() };
}

export async function processBotInbound(input: BotMessageInput): Promise<Record<string, unknown>> {
  await loadTelegramConfig();
  await loadWhatsAppConfig();
  const gap = missingBotEnv(input.channel);
  if (gap) throw new HttpError(503, gap);

  const command = parseBotCommand(input.text);

  // Telegram only: /new, /login, /logout and the login steps. Everything else falls through unchanged.
  if (input.channel === "telegram") {
    const handled = await handleTelegramCustomerInput(
      {
        remoteId: input.remoteId,
        text: input.text,
        hasMedia: Boolean(input.audio || input.image),
        messageId: input.messageId,
        isPrivate: input.isPrivate,
        contact: input.contact ?? null,
      },
      command ? command.command : null,
      (shopId, chatId, customerId) => findOpenPeerOrder(shopId, "telegram", chatId, customerId),
    );
    if (handled) return finalizeBotResult(input, handled);
  }

  // /language <name> on Telegram and WhatsApp: the customer row is the peer's, handleInbound answers it.
  if (command && isLanguageCommandWord(command.command) && !input.audio && !input.image) {
    const shop = await getShop(null);
    const shopId = String(shop.id);
    const peer = await resolveBotPeer({ shopId, channel: input.channel, remoteId: input.remoteId });
    const result = await handleInbound({
      shopId,
      text: input.text,
      audio: null,
      image: null,
      orderId: null,
      customerId: peer.customerId,
      chatThreadId: peer.chatThreadId,
    });
    return finalizeBotResult(input, result);
  }

  if (command && !input.audio && !input.image) {
    return handleBotCommand(input, command.command);
  }

  // Text alone, audio alone, image alone, or captioned image (text+image) are OK.
  if (input.audio && (input.text || input.image)) {
    throw new HttpError(400, "Send exactly one of text, audio, or image.");
  }
  if (!input.text && !input.audio && !input.image) {
    throw new HttpError(400, "Send exactly one of text, audio, or image.");
  }

  const shop = await getShop(null);
  const shopId = String(shop.id);
  const peer = await resolveBotPeer({
    shopId,
    channel: input.channel,
    remoteId: input.remoteId,
  });
  const open = await findOpenPeerOrder(shopId, input.channel, input.remoteId, peer.customerId, peer.chatThreadId);

  let result: Record<string, unknown>;
  if (open && OPEN_STATUSES.has(open.status)) {
    if (open.status === "confirming_done" && !input.text && !input.audio && !input.image) {
      result = {
        order_id: open.id,
        status: open.status,
        message: templatesFor(open.language).botConfirmingDone,
        blocked: false,
      };
    } else if (open.status === "awaiting_payment_choice" && !input.text && !input.audio && !input.image) {
      result = {
        order_id: open.id,
        status: open.status,
        message: templatesFor(open.language).botPayChoice,
        blocked: false,
      };
    } else {
      const base = {
        shopId,
        text: input.text,
        audio: input.audio,
        image: input.image,
        customerId: peer.customerId,
        chatThreadId: peer.chatThreadId,
        source: input.channel,
      };
      try {
        result = await handleInbound({ ...base, orderId: open.id });
      } catch (err) {
        // The remembered order vanished between lookup and use: start a new draft instead of failing.
        if (!(err instanceof HttpError) || err.status !== 404) throw err;
        result = await handleInbound({ ...base, orderId: null });
      }
    }
  } else {
    result = await handleInbound({
      shopId,
      text: input.text,
      audio: input.audio,
      image: input.image,
      orderId: null,
      customerId: peer.customerId,
      chatThreadId: peer.chatThreadId,
      source: input.channel,
    });
  }

  const orderId = typeof result.order_id === "string" ? result.order_id : null;
  if (orderId) {
    await tagPeerMessage(orderId, input.channel, input.remoteId).catch(() => undefined);
  }

  return finalizeBotResult(input, result);
}

async function handleBotCommand(
  input: BotMessageInput,
  command: string,
): Promise<Record<string, unknown>> {
  if (command === "start" || command === "help") {
    return finalizeBotResult(input, {
      command,
      status: "ok",
      message: HELP_MESSAGE,
      blocked: false,
    });
  }

  if (command === "cancel") {
    const shop = await getShop(null);
    const shopId = String(shop.id);
    const peer = await resolveBotPeer({
      shopId,
      channel: input.channel,
      remoteId: input.remoteId,
    });
    const open = await findOpenPeerOrder(shopId, input.channel, input.remoteId, peer.customerId);
    const t = templatesFor(open?.language ?? "hinglish");
    const closed = await closeOpenPeerOrders(shopId, input.channel, input.remoteId, peer.customerId);
    const message = closed.length > 0 ? t.botCancelDone(closed.length) : t.botCancelNone;
    return finalizeBotResult(input, {
      command: "cancel",
      status: "ok",
      message,
      blocked: false,
      cancelled_order_ids: closed,
    });
  }

  return finalizeBotResult(input, {
    command,
    status: "ok",
    message: `Unknown command /${command}. ${HELP_MESSAGE}`,
    blocked: false,
  });
}

async function finalizeBotResult(
  input: BotMessageInput,
  result: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  let reply = typeof result.message === "string" ? result.message : "";
  // A photo or voice note must never end in silence.
  if (!reply.trim() && (input.audio || input.image) && !input.skipReply) {
    reply = templatesFor(await peerReplyLanguage(input.channel, input.remoteId)).unreadable;
  }
  let replyError: string | null = null;
  if (reply && !input.skipReply) {
    try {
      await sendBotReply(input.channel, input.remoteId, reply, result.reply_markup as Record<string, unknown> | undefined);
    } catch (err) {
      // Soft-fail delivery after the Counter extract/match/pay path already succeeded,
      // so provider retries do not double-create the order.
      replyError = err instanceof Error ? err.message : "Bot reply failed.";
      console.warn(`Bot reply to ${input.channel} failed:`, replyError.slice(0, 200));
    }
  }

  return {
    ...result,
    channel: input.channel,
    remote_id: input.remoteId,
    ...(input.skipReply ? { reply_skipped: true } : {}),
    ...(replyError ? { reply_error: replyError } : {}),
  };
}

async function sendBotReply(
  channel: BotChannel,
  remoteId: string,
  text: string,
  replyMarkup?: Record<string, unknown>,
): Promise<void> {
  if (channel === "telegram") {
    if (replyMarkup) await sendTelegramText(remoteId, text, undefined, replyMarkup);
    else await sendTelegramText(remoteId, text);
    return;
  }
  await sendWhatsAppText(remoteId, text);
}

async function findOpenPeerOrder(
  shopId: string,
  channel: BotChannel,
  remoteId: string,
  customerId: string,
  chatThreadId: string | null = null,
): Promise<{ id: string; status: string; language: LanguageId } | null> {
  // An order tagged with this chat id can belong to another customer row (after /login) or another
  // thread. handleInbound would reject it with 404, so only orders in this peer's scope count.
  const byPeer = await getPool().query(
    `SELECT o.id, o.status, o.language
     FROM orders o
     WHERE o.shop_id = $1
       AND o.status = ANY($2::text[])
       AND EXISTS (
         SELECT 1 FROM messages m
         WHERE m.order_id = o.id
           AND m.payload->>'channel' = $3
           AND m.payload->>'remote_id' = $4
       )
       AND (o.customer_id IS NULL OR o.customer_id = $5)
       AND ($6::uuid IS NULL OR o.chat_thread_id IS NULL OR o.chat_thread_id = $6::uuid)
     ORDER BY o.created_at DESC
     LIMIT 1`,
    [shopId, [...OPEN_STATUSES], channel, remoteId, customerId, chatThreadId],
  );
  if (byPeer.rows.length > 0) {
    return openOrderFrom(byPeer.rows[0]);
  }

  const byCustomer = await getPool().query(
    `SELECT o.id, o.status, o.language
     FROM orders o
     WHERE o.shop_id = $1
       AND o.customer_id = $2
       AND o.status = ANY($3::text[])
       AND ($4::uuid IS NULL OR o.chat_thread_id IS NULL OR o.chat_thread_id = $4::uuid)
     ORDER BY o.created_at DESC
     LIMIT 1`,
    [shopId, customerId, [...OPEN_STATUSES], chatThreadId],
  );
  if (byCustomer.rows.length === 0) return null;
  return openOrderFrom(byCustomer.rows[0]);
}

function openOrderFrom(row: Record<string, unknown>): { id: string; status: string; language: LanguageId } {
  const language = typeof row.language === "string" && isLanguageId(row.language) ? row.language : "hinglish";
  return { id: String(row.id), status: String(row.status), language };
}

async function closeOpenPeerOrders(
  shopId: string,
  channel: BotChannel,
  remoteId: string,
  customerId: string,
): Promise<string[]> {
  const found = await getPool().query(
    `SELECT o.id
     FROM orders o
     WHERE o.shop_id = $1
       AND o.status = ANY($2::text[])
       AND (
         o.customer_id = $3
         OR EXISTS (
           SELECT 1 FROM messages m
           WHERE m.order_id = o.id
             AND m.payload->>'channel' = $4
             AND m.payload->>'remote_id' = $5
         )
       )`,
    [shopId, [...OPEN_STATUSES], customerId, channel, remoteId],
  );
  const ids = found.rows.map((row) => String(row.id));
  if (ids.length === 0) return [];
  await getPool().query(
    `UPDATE orders SET status = 'rejected'
     WHERE id = ANY($1::uuid[]) AND status = ANY($2::text[])`,
    [ids, [...OPEN_STATUSES]],
  );
  return ids;
}

async function tagPeerMessage(orderId: string, channel: BotChannel, remoteId: string): Promise<void> {
  await getPool().query(
    `UPDATE messages
     SET payload = COALESCE(payload, '{}'::jsonb) || $2::jsonb
     WHERE id = (
       SELECT id FROM messages
       WHERE order_id = $1 AND direction = 'in'
       ORDER BY created_at DESC
       LIMIT 1
     )`,
    [orderId, JSON.stringify({ channel, remote_id: remoteId })],
  );
}
