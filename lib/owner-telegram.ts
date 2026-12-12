import { createHash, randomBytes } from "node:crypto";
import { MediaReadError, ReadInputError } from "./agent/read";
import { getPool } from "./db";
import { stripDraftMarker } from "./owner-assistant-language";
import { loadTelegramConfig, ownerChatIds, telegramConfigUnknown } from "./telegram-config";
import { OWNER_SESSION_MAX_AGE_SEC } from "./owner-auth";
import { withExpenseSource } from "./owner-assistant-expenses";
import {
  runOwnerAssistant,
  type OwnerAssistantResult,
  type OwnerChatTurn,
  type OwnerSessionMemory,
  type PendingOwnerAction,
} from "./owner-assistant";
import { normalizeSessionMemory, parsePendingAction } from "./owner-assistant-ops";
import { transcribeOwnerVoiceNote } from "./owner-assistant-voice";
import { ownerPinAccepts } from "./owner-login";
import { sendDailySummary } from "./daily-summary";
import { HttpError } from "./http-error";
import { getShop, SIE_PUBLIC_ERROR } from "./orders";
import { loadOwnerLanguageState } from "./chat-language-store";
import { getBriefSettings, getLastBriefSend } from "./daily-brief-settings";
import { OWNER_TOOL_GROUPS } from "./owner-ai-tools-catalogue";
import { OWNER_AI_DEFAULT_FAVORITES } from "./owner-ai-favorites";
import { applyProductPlan, planProductImport, type ProductPlan } from "./connectors/product-import";
import { MAX_FILE_BYTES, parseUpload } from "./connectors/sheet";
import { previewUndoLastCatalogueChange, undoLastCatalogueChange } from "./products";
import { attachExportFiles } from "./owner-telegram-files";
import { createProgressReporter } from "./owner-telegram-progress";
import { ownerTgText } from "./owner-telegram-text";
import type { OwnerReplyLanguage } from "./owner-assistant-language";
import { clearKey, POLICIES, RateLimitError, recordHit } from "./rate-limit";
import { SieAuthError, SieConfigError, SieRequestError } from "./sie";
import {
  answerOwnerCallback,
  clearOwnerKeyboard,
  deleteOwnerMessage,
  downloadOwnerTelegramFile,
  OWNER_TG_MAX_DOWNLOAD_BYTES,
  sendOwnerMessage,
  sendOwnerTyping,
  type InlineKeyboard,
  type OwnerTgEvent,
} from "./webhooks/telegram-owner";

const MAX_HISTORY_TURNS = 20;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const GENERIC_FAILURE = "Something went wrong. Nothing was changed. Please try again.";
/** After a Confirm was claimed, the write may or may not have run, so never claim "nothing changed". */
const CONFIRM_UNKNOWN = "Something went wrong while finishing that. The change may or may not have been applied. Please check before trying again.";
/** The assistant finished but Telegram would not take the reply. */
const DELIVERY_UNKNOWN = "I could not send the full reply. Please check the latest state before repeating any change.";

const PROMPT = "Baatkhata Owner AI. Send the owner password to unlock. I will delete your message after checking it.";
const HELP =
  "Ask Owner AI about stock, orders, udhaar, vendors or prices. You can send text, a voice note or a photo.\n\n" +
  "Changes always ask for Confirm or Cancel first.\n\n" +
  "You can also send a .csv or .xlsx product file. I show a preview first and only import after Confirm. Reports and exports arrive as files.\n\n" +
  "/low  what stock is low\n/po  draft a vendor PO for the lowest stock\n/profit  Counter profit and Actual profit this week\n/expense  record a counter expense, like /expense 50 tea\n/buy  record stock bought at the counter, like /buy 10 atta 230 from Sharma, credit\n/sell  ring up a counter sale, like /sell Ravi 2 Parle-G, cash\n/udhaar  who owes you money\n/tools  what Owner AI can do\n/scheduled  daily brief schedule and last send\n/undo  undo the last catalogue change\n" +
  "/new  start a fresh conversation\n/brief  send today's daily brief now\n/link  send the daily brief to this chat\n/language  change chat language, like /language kannada\n/logout  lock this chat\n/help  this message";

/** Slash commands that run the same fixed prompt as the matching quick chip on the website. */
const CHIP_COMMANDS: Record<string, string> = { "/low": "whats-low", "/po": "draft-po", "/profit": "profit", "/udhaar": "udhaar" };

function chipPrompt(cmd: string | null): string | null {
  const id = cmd ? CHIP_COMMANDS[cmd] : undefined;
  return OWNER_AI_DEFAULT_FAVORITES.find((fav) => fav.id === id)?.prompt ?? null;
}

/** A product file waiting for Confirm. Only the Telegram file id and the preview counts are kept, the file is read again on Confirm. */
type PendingImport = { file_id: string; name: string; mime: string; adds: number; updates: number; fingerprint?: string };

/**
 * One Confirm/Cancel prompt. Exactly one of `action` (an Owner AI plan), `import` (a product file) or `undo` is set.
 */
