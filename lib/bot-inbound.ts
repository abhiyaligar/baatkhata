import { getPool } from "./db";
import type { BotChannel } from "./channels";
import { missingBotEnv } from "./channels";
import type { MediaFile } from "./agent/read";
import { resolveBotPeer } from "./chats";
import { getShop, handleInbound, HttpError } from "./orders";
import { sendTelegramText } from "./webhooks/telegram";
import { sendWhatsAppText } from "./webhooks/whatsapp";

export type BotMessageInput = {
  channel: BotChannel;
  remoteId: string;
  text: string | null;
  audio: MediaFile | null;
  image: MediaFile | null;
};

export { paymentMethodFromText } from "./payment-choice";

const OPEN_STATUSES = new Set(["needs_name", "needs_clarification", "awaiting_payment_choice"]);

export async function processBotInbound(input: BotMessageInput): Promise<Record<string, unknown>> {
  const gap = missingBotEnv(input.channel);
  if (gap) throw new HttpError(503, gap);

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
  const open = await findOpenPeerOrder(shopId, input.channel, input.remoteId, peer.customerId);

  let result: Record<string, unknown>;
  if (open && OPEN_STATUSES.has(open.status)) {
    if (open.status === "awaiting_payment_choice" && !input.text && !input.audio && !input.image) {
      result = {
        order_id: open.id,
        status: open.status,
        message: "Counter pe doge ya UPI? You can also add more items.",
        blocked: false,
      };
    } else {
      result = await handleInbound({
        shopId,
        text: input.text,
        audio: input.audio,
        image: input.image,
        orderId: open.id,
        customerId: peer.customerId,
        chatThreadId: peer.chatThreadId,
      });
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
    });
  }

  const orderId = typeof result.order_id === "string" ? result.order_id : null;
  if (orderId) {
    await tagPeerMessage(orderId, input.channel, input.remoteId).catch(() => undefined);
  }

  const reply = typeof result.message === "string" ? result.message : "";
  let replyError: string | null = null;
  if (reply) {
    try {
      await sendBotReply(input.channel, input.remoteId, reply);
    } catch (err) {
      // Soft-fail delivery after the Counter extract/match/pay path already succeeded,
      // so provider retries do not double-create the order.
      replyError = err instanceof Error ? err.message : "Bot reply failed.";
    }
  }

  return {
    ...result,
    channel: input.channel,
    remote_id: input.remoteId,
    ...(replyError ? { reply_error: replyError } : {}),
  };
}

async function sendBotReply(channel: BotChannel, remoteId: string, text: string): Promise<void> {
  if (channel === "telegram") {
    await sendTelegramText(remoteId, text);
    return;
  }
  await sendWhatsAppText(remoteId, text);
}

async function findOpenPeerOrder(
  shopId: string,
  channel: BotChannel,
  remoteId: string,
  customerId: string,
): Promise<{ id: string; status: string } | null> {
  const byPeer = await getPool().query(
    `SELECT o.id, o.status
     FROM orders o
     WHERE o.shop_id = $1
       AND o.status = ANY($2::text[])
       AND EXISTS (
         SELECT 1 FROM messages m
         WHERE m.order_id = o.id
           AND m.payload->>'channel' = $3
           AND m.payload->>'remote_id' = $4
       )
     ORDER BY o.created_at DESC
     LIMIT 1`,
    [shopId, [...OPEN_STATUSES], channel, remoteId],
  );
  if (byPeer.rows.length > 0) {
    return { id: String(byPeer.rows[0].id), status: String(byPeer.rows[0].status) };
  }

  const byCustomer = await getPool().query(
    `SELECT o.id, o.status
     FROM orders o
     WHERE o.shop_id = $1
       AND o.customer_id = $2
       AND o.status = ANY($3::text[])
     ORDER BY o.created_at DESC
     LIMIT 1`,
    [shopId, customerId, [...OPEN_STATUSES]],
  );
  if (byCustomer.rows.length === 0) return null;
  return { id: String(byCustomer.rows[0].id), status: String(byCustomer.rows[0].status) };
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
