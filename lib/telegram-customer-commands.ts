import { createChatThread, ensureDefaultChat, resolveBotPeer } from "./chats";
import { hashPassword, normalizeEmail, verifyPassword } from "./customer-auth";
import { getPool } from "./db";
import { isLanguageId, type LanguageId } from "./languages";
import { getShop } from "./orders";
import { clearKey, POLICIES, recordHit } from "./rate-limit";
import { templatesFor } from "./reply-templates";
import { deleteTelegramMessage } from "./webhooks/telegram";

/**
 * Account commands on the customer Telegram bot: /new, /login, /logout.
 * A chat that never logs in keeps its anonymous "Telegram customer" row and orders as before.
 * Passwords are checked and dropped. Only the typed email is kept, for up to 10 minutes.
 */

const STATE_TTL_MIN = 10;

export type TelegramCommandInput = {
  remoteId: string;
  text: string | null;
  hasMedia: boolean;
  messageId?: number | null;
  isPrivate?: boolean;
};

export type OpenOrderFinder = (
  shopId: string,
  chatId: string,
  customerId: string,
) => Promise<{ id: string; status: string; language: LanguageId } | null>;

type Result = Record<string, unknown>;
type LoginState = { shopId: string; step: "email" | "password"; email: string | null };

let dummyHash: string | null = null;

/** Run one scrypt check against a throwaway hash so an unknown email costs the same as a wrong password. */
function burnVerify(password: string): void {
  dummyHash ??= hashPassword("baatkhata-dummy");
  verifyPassword(password, dummyHash);
}

/** Check a password against a stored scrypt hash. Never throws on a malformed hash. */
export function passwordMatches(password: string, stored: string | null): boolean {
  if (!stored) {
    burnVerify(password);
    return false;
  }
  try {
    return verifyPassword(password, stored);
  } catch {
    return false;
  }
}

function reply(command: string, message: string, extra: Result = {}): Result {
  return { command, status: "ok", message, blocked: false, ...extra };
}

async function chatLanguage(chatId: string): Promise<LanguageId> {
  const res = await getPool().query(
    `SELECT language FROM customers WHERE telegram_chat_id = $1 ORDER BY (email IS NOT NULL) DESC LIMIT 1`,
    [chatId],
  );
  const language = res.rows[0]?.language;
  return typeof language === "string" && isLanguageId(language) ? language : "hinglish";
}

async function loadState(chatId: string): Promise<LoginState | null> {
  const res = await getPool().query(
    `SELECT shop_id, step, email, expires_at > now() AS live
     FROM telegram_customer_login_state WHERE chat_id = $1`,
    [chatId],
  );
  const row = res.rows[0];
  if (!row) return null;
  if (!row.live) {
    await clearState(chatId);
    return null;
  }
  return { shopId: String(row.shop_id), step: row.step === "password" ? "password" : "email", email: row.email ?? null };
}

async function saveState(chatId: string, shopId: string, step: "email" | "password", email: string | null): Promise<void> {
  await getPool().query(
    `INSERT INTO telegram_customer_login_state (chat_id, shop_id, step, email, expires_at, updated_at)
     VALUES ($1, $2, $3, $4, now() + ($5 || ' minutes')::interval, now())
     ON CONFLICT (chat_id) DO UPDATE
       SET shop_id = EXCLUDED.shop_id, step = EXCLUDED.step, email = EXCLUDED.email,
           expires_at = EXCLUDED.expires_at, updated_at = now()`,
    [chatId, shopId, step, email, String(STATE_TTL_MIN)],
  );
}

async function clearState(chatId: string): Promise<void> {
  await getPool().query(`DELETE FROM telegram_customer_login_state WHERE chat_id = $1`, [chatId]);
}