type StoredPending = {
  nonce: string;
  action: PendingOwnerAction | null;
  import?: PendingImport | null;
  undo?: boolean;
  /** The action_log row the owner saw in the confirm text. Confirm refuses if the newest change is a different one. */
  undo_action_id?: string;
  message_id: number | null;
};

type StoredSession = {
  chatId: string;
  shopId: string;
  history: OwnerChatTurn[];
  session: OwnerSessionMemory;
  pending: StoredPending | null;
};

const seenUpdates: number[] = [];

function alreadySeen(updateId: number | null): boolean {
  if (updateId == null) return false;
  if (seenUpdates.includes(updateId)) return true;
  seenUpdates.push(updateId);
  if (seenUpdates.length > 500) seenUpdates.shift();
  return false;
}

export function resetOwnerTelegramSeen(): void {
  seenUpdates.length = 0;
}

function asHistory(value: unknown): OwnerChatTurn[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const role = row.role === "assistant" || row.role === "user" ? row.role : null;
    const content = typeof row.content === "string" ? row.content : "";
    return role && content.trim() ? [{ role, content }] : [];
  });
}

function asPending(value: unknown): StoredPending | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.nonce !== "string") return null;
  const message_id = typeof row.message_id === "number" ? row.message_id : null;
  const action = parsePendingAction(row.action);
  if (action) return { nonce: row.nonce, action, message_id };
  if (row.undo === true) {
    const undo_action_id = typeof row.undo_action_id === "string" ? row.undo_action_id : undefined;
    return { nonce: row.nonce, action: null, undo: true, undo_action_id, message_id };
  }
  const imp = row.import as Record<string, unknown> | null | undefined;
  if (imp && typeof imp === "object" && typeof imp.file_id === "string" && typeof imp.name === "string") {
    return {
      nonce: row.nonce,
      action: null,
      import: {
        file_id: imp.file_id,
        name: imp.name,
        mime: typeof imp.mime === "string" ? imp.mime : "",
        adds: Number(imp.adds) || 0,
        updates: Number(imp.updates) || 0,
        fingerprint: typeof imp.fingerprint === "string" ? imp.fingerprint : undefined,
      },
      message_id,
    };
  }
  return null;
}

async function loadSession(chatId: string): Promise<StoredSession | null> {
  const res = await getPool().query(
    `SELECT shop_id, expires_at, history, session, pending_action FROM owner_telegram_sessions WHERE chat_id = $1`,
    [chatId],
  );
  const row = res.rows[0];
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await dropSession(chatId);
    return null;
  }
  return {
    chatId,
    shopId: String(row.shop_id),
    history: asHistory(row.history),
    session: normalizeSessionMemory(row.session),
    pending: asPending(row.pending_action),
  };
}

/**
 * Clears the stored pending action and returns it only if the nonce still matches.
 * RETURNING alone would give the new value (NULL), so the old value is read in a locked subquery first.
 * The row lock keeps the claim atomic: a concurrent second tap re-checks the nonce and gets nothing.
 */
async function claimPending(chatId: string, nonce: string): Promise<StoredPending | null> {
  const res = await getPool().query(
    `UPDATE owner_telegram_sessions s
        SET pending_action = NULL, updated_at = now()
       FROM (SELECT chat_id, pending_action AS claimed
               FROM owner_telegram_sessions
              WHERE chat_id = $1 AND pending_action->>'nonce' = $2
                FOR UPDATE) c
      WHERE s.chat_id = c.chat_id AND s.pending_action->>'nonce' = $2
  RETURNING c.claimed AS claimed_action`,
    [chatId, nonce],
  );
  return asPending(res.rows[0]?.claimed_action);
}

async function dropSession(chatId: string): Promise<void> {
  await getPool().query(`DELETE FROM owner_telegram_sessions WHERE chat_id = $1`, [chatId]);
}

async function createSession(chatId: string, shopId: string): Promise<void> {
  await getPool().query(
    `INSERT INTO owner_telegram_sessions (chat_id, shop_id, authed_at, expires_at, history, session, pending_action, updated_at)
     VALUES ($1, $2, now(), now() + ($3 || ' seconds')::interval, '[]'::jsonb, '{}'::jsonb, NULL, now())
     ON CONFLICT (chat_id) DO UPDATE
       SET shop_id = EXCLUDED.shop_id, authed_at = now(), expires_at = EXCLUDED.expires_at,
           history = '[]'::jsonb, session = '{}'::jsonb, pending_action = NULL, updated_at = now()`,
    [chatId, shopId, String(OWNER_SESSION_MAX_AGE_SEC)],
  );
}

async function saveSession(s: StoredSession): Promise<void> {
  await getPool().query(
    `UPDATE owner_telegram_sessions
        SET history = $2::jsonb, session = $3::jsonb, pending_action = $4::jsonb, updated_at = now()
      WHERE chat_id = $1`,
    [s.chatId, JSON.stringify(s.history.slice(-MAX_HISTORY_TURNS * 2)), JSON.stringify(s.session), s.pending ? JSON.stringify(s.pending) : null],
  );
}

/** Never throws. Best effort calls (delete, button cleanup, typing) must not break the flow. */
async function quietly(task: Promise<unknown>): Promise<void> {
  try {
    await task;
  } catch {
    // ignored on purpose
  }
}

