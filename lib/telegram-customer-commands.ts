import { createChatThread, ensureDefaultChat, resolveBotPeer } from "./chats";
import { getPool } from "./db";
import { isLanguageId, type LanguageId } from "./languages";
import { toE164 } from "./owner-counter-sale";
import { getShop } from "./orders";
import { clearKey, POLICIES, recordHit } from "./rate-limit";
import { templatesFor } from "./reply-templates";

/**
 * Account commands on the customer Telegram bot: /new, /login, /logout.
 * Login is the "Share my phone number" button. Telegram only accepts the contact for the sender's own
 * number when we compare contact.user_id with from.id, so a forwarded or typed contact is refused.
 * A chat that never logs in keeps its anonymous "Telegram customer" row and orders as before.
 * Nothing but the number on the customer row is stored, and replies only ever show a masked number.
 */

export type TelegramCommandInput = {
  remoteId: string;
  text: string | null;
  hasMedia: boolean;
  messageId?: number | null;
  isPrivate?: boolean;
  contact?: { phone: string; userId: string | null; fromId: string | null } | null;
};

export type OpenOrderFinder = (
  shopId: string,
  chatId: string,
  customerId: string,
) => Promise<{ id: string; status: string; language: LanguageId } | null>;

type Result = Record<string, unknown>;

const ANON_NAME = "Telegram customer";

function reply(command: string, message: string, extra: Result = {}): Result {
  return { command, status: "ok", message, blocked: false, ...extra };
}

/** "+919876543210" becomes "+91******3210". Only the country code and last four digits survive. */
export function maskPhone(e164: string): string {
  const digits = e164.replace(/\D+/g, "");
  if (digits.length <= 6) return "******";
  return `+${digits.slice(0, digits.length - 10 > 0 ? digits.length - 10 : 2)}******${digits.slice(-4)}`;
}