async function linkedAccount(shopId: string, chatId: string): Promise<{ id: string; name: string } | null> {
  const res = await getPool().query(
    `SELECT id, name FROM customers WHERE shop_id = $1 AND telegram_chat_id = $2 AND email IS NOT NULL LIMIT 1`,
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
 * Returns a reply for the commands and login steps handled here, or null so the caller continues
 * with the normal ordering path. Only called for the Telegram channel.
 */
export async function handleTelegramCustomerInput(
  input: TelegramCommandInput,
  command: string | null,
  findOpenOrder: OpenOrderFinder,
): Promise<Result | null> {
  if (input.hasMedia) return null;
  const chatId = input.remoteId;

  if (command === "login") return startLogin(input, findOpenOrder);
  if (command === "logout") return logout(chatId, findOpenOrder);
  if (command === "new") return startNew(chatId, findOpenOrder);

  if (command) {
    // Any other slash command ends a half-finished login.
    await clearState(chatId);
    if (command === "start" || command === "help") {
      return reply(command, templatesFor(await chatLanguage(chatId)).tgHelp);
    }
    return null;
  }

  const text = input.text?.trim();
  if (!text) return null;
  const state = await loadState(chatId);
  if (!state) return null;
  return state.step === "email" ? takeEmail(chatId, state, text) : takePassword(input, state, text, findOpenOrder);
}

async function startLogin(input: TelegramCommandInput, findOpenOrder: OpenOrderFinder): Promise<Result> {
  const chatId = input.remoteId;
  const t = templatesFor(await chatLanguage(chatId));
  await clearState(chatId);
  if (!input.isPrivate) return reply("login", t.tgPrivateOnly);
  const shop = await getShop(null);
  const shopId = String(shop.id);
  if (await linkedAccount(shopId, chatId)) return reply("login", t.tgAlreadyIn);
  const peer = await resolveBotPeer({ shopId, channel: "telegram", remoteId: chatId });
  if (await findOpenOrder(shopId, chatId, peer.customerId)) return reply("login", t.tgBusy);
  await saveState(chatId, shopId, "email", null);
  return reply("login", t.tgAskEmail);
}

async function takeEmail(chatId: string, state: LoginState, text: string): Promise<Result> {
  const t = templatesFor(await chatLanguage(chatId));
  const email = normalizeEmail(text);
  if (!email) return reply("login", t.tgBadEmail);
  await saveState(chatId, state.shopId, "password", email);
  return reply("login", t.tgAskPassword);
}

async function takePassword(
  input: TelegramCommandInput,
  state: LoginState,
  password: string,
  findOpenOrder: OpenOrderFinder,
): Promise<Result> {
  const chatId = input.remoteId;
  const t = templatesFor(await chatLanguage(chatId));
  // Take the password out of the chat before anything else. A failed delete is not fatal.
  if (input.messageId != null) {
    try {
      await deleteTelegramMessage(chatId, input.messageId);
    } catch {
      // Ignored on purpose.
    }
  }

  // Per-chat limit, counted before the awaited check so parallel messages cannot beat it.
  const key = `customer-tg:${chatId}`;
  const lockedFor = recordHit(key, POLICIES.customerLogin);
  if (lockedFor > 0) return reply("login", t.tgTooMany(Math.max(1, Math.ceil(lockedFor / 60))));

  const res = await getPool().query(
    `SELECT id, name, language, password_hash FROM customers WHERE shop_id = $1 AND lower(email) = $2 LIMIT 1`,
    [state.shopId, state.email ?? ""],
  );
  const account = res.rows[0];
  const ok = passwordMatches(password, account ? (account.password_hash ?? null) : null);
  if (!account || !ok) return reply("login", t.tgLoginFailed);

  const accountId = String(account.id);
  const peer = await resolveBotPeer({ shopId: state.shopId, channel: "telegram", remoteId: chatId });
  if (peer.customerId !== accountId && (await findOpenOrder(state.shopId, chatId, peer.customerId))) {
    await clearState(chatId);
    return reply("login", t.tgBusy);
  }

  clearKey(key);
  await linkChatToAccount(state.shopId, chatId, accountId);
  await ensureDefaultChat(accountId, state.shopId);
  await clearState(chatId);
  const language = typeof account.language === "string" && isLanguageId(account.language) ? account.language : "hinglish";
  return reply("login", templatesFor(language).tgLoginDone(String(account.name ?? "")), { logged_in: true });
}

async function logout(chatId: string, findOpenOrder: OpenOrderFinder): Promise<Result> {
  const t = templatesFor(await chatLanguage(chatId));
  await clearState(chatId);
  const shop = await getShop(null);
  const shopId = String(shop.id);
  const account = await linkedAccount(shopId, chatId);
  if (!account) return reply("logout", t.tgNotLoggedIn);
  if (await findOpenOrder(shopId, chatId, account.id)) return reply("logout", t.tgBusy);
  await unlinkChat(shopId, chatId);
  return reply("logout", t.tgLogoutDone, { logged_out: true });
}

async function startNew(chatId: string, findOpenOrder: OpenOrderFinder): Promise<Result> {
  await clearState(chatId);
  const shop = await getShop(null);
  const shopId = String(shop.id);
  const peer = await resolveBotPeer({ shopId, channel: "telegram", remoteId: chatId });
  const t = templatesFor(await chatLanguage(chatId));
  await createChatThread(peer.customerId, shopId, "Telegram");
  const open = await findOpenOrder(shopId, chatId, peer.customerId);
  return reply("new", open ? t.tgNewOpen : t.tgNewDone);
}