function failureText(err: unknown, afterConfirm = false): string {
  if (err instanceof SieConfigError || err instanceof SieAuthError || err instanceof SieRequestError) {
    console.warn(`[owner-telegram] SIE failure: ${err.name}`);
    return SIE_PUBLIC_ERROR;
  }
  if (err instanceof ReadInputError) return err.message;
  if (err instanceof MediaReadError) return "I could not read that file. Please try again.";
  if (err && typeof err === "object" && "status" in err && Number((err as { status: number }).status) === 400 && err instanceof Error) {
    return err.message;
  }
  console.error(`[owner-telegram] unexpected failure: ${err instanceof Error ? err.name : "unknown"}`);
  return afterConfirm ? CONFIRM_UNKNOWN : GENERIC_FAILURE;
}

async function replyError(chatId: string, err: unknown, afterConfirm = false): Promise<void> {
  await quietly(sendOwnerMessage(chatId, failureText(err, afterConfirm)));
}

/** Optional allowlist of Telegram chat ids. Empty or unset means any chat may try the password. */
function chatAllowed(chatId: string): boolean {
  // If saved settings could not be loaded, whether an allowlist exists is unknown, so nobody gets in.
  if (telegramConfigUnknown()) return false;
  const ids = ownerChatIds();
  return ids.length === 0 || ids.includes(chatId);
}

function command(text: string | null): string | null {
  if (!text || !text.startsWith("/")) return null;
  return text.split(/\s+/)[0].split("@")[0].toLowerCase();
}

async function handlePasswordAttempt(chatId: string, messageId: number | null, text: string): Promise<void> {
  // Per-chat limit only. A shared key would let any stranger lock the real owner out.
  const chatKey = `owner-tg:${chatId}`;
  // Remove the password from the chat before anything else. Failure to delete is not fatal.
  if (messageId != null) await quietly(deleteOwnerMessage(chatId, messageId));
  if (!chatAllowed(chatId)) {
    await quietly(sendOwnerMessage(chatId, "This bot is private."));
    return;
  }
  try {
    // Count the attempt before the awaited check so a burst of parallel messages cannot beat the limit.
    const lockedFor = recordHit(chatKey, POLICIES.ownerPin);
    if (lockedFor > 0) throw new RateLimitError(lockedFor);
  } catch (err) {
    if (err instanceof RateLimitError) {
      const mins = Math.max(1, Math.ceil(err.retryAfterSec / 60));
      await quietly(sendOwnerMessage(chatId, `Too many wrong attempts. Try again in about ${mins} min.`));
      return;
    }
    throw err;
  }
  if (!process.env.OWNER_PIN?.trim() && !(await passwordConfigured())) {
    clearKey(chatKey);
    await quietly(sendOwnerMessage(chatId, "Owner login is not set up on the server yet."));
    return;
  }
  const ok = await ownerPinAccepts(text);
  if (!ok) {
    await quietly(sendOwnerMessage(chatId, "That password is not correct. Try again."));
    return;
  }
  clearKey(chatKey);
  const shop = await getShop(null);
  await createSession(chatId, String(shop.id));
  let linkNote = "";
  try {
    linkNote = await autoLinkBriefChat(String(shop.id), chatId);
  } catch {
    // linking is a convenience, unlocking must not fail because of it
  }
  await quietly(sendOwnerMessage(chatId, `Owner AI unlocked for ${String(shop.name ?? "your shop")}. Ask anything, or send /help.${linkNote}`));
}

type LinkState = { channel: string; chatId: string; bot: string } | null;

async function linkState(shopId: string): Promise<LinkState> {
  const res = await getPool().query(`SELECT channel, telegram_chat_id, telegram_bot FROM shop_channels WHERE shop_id = $1`, [shopId]);
  const row = res.rows[0];
  if (!row) return null;
  return { channel: String(row.channel ?? "none"), chatId: String(row.telegram_chat_id ?? ""), bot: String(row.telegram_bot ?? "user") };
}

async function setBriefChat(shopId: string, chatId: string): Promise<void> {
  await getPool().query(
    `INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot)
     VALUES ($1, 'telegram', $2, 'owner')
     ON CONFLICT (shop_id) DO UPDATE
       SET channel = 'telegram', telegram_chat_id = EXCLUDED.telegram_chat_id, telegram_bot = 'owner', updated_at = now()`,
    [shopId, chatId],
  );
}

/**
 * After a successful unlock, point the daily brief at this chat when the shop has nowhere to send it yet.
 * A channel that is already set up (including WhatsApp, or another Telegram chat) is never overwritten.
 */
async function autoLinkBriefChat(shopId: string, chatId: string): Promise<string> {
  const state = await linkState(shopId);
  const empty = !state || state.channel === "none" || (state.channel === "telegram" && !state.chatId);
  if (empty) {
    await setBriefChat(shopId, chatId);
    return "\n\nYour daily brief and owner notes will arrive in this chat. Send /brief to get one now.";
  }
  if (state.channel === "telegram" && state.chatId === chatId && state.bot === "owner") {
    return "\n\nYour daily brief arrives in this chat. Send /brief to get one now.";
  }
  return "\n\nYour daily brief is already set up somewhere else. Send /link to move it to this chat.";
}

