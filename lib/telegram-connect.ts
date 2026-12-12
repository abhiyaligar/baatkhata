import { providerFailureMessage } from "./channels";
import { HttpError } from "./http-error";
import { publicBaseUrl } from "./site-url";
import {
  loadTelegramConfig,
  ownerBotTokenValue,
  ownerWebhookSecret,
  resetTelegramConfigCache,
  userBotToken,
  userWebhookSecret,
  WEBHOOK_PATH,
  type TelegramBot,
} from "./telegram-config";

export type ConnectResult = {
  ok: true;
  bot_username: string | null;
  webhook_url: string;
  pending_update_count: number;
  last_error_message: string | null;
};

type TgBody = { ok?: boolean; result?: Record<string, unknown>; description?: string } | null;

const USER_BOT_COMMANDS = [
  { command: "new", description: "Start a fresh conversation" },
  { command: "login", description: "Log in by sharing your phone number" },
  { command: "logout", description: "Log out of this chat" },
  { command: "language", description: "Change chat language, e.g. /language kannada" },
];

/** Owner bot command menu. Keep in step with HELP in lib/owner-telegram.ts. */
export const OWNER_BOT_COMMANDS = [
  { command: "low", description: "What stock is running low" },
  { command: "po", description: "Draft a vendor PO for the lowest stock" },
  { command: "profit", description: "Counter profit and Actual profit this week" },
  { command: "expense", description: "Record a counter expense, e.g. /expense 50 tea" },
  { command: "sell", description: "Ring up a counter sale, e.g. /sell Ravi 2 Parle-G cash" },
  { command: "buy", description: "Record stock bought at the counter, e.g. /buy 10 atta 230 Sharma" },
  { command: "udhaar", description: "Who owes you money" },
  { command: "tools", description: "What Owner AI can do" },
  { command: "scheduled", description: "Daily brief schedule and last send" },
  { command: "undo", description: "Undo the last catalogue change" },
  { command: "brief", description: "Send today's daily brief now" },
  { command: "link", description: "Send the daily brief to this chat" },
  { command: "new", description: "Start a fresh conversation" },
  { command: "language", description: "Change chat language, e.g. /language kannada" },
  { command: "logout", description: "Lock this chat" },
  { command: "help", description: "Show all commands" },
];

/** One Bot API call. The URL holds the token, so it is never logged and fetch errors are replaced by a plain message. */
async function tgCall(token: string, method: string, payload?: Record<string, unknown>): Promise<TgBody> {
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload ?? {}),
    });
  } catch {
    throw new HttpError(502, "Could not reach Telegram. Try again in a moment.");
  }
  const body = (await response.json().catch(() => null)) as TgBody;
  if (!response.ok || !body?.ok) {
    throw new HttpError(502, providerFailureMessage("Telegram", body, "Telegram did not accept the request."));
  }
  return body;
}

/** Check the effective token with getMe, point Telegram at this deployment with setWebhook, then read getWebhookInfo. */
export async function connectTelegramBot(bot: unknown): Promise<ConnectResult> {
  if (bot !== "user" && bot !== "owner") throw new HttpError(400, "bot must be user or owner.");
  const which: TelegramBot = bot;
  resetTelegramConfigCache();
  await loadTelegramConfig();
  const token = which === "user" ? userBotToken() : ownerBotTokenValue();
  const secret = which === "user" ? userWebhookSecret() : ownerWebhookSecret();
  if (!token) throw new HttpError(400, "Save a bot token first.");
  if (which === "owner" && !secret) throw new HttpError(400, "The owner bot needs a webhook secret. Save one first.");

  const me = await tgCall(token, "getMe");
  const url = publicBaseUrl() + WEBHOOK_PATH[which];
  await tgCall(token, "setWebhook", {
    url,
    ...(secret ? { secret_token: secret } : {}),
    // The owner bot handles messages and button taps only. The customer bot keeps Telegram's default.
    ...(which === "owner" ? { allowed_updates: ["message", "callback_query"] } : {}),
  });
  // The command menu is a convenience. A failure here must not fail Connect.
  try {
    await tgCall(token, "setMyCommands", { commands: which === "user" ? USER_BOT_COMMANDS : OWNER_BOT_COMMANDS });
  } catch {
    // Ignored on purpose.
  }
  const info = (await tgCall(token, "getWebhookInfo"))?.result ?? {};
  const lastError = typeof info.last_error_message === "string" && info.last_error_message ? info.last_error_message : null;
  return {
    ok: true,
    bot_username: typeof me?.result?.username === "string" ? me.result.username : null,
    webhook_url: typeof info.url === "string" && info.url ? info.url : url,
    pending_update_count: typeof info.pending_update_count === "number" ? info.pending_update_count : 0,
    last_error_message: lastError ? providerFailureMessage("Telegram", { description: lastError }, "Telegram reported a delivery error.") : null,
  };
}
