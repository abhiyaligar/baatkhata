import { parseTelegramBotKind } from "./channels";
import { loadTelegramConfig, ownerBotTokenValue } from "./telegram-config";
import { sendTelegramText } from "./webhooks/telegram";

/**
 * Send to the owner's saved Telegram chat with the bot that chat belongs to. A chat id from the owner bot only
 * works with the owner bot token, so shop_channels.telegram_bot decides the token. Rows saved before that column
 * existed are 'user' and keep using the customer bot. Throws a plain Error when Telegram refuses.
 */
export async function sendTelegramToOwner(saved: Record<string, unknown>, text: string): Promise<void> {
  const chatId = String(saved.telegram_chat_id ?? "");
  if (parseTelegramBotKind(saved.telegram_bot) !== "owner") {
    await sendTelegramText(chatId, text);
    return;
  }
  await loadTelegramConfig();
  const token = ownerBotTokenValue();
  if (!token) throw new Error("The owner bot token is not set on the server.");
  await sendTelegramText(chatId, text, token);
}