/** /link: confirm-then-act. "/link" explains and asks, "/link yes" switches the brief to this chat. */
async function handleLink(stored: StoredSession, text: string | null): Promise<void> {
  const state = await linkState(stored.shopId);
  if (state?.channel === "telegram" && state.chatId === stored.chatId && state.bot === "owner") {
    await sendOwnerMessage(stored.chatId, "The daily brief already comes to this chat.");
    return;
  }
  const answer = (text ?? "").trim().split(/\s+/)[1]?.toLowerCase() ?? "";
  if (answer === "yes" || answer === "confirm") {
    await setBriefChat(stored.shopId, stored.chatId);
    await sendOwnerMessage(stored.chatId, "Done. The daily brief and owner notes now come to this chat. Send /brief to get one now.");
    return;
  }
  await sendOwnerMessage(stored.chatId, "This will send the daily brief and owner notes to this chat instead of where they go now. Send /link yes to confirm, or ignore this to keep things as they are.");
}

/** /brief: send today's brief through the real send path and say plainly whether it went out. */
async function handleBrief(stored: StoredSession): Promise<void> {
  await quietly(sendOwnerTyping(stored.chatId));
  try {
    const sent = await sendDailySummary(stored.shopId);
    const where = sent.channel === "telegram" ? "on Telegram" : `on ${sent.channel}`;
    await sendOwnerMessage(stored.chatId, `Daily brief sent ${where}.`);
  } catch (err) {
    console.warn(`[owner-telegram] brief not sent: ${err instanceof Error ? err.name : "unknown"}`);
    const reason = err instanceof HttpError && err.status === 400 ? ` ${err.message}` : " Telegram did not accept it. Check the channel settings in the owner desk.";
    await quietly(sendOwnerMessage(stored.chatId, `The daily brief was not sent.${reason}`));
  }
}

async function passwordConfigured(): Promise<boolean> {
  const res = await getPool().query(`SELECT 1 FROM shops WHERE owner_pin_hash IS NOT NULL LIMIT 1`);
  return res.rows.length > 0;
}

function confirmKeyboard(nonce: string): InlineKeyboard {
  return [[
    { text: "Confirm", callback_data: `ok:${nonce}` },
    { text: "Cancel", callback_data: `no:${nonce}` },
  ]];
}

function renderResult(result: OwnerAssistantResult): string {
  const parts = [result.message.trim()];
  if (result.activity_lines?.length) parts.push(result.activity_lines.map((line) => `- ${line}`).join("\n"));
  for (const card of result.cards ?? []) {
    const rows = card.rows.slice(0, 8).map((row) => `- ${String((row as { name?: string; sku?: string }).name ?? (row as { sku?: string }).sku ?? "")}`);
    parts.push([card.title, ...rows].filter(Boolean).join("\n"));
  }
  if (result.suggestions?.length) {
    parts.push(`You can ask:\n${result.suggestions.slice(0, 4).map((s) => `- ${s.text}`).join("\n")}`);
  }
  return parts.filter(Boolean).join("\n\n");
}

async function deliver(stored: StoredSession, userTurn: string, result: OwnerAssistantResult): Promise<void> {
  // The "[draft ...]" marker stays in stored history (recoverDraftFromHistory reads it) but is never shown.
  const shown = await attachExportFiles(stored.chatId, stored.shopId, stripDraftMarker(result.message));
  // A reply that was only an export link is empty once the link is gone, and Telegram rejects empty text.
  const text = renderResult({ ...result, message: shown }) || ownerTgText(await replyLanguage(stored.shopId), "fileSent");
  stored.history = [...stored.history, { role: "user" as const, content: userTurn }, { role: "assistant" as const, content: result.message }].slice(-MAX_HISTORY_TURNS * 2);
  stored.session = normalizeSessionMemory(result.session);
  stored.pending = null;
  try {
    if (result.pending_action) {
      const nonce = randomBytes(6).toString("hex");
      const messageId = await sendOwnerMessage(stored.chatId, text, confirmKeyboard(nonce));
      stored.pending = { nonce, action: result.pending_action, message_id: messageId };
    } else {
      await sendOwnerMessage(stored.chatId, text);
    }
  } finally {
    // Keep memory and the stored row in step even when Telegram refused the reply.
    await quietly(saveSession(stored));
  }
}

/** Language for fixed replies: the shop's /language lock when set, otherwise English. */
async function replyLanguage(shopId: string): Promise<OwnerReplyLanguage> {
  const saved = await loadOwnerLanguageState(shopId);
  return saved.locked ? saved.language : "en";
}

/** runOwnerAssistant with a live status message that is removed before the reply is sent. */
async function runWithProgress(
  stored: StoredSession,
  text: string,
  image: string | null,
  extra: { confirm_action?: PendingOwnerAction | null; cancel_pending?: boolean } = {},
): Promise<OwnerAssistantResult> {
  const progress = createProgressReporter(stored.chatId);
  try {
    const options = { session: stored.session, ...extra, onStatus: progress.onStatus };
    if (extra.confirm_action) options.confirm_action = withExpenseSource(extra.confirm_action, "telegram");
    return await runOwnerAssistant(stored.shopId, stored.history, text, image, options);
  } finally {
    await progress.finish();
  }
}