function shareKeyboard(label: string): Record<string, unknown> {
  return {
    keyboard: [[{ text: label, request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true,
  };
}

const REMOVE_KEYBOARD = { remove_keyboard: true };

async function chatLanguage(chatId: string): Promise<LanguageId> {
  const res = await getPool().query(
    `SELECT language FROM customers WHERE telegram_chat_id = $1 ORDER BY (email IS NOT NULL) DESC LIMIT 1`,
    [chatId],
  );
  const language = res.rows[0]?.language;
  return typeof language === "string" && isLanguageId(language) ? language : "hinglish";
}

async function linkedAccount(shopId: string, chatId: string): Promise<{ id: string; name: string } | null> {
  const res = await getPool().query(
    `SELECT id, name FROM customers
     WHERE shop_id = $1 AND telegram_chat_id = $2 AND (email IS NOT NULL OR name <> '${ANON_NAME}') LIMIT 1`,
    [shopId, chatId],
  );
  return res.rows[0] ? { id: String(res.rows[0].id), name: String(res.rows[0].name ?? "") } : null;
}

/** Point this chat at one account. The anonymous row (or any other row) holding the chat id is released first. */
async function linkChatToAccount(shopId: string, chatId: string, accountId: string): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE customers SET telegram_chat_id = NULL WHERE shop_id = $1 AND telegram_chat_id = $2 AND id <> $3`,
      [shopId, chatId, accountId],
    );
    await client.query(`UPDATE customers SET telegram_chat_id = $2 WHERE id = $1`, [accountId, chatId]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function unlinkChat(shopId: string, chatId: string): Promise<void> {
  await getPool().query(`UPDATE customers SET telegram_chat_id = NULL WHERE shop_id = $1 AND telegram_chat_id = $2`, [
    shopId,
    chatId,
  ]);
}

/**
 * Returns a reply for the commands and the shared contact handled here, or null so the caller continues
 * with the normal ordering path. Only called for the Telegram channel.
 */
export async function handleTelegramCustomerInput(
  input: TelegramCommandInput,
  command: string | null,
  findOpenOrder: OpenOrderFinder,
): Promise<Result | null> {
  if (input.hasMedia) return null;
  const chatId = input.remoteId;

  if (input.contact) return takeContact(input, input.contact, findOpenOrder);
  if (command === "login") return askPhone(input, findOpenOrder);
  if (command === "logout") return logout(chatId, findOpenOrder);
  if (command === "new") return startNew(chatId, findOpenOrder);

  if (command === "start") {
    const t = templatesFor(await chatLanguage(chatId));
    const shop = await getShop(null);
    const shopId = String(shop.id);
    // Offer the button only to a private chat that is not logged in yet.
    if (input.isPrivate && !(await linkedAccount(shopId, chatId))) {
      return reply(command, t.tgHelp, { reply_markup: shareKeyboard(t.tgShareButton) });
    }
    return reply(command, t.tgHelp);
  }
  if (command === "help") return reply(command, templatesFor(await chatLanguage(chatId)).tgHelp);
  return null;
}

async function askPhone(input: TelegramCommandInput, findOpenOrder: OpenOrderFinder): Promise<Result> {
  const chatId = input.remoteId;
  const t = templatesFor(await chatLanguage(chatId));
  if (!input.isPrivate) return reply("login", t.tgPrivateOnly);
  const shop = await getShop(null);
  const shopId = String(shop.id);
  if (await linkedAccount(shopId, chatId)) return reply("login", t.tgAlreadyIn);
  const peer = await resolveBotPeer({ shopId, channel: "telegram", remoteId: chatId });
  if (await findOpenOrder(shopId, chatId, peer.customerId)) return reply("login", t.tgBusy);
  return reply("login", t.tgAskPhone, { reply_markup: shareKeyboard(t.tgShareButton) });
}

async function takeContact(
  input: TelegramCommandInput,
  contact: NonNullable<TelegramCommandInput["contact"]>,
  findOpenOrder: OpenOrderFinder,
): Promise<Result> {
  const chatId = input.remoteId;
  const t = templatesFor(await chatLanguage(chatId));
  if (!input.isPrivate) return reply("login", t.tgPrivateOnly);

  // Only the sender's own number counts. A forwarded contact, or one typed by hand (no user_id), is refused.
  if (!contact.userId || !contact.fromId || contact.userId !== contact.fromId) {
    return reply("login", t.tgContactForeign, { reply_markup: shareKeyboard(t.tgShareButton) });
  }

  const key = `customer-tg:${chatId}`;
  const lockedFor = recordHit(key, POLICIES.customerLogin);
  if (lockedFor > 0) return reply("login", t.tgContactBad);

  const raw = contact.phone.trim();
  const phone = toE164(raw.startsWith("+") ? raw : `+${raw}`);
  if (!phone) return reply("login", t.tgContactBad);
  const masked = maskPhone(phone);

  const shop = await getShop(null);
  const shopId = String(shop.id);
  if (await linkedAccount(shopId, chatId)) return reply("login", t.tgAlreadyIn, { reply_markup: REMOVE_KEYBOARD });

  const peer = await resolveBotPeer({ shopId, channel: "telegram", remoteId: chatId });
  const found = await getPool().query(
    `SELECT id, name, language FROM customers
     WHERE shop_id = $1 AND archived_at IS NULL AND merged_into IS NULL AND phone IS NOT NULL
       AND right(regexp_replace(phone, '\\D', '', 'g'), 10) = $2
     ORDER BY (email IS NOT NULL) DESC, created_at ASC LIMIT 1`,
    [shopId, phone.replace(/\D+/g, "").slice(-10)],
  );
  const account = found.rows[0];

  if (!account || String(account.id) === peer.customerId) {
    // No existing customer with this number: keep the anonymous row and attach the number to it.
    await getPool().query(`UPDATE customers SET phone = $2 WHERE id = $1`, [peer.customerId, phone]);
    clearKey(key);
    return reply("login", t.tgPhoneSaved(masked), { reply_markup: REMOVE_KEYBOARD, phone_saved: true });
  }

  const accountId = String(account.id);
  if (await findOpenOrder(shopId, chatId, peer.customerId)) return reply("login", t.tgBusy);

  clearKey(key);
  await linkChatToAccount(shopId, chatId, accountId);
  await ensureDefaultChat(accountId, shopId);
  const language = typeof account.language === "string" && isLanguageId(account.language) ? account.language : "hinglish";
  return reply("login", templatesFor(language).tgPhoneLinked(String(account.name ?? ""), masked), {
    reply_markup: REMOVE_KEYBOARD,
    logged_in: true,
  });
}

async function logout(chatId: string, findOpenOrder: OpenOrderFinder): Promise<Result> {
  const t = templatesFor(await chatLanguage(chatId));
  const shop = await getShop(null);
  const shopId = String(shop.id);
  const account = await linkedAccount(shopId, chatId);
  if (!account) return reply("logout", t.tgNotLoggedIn);
  if (await findOpenOrder(shopId, chatId, account.id)) return reply("logout", t.tgBusy);
  await unlinkChat(shopId, chatId);
  return reply("logout", t.tgLogoutDone, { logged_out: true });
}

async function startNew(chatId: string, findOpenOrder: OpenOrderFinder): Promise<Result> {
  const shop = await getShop(null);
  const shopId = String(shop.id);
  const peer = await resolveBotPeer({ shopId, channel: "telegram", remoteId: chatId });
  const t = templatesFor(await chatLanguage(chatId));
  await createChatThread(peer.customerId, shopId, "Telegram");
  const open = await findOpenOrder(shopId, chatId, peer.customerId);
  return reply("new", open ? t.tgNewOpen : t.tgNewDone);
}