/** Run `deliver` and report a send failure without implying that nothing happened. */
async function deliverOrWarn(stored: StoredSession, userTurn: string, result: OwnerAssistantResult): Promise<void> {
  try {
    await deliver(stored, userTurn, result);
  } catch (err) {
    console.error(`[owner-telegram] delivery failed: ${err instanceof Error ? err.name : "unknown"}`);
    await quietly(sendOwnerMessage(stored.chatId, DELIVERY_UNKNOWN));
  }
}

async function retirePendingButtons(stored: StoredSession): Promise<void> {
  if (stored.pending?.message_id != null) await quietly(clearOwnerKeyboard(stored.chatId, stored.pending.message_id));
  stored.pending = null;
}

const CONFIRM_WORDS = new Set([
  "confirm", "confirmed", "yes", "y", "yep", "yeah", "ok", "okay", "k", "sure", "do it", "go ahead", "send it", "please do",
  "haan", "han", "ha", "haa", "hanji", "ji", "theek hai", "thik hai", "theek", "thik", "sahi", "kar do", "karo", "kar de", "हाँ", "हां", "ठीक है", "ठीक",
  // Kannada, Tamil, Telugu, Malayalam: native script, then Latin spelling.
  "ಹೌದು", "ಸರಿ", "ಆಯ್ತು", "houdu", "sari", "aytu", "ஆம்", "சரி", "ஆமாம்", "aam", "aamam", "అవును", "సరే", "ఓకే", "avunu", "sare",
  "അതെ", "ശരി", "ഓകെ", "athe", "shari", "sheri",
]);
const CANCEL_WORDS = new Set([
  "cancel", "cancelled", "no", "n", "nope", "nah", "stop", "never mind", "nevermind", "cancel that", "dont", "don't", "do not",
  "nahi", "nahin", "nai", "mat karo", "mat", "रद्द", "नहीं", "ना",
  "ಬೇಡ", "ಇಲ್ಲ", "ರದ್ದು", "beda", "illa", "வேண்டாம்", "இல்லை", "ரத்து", "vendam", "illai", "వద్దు", "కాదు", "రద్దు", "vaddu", "kadu",
  "വേണ്ട", "ഇല്ല", "റദ്ദാക്കുക", "venda", "illa",
]);

/** A short typed or spoken reply that answers a pending Confirm/Cancel prompt. Longer sentences are new requests. */
export function typedDecision(text: string): "ok" | "no" | null {
  const t = text.toLowerCase().replace(/[.!?,।"'`]+$/g, "").replace(/^[.!?,"'`\s]+/, "").replace(/\s+/g, " ").trim();
  if (CONFIRM_WORDS.has(t)) return "ok";
  if (CANCEL_WORDS.has(t)) return "no";
  return null;
}

async function handleUnlockedMessage(stored: StoredSession, event: Extract<OwnerTgEvent, { kind: "message" }>): Promise<void> {
  const cmd = command(event.text);
  if (cmd === "/logout" || cmd === "/lock") {
    await retirePendingButtons(stored);
    await dropSession(stored.chatId);
    await sendOwnerMessage(stored.chatId, "Locked. Send the owner password to unlock again.");
    return;
  }
  if (cmd === "/help" || cmd === "/start") {
    await sendOwnerMessage(stored.chatId, HELP);
    return;
  }
  if (cmd === "/brief") {
    await handleBrief(stored);
    return;
  }
  if (cmd === "/link") {
    await handleLink(stored, event.text);
    return;
  }
  if (cmd === "/new") {
    await retirePendingButtons(stored);
    stored.history = [];
    stored.session = normalizeSessionMemory(null);
    await saveSession(stored);
    await sendOwnerMessage(stored.chatId, "Started a fresh conversation.");
    return;
  }

  if (cmd === "/tools") {
    await sendToolsList(stored);
    return;
  }
  if (cmd === "/scheduled") {
    await sendScheduled(stored);
    return;
  }
  if (cmd === "/undo") {
    await askUndo(stored);
    return;
  }
  if (event.document) {
    await handleDocument(stored, event.document);
    return;
  }

  await quietly(sendOwnerTyping(stored.chatId));
  // A chip command runs the same fixed prompt as the matching chip on the website.
  let text = chipPrompt(cmd) ?? event.text ?? "";
  if (cmd === "/expense") {
    // /expense 50 tea goes through the Owner AI like any other request, so it asks for Confirm before saving.
    const detail = (event.text ?? "").replace(/^\/expense(@\S+)?/i, "").trim();
    if (!detail) {
      await sendOwnerMessage(stored.chatId, ownerTgText(await replyLanguage(stored.shopId), "expenseUsage"));
      return;
    }
    text = `Record this counter expense: ${detail}`;
  }
  if (cmd === "/buy") {
    // /buy 10 atta 230 from Sharma, credit goes through the Owner AI, so it shows the plan and asks for Confirm before saving.
    const detail = (event.text ?? "").replace(/^\/buy(@\S+)?/i, "").trim();
    if (!detail) {
      await sendOwnerMessage(stored.chatId, ownerTgText(await replyLanguage(stored.shopId), "buyUsage"));
      return;
    }
    text = `Record this counter purchase: ${detail}`;
  }
  if (cmd === "/sell") {
    // /sell Ravi 2 Parle-G, cash goes through the Owner AI, so it shows the sale and asks for Confirm before saving.
    const detail = (event.text ?? "").replace(/^\/sell(@\S+)?/i, "").trim();
    if (!detail) {
      await sendOwnerMessage(stored.chatId, ownerTgText(await replyLanguage(stored.shopId), "sellUsage"));
      return;
    }
    text = `Ring up this counter sale: ${detail}`;
  }
  let image: string | null = null;
  let userTurn = text;
  try {
    if (event.voice) {
      const audio = await downloadOwnerTelegramFile(event.voice.fileId, event.voice.mime, "voice.ogg");
      text = (await transcribeOwnerVoiceNote(audio)).transcript;
      userTurn = text;
    } else if (event.photo) {
      const file = await downloadOwnerTelegramFile(event.photo.fileId, event.photo.mime, event.photo.name);
      if (file.bytes.length > MAX_IMAGE_BYTES) {
        await sendOwnerMessage(stored.chatId, "That image is over 8 MB. Send a smaller one.");
        return;
      }
      image = `data:${file.mime.startsWith("image/") ? file.mime : "image/jpeg"};base64,${file.bytes.toString("base64")}`;
      userTurn = text || "[photo]";
    }
    // A typed "confirm" or "cancel" answers the pending prompt exactly like its button.
    const decision = stored.pending ? typedDecision(text) : null;
    if (stored.pending && decision) {
      const nonce = stored.pending.nonce;
      const messageId = stored.pending.message_id;
      const claimed = await claimPending(stored.chatId, nonce);
      if (claimed) {
        if (messageId != null) await quietly(clearOwnerKeyboard(stored.chatId, messageId));
        await runDecision(stored, claimed, decision === "ok");
        return;
      }
    }
    // A new message supersedes an unanswered Confirm/Cancel prompt.
    await retirePendingButtons(stored);
    const result = await runWithProgress(stored, text, image);
    await deliverOrWarn(stored, userTurn, result);
  } catch (err) {
    // Drop the stale pending row too, its buttons were already removed.
    await quietly(saveSession(stored));
    await replyError(stored.chatId, err);
  }
}

/** /tools: what Owner AI can do, from the same catalogue as the website Tools panel. */
async function sendToolsList(stored: StoredSession): Promise<void> {
  const lang = await replyLanguage(stored.shopId);
  const lines = OWNER_TOOL_GROUPS.map((g) => `- ${g.label}: ${g.description}\n  Try: ${g.example}`);
  await sendOwnerMessage(stored.chatId, `${ownerTgText(lang, "toolsHeader")}\n\n${lines.join("\n")}`);
}

/** /scheduled: the same facts as the website Scheduled panel (daily brief channel and last send). Read only. */
async function sendScheduled(stored: StoredSession): Promise<void> {
  const lang = await replyLanguage(stored.shopId);
  const head = ownerTgText(lang, "scheduledHeader");
  const reminders = ownerTgText(lang, "noReminders");
  try {
    const [settings, last, link] = await Promise.all([getBriefSettings(stored.shopId), getLastBriefSend(stored.shopId), linkState(stored.shopId)]);
    const channel =
      link?.channel === "telegram" ? (link.bot === "owner" ? "Telegram (owner bot)" : "Telegram (customer bot)") : link?.channel === "whatsapp" ? "WhatsApp" : "no channel";
    const lines = [
      settings.enabled ? ownerTgText(lang, "briefOn", { time: settings.send_time, channel }) : ownerTgText(lang, "briefOff"),
      last ? ownerTgText(lang, "briefLast", { day: last.brief_day, status: last.status }) : ownerTgText(lang, "briefNever"),
      reminders,
    ];
    await sendOwnerMessage(stored.chatId, `${head}\n${lines.join("\n")}`);
  } catch (err) {
    console.warn(`[owner-telegram] scheduled view failed: ${err instanceof Error ? err.name : "unknown"}`);
    await quietly(sendOwnerMessage(stored.chatId, `${head}\n${ownerTgText(lang, "briefUnavailable")}\n${reminders}`));
  }
}

/** Stores a Confirm/Cancel prompt and sends it. The write only happens when Confirm is claimed. */
async function askConfirm(stored: StoredSession, text: string, kind: { import?: PendingImport; undo?: boolean; undo_action_id?: string }): Promise<void> {
  await retirePendingButtons(stored);
  const nonce = randomBytes(6).toString("hex");
  const messageId = await sendOwnerMessage(stored.chatId, text, confirmKeyboard(nonce));
  stored.pending = { nonce, action: null, ...kind, message_id: messageId };
  await saveSession(stored);
}

/** /undo is a write, so it asks first. Confirm runs the same undo_last_change tool the website chip uses. */
async function askUndo(stored: StoredSession): Promise<void> {
  try {
    const lang = await replyLanguage(stored.shopId);
    const plan = await previewUndoLastCatalogueChange(stored.shopId);
    await askConfirm(stored, `${plan.summary}\n${ownerTgText(lang, "undoAsk")}`, { undo: true, undo_action_id: plan.action_id });
  } catch (err) {
    if (err instanceof HttpError && (err.status === 404 || err.status === 409)) {
      await sendOwnerMessage(stored.chatId, err.status === 404 ? ownerTgText(await replyLanguage(stored.shopId), "undoNothing") : err.message);
      return;
    }
    await replyError(stored.chatId, err);
  }
}

function isSheetFile(name: string, mime: string): "csv" | "xlsx" | null {
  const n = name.toLowerCase();
  const m = mime.toLowerCase();
  if (n.endsWith(".xlsx") || m.includes("spreadsheetml")) return "xlsx";
  if (n.endsWith(".csv") || m.includes("text/csv")) return "csv";
  return null;
}

/** Reads the file again and plans the import against the current catalogue. Never writes. */
async function planFromTelegramFile(shopId: string, file: { file_id: string; name: string; mime: string }): Promise<ProductPlan | "too_big"> {
  const kind = isSheetFile(file.name, file.mime) ?? "csv";
  const name = file.name.toLowerCase().endsWith(`.${kind}`) ? file.name : `upload.${kind}`;
  const media = await downloadOwnerTelegramFile(file.file_id, file.mime, name);
  if (media.bytes.length > MAX_FILE_BYTES) return "too_big";
  const sheet = await parseUpload(media.bytes, name);
  return planProductImport(shopId, sheet);
}

/** Stable hash of what the plan would write: action, SKU and changed fields per row, in SKU order. */
function planFingerprint(plan: ProductPlan): string {
  const rows = [
    ...plan.adds.map((a) => `add|${a.item.sku}|${JSON.stringify(a.item)}`),
    ...plan.updates.map((u) => `update|${u.sku}|${[...u.changed].sort().join(",")}|${JSON.stringify(u.changes)}`),
  ].sort();
  return createHash("sha256").update(rows.join("\n")).digest("hex");
}

function previewLines(lang: OwnerReplyLanguage, plan: ProductPlan): string {
  const parts = [ownerTgText(lang, "importCounts", { adds: plan.adds.length, updates: plan.updates.length, unchanged: plan.unchanged, errors: plan.errors.length })];
  const add = plan.adds.slice(0, 5).map((a) => `+ ${a.item.name} (${a.item.sku})`);
  const upd = plan.updates.slice(0, 5).map((u) => `~ ${u.sku}: ${u.changed.join(", ")}`);
  const bad = plan.errors.slice(0, 3).map((e) => `! row ${e.row}: ${e.message}`);
  return [...parts, ...add, ...upd, ...bad].join("\n");
}

/** A product file sent as a document: show a preview, then wait for Confirm. Nothing is written here. */
async function handleDocument(stored: StoredSession, doc: { fileId: string; mime: string; name: string; size: number | null }): Promise<void> {
  const lang = await replyLanguage(stored.shopId);
  if (!isSheetFile(doc.name, doc.mime)) {
    await sendOwnerMessage(stored.chatId, ownerTgText(lang, "unsupportedFile"));
    return;
  }
  // getFile only serves 20 MB, and the import itself stops at 5 MB. Check the declared size before downloading.
  if (doc.size != null && (doc.size > MAX_FILE_BYTES || doc.size > OWNER_TG_MAX_DOWNLOAD_BYTES)) {
    await sendOwnerMessage(stored.chatId, ownerTgText(lang, "fileTooBig"));
    return;
  }
  await quietly(sendOwnerTyping(stored.chatId));
  try {
    const plan = await planFromTelegramFile(stored.shopId, { file_id: doc.fileId, name: doc.name, mime: doc.mime });
    if (plan === "too_big") {
      await sendOwnerMessage(stored.chatId, ownerTgText(lang, "fileTooBig"));
      return;
    }
    if (plan.unmapped_required.length > 0) {
      await sendOwnerMessage(stored.chatId, ownerTgText(lang, "importNeedsColumns", { cols: plan.unmapped_required.join(", ") }));
      return;
    }
    if (plan.adds.length + plan.updates.length === 0) {
      await sendOwnerMessage(stored.chatId, `${ownerTgText(lang, "importNothing")}${plan.errors.length ? `\n${previewLines(lang, plan)}` : ""}`);
      return;
    }
    const text = ownerTgText(lang, "importAsk", { file: doc.name, lines: previewLines(lang, plan) });
    await askConfirm(stored, text, { import: { file_id: doc.fileId, name: doc.name, mime: doc.mime, adds: plan.adds.length, updates: plan.updates.length, fingerprint: planFingerprint(plan) } });
  } catch (err) {
    if (err instanceof HttpError) {
      await quietly(sendOwnerMessage(stored.chatId, ownerTgText(lang, err.status === 413 ? "fileTooBig" : "fileUnreadable")));
      return;
    }
    await replyError(stored.chatId, err);
  }
}

/** Confirm re-reads the file and re-plans. If the plan no longer matches the preview, nothing is written. */
async function runImportDecision(stored: StoredSession, imp: PendingImport, confirm: boolean): Promise<void> {
  const lang = await replyLanguage(stored.shopId);
  await quietly(saveSession(stored));
  if (!confirm) {
    await sendOwnerMessage(stored.chatId, ownerTgText(lang, "importCancelled"));
    return;
  }
  try {
    const plan = await planFromTelegramFile(stored.shopId, { file_id: imp.file_id, name: imp.name, mime: imp.mime });
    if (plan === "too_big" || plan.unmapped_required.length > 0 || plan.adds.length !== imp.adds || plan.updates.length !== imp.updates || planFingerprint(plan) !== imp.fingerprint) {
      await sendOwnerMessage(stored.chatId, ownerTgText(lang, "importChanged"));
      return;
    }
    const done = await applyProductPlan(stored.shopId, plan);
    await sendOwnerMessage(
      stored.chatId,
      ownerTgText(lang, "importDone", { added: done.added, updated: done.updated, failed: done.failed.length ? ownerTgText(lang, "importFailed", { n: done.failed.length }) : "" }),
    );
  } catch (err) {
    await replyError(stored.chatId, err, true);
  }
}

async function handleCallback(stored: StoredSession, event: Extract<OwnerTgEvent, { kind: "callback" }>): Promise<void> {
  const match = /^(ok|no):([0-9a-f]{12})$/.exec(event.data);
  // Atomic claim: only one concurrent callback gets the row back, so a double tap runs the action once.
  const pending = match ? await claimPending(stored.chatId, match[2]) : null;
  if (!match || !pending) {
    await quietly(answerOwnerCallback(event.callbackId, "That request is no longer active."));
    if (event.messageId != null) await quietly(clearOwnerKeyboard(stored.chatId, event.messageId));
    return;
  }
  await quietly(answerOwnerCallback(event.callbackId));
  if (event.messageId != null) await quietly(clearOwnerKeyboard(stored.chatId, event.messageId));
  await runDecision(stored, pending, match[1] === "ok");
}

/** Runs an already claimed pending action: confirm applies it, otherwise it is cancelled. */
async function runDecision(stored: StoredSession, pending: StoredPending, confirm: boolean): Promise<void> {
  stored.pending = null;
  await quietly(sendOwnerTyping(stored.chatId));
  if (pending.import) {
    await runImportDecision(stored, pending.import, confirm);
    return;
  }
  try {
    if (pending.undo) {
      if (!confirm) {
        await quietly(saveSession(stored));
        await sendOwnerMessage(stored.chatId, ownerTgText(await replyLanguage(stored.shopId), "undoCancelled"));
        return;
      }
      const lang = await replyLanguage(stored.shopId);
      await quietly(saveSession(stored));
      try {
        const undone = await undoLastCatalogueChange(stored.shopId, { actionId: pending.undo_action_id });
        await sendOwnerMessage(stored.chatId, ownerTgText(lang, "undoDone", { summary: String(undone.summary ?? "") }));
      } catch (err) {
        if (err instanceof HttpError && err.status === 404) await sendOwnerMessage(stored.chatId, ownerTgText(lang, "undoNothing"));
        else if (err instanceof HttpError && err.status === 409) await sendOwnerMessage(stored.chatId, err.message);
        else await replyError(stored.chatId, err, true);
      }
      return;
    }
    const result = await runWithProgress(stored, "", null, {
      confirm_action: confirm ? pending.action : null,
      cancel_pending: !confirm,
    });
    await deliverOrWarn(stored, confirm ? "[confirmed]" : "[cancelled]", result);
  } catch (err) {
    await quietly(saveSession(stored));
    await replyError(stored.chatId, err, confirm);
  }
}

/** Entry point for one parsed update. Per-message failures are handled here and never thrown. */
export async function handleOwnerTelegramEvent(event: OwnerTgEvent): Promise<void> {
  await loadTelegramConfig();
  if (alreadySeen(event.updateId)) return;
  const chatId = event.chatId;
  try {
    const stored = await loadSession(chatId);
    if (event.kind === "callback") {
      if (!stored) {
        await quietly(answerOwnerCallback(event.callbackId, "Locked. Send the owner password first."));
        return;
      }
      await handleCallback(stored, event);
      return;
    }
    if (stored) {
      await handleUnlockedMessage(stored, event);
      return;
    }
    // Locked chat: only a text message can be a password attempt.
    const cmd = command(event.text);
    if (cmd === "/start" || cmd === "/help") {
      await sendOwnerMessage(chatId, PROMPT);
      return;
    }
    if (cmd === "/logout" || cmd === "/lock" || cmd === "/new") {
      await sendOwnerMessage(chatId, "This chat is locked. Send the owner password to unlock.");
      return;
    }
    if (!event.text || event.voice || event.photo) {
      await sendOwnerMessage(chatId, "This chat is locked. Send the owner password first.");
      return;
    }
    await handlePasswordAttempt(chatId, event.messageId, event.text);
  } catch (err) {
    await replyError(chatId, err);
  }
}
