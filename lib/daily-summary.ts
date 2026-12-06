import { channelGap, parseChannel, parseTelegramBotKind } from "./channels";
import { parseChatLanguagePreference } from "./chat-language-preference";
import { buildBriefData, renderBrief } from "./daily-brief";
import { getPool } from "./db";
import { loadTelegramConfig } from "./telegram-config";
import { loadWhatsAppConfig } from "./whatsapp-config";
import { HttpError } from "./http-error";
import { getChannel } from "./owner-ops";
import { sendTelegramToOwner } from "./owner-channel-send";
import { sendWhatsAppText } from "./webhooks/whatsapp";

/**
 * The owner summary is the daily brief (lib/daily-brief.ts): same content for the scheduler, the cron route,
 * the Owner AI send_owner_summary tool and the preview. No AI call: every number comes from the database.
 */
export async function composeDailySummary(shopId: string, _shopName?: string): Promise<string> {
  const row = await getPool().query(`SELECT owner_language FROM shops WHERE id = $1`, [shopId]);
  const language = parseChatLanguagePreference(row.rows[0]?.owner_language, "hi");
  return renderBrief(await buildBriefData(shopId), language);
}

/**
 * Why the summary cannot be sent right now, or null when it can. Shared by the cron route path
 * (sendDailySummary) and the Owner AI send_owner_summary tool so both report the same problem.
 */
export async function summaryChannelGap(shopId: string): Promise<string | null> {
  await loadTelegramConfig();
  await loadWhatsAppConfig();
  const saved = await getChannel(shopId);
  const channel = parseChannel(saved.channel);
  if (channel === "none") return "No Telegram chat is set up for this shop. Choose a channel in the owner desk first.";
  if (channel === "telegram" && !String(saved.telegram_chat_id ?? "").trim()) {
    return "No Telegram chat is configured for this shop. Add the chat id in the owner desk first.";
  }
  return channelGap(channel, parseTelegramBotKind(saved.telegram_bot));
}

/** Send today's summary to the owner on the shop's saved channel (Telegram or WhatsApp). */
export async function sendDailySummary(shopId: string): Promise<{ ok: true; channel: string; sent: true }> {
  await loadTelegramConfig();
  await loadWhatsAppConfig();
  const saved = await getChannel(shopId);
  const channel = parseChannel(saved.channel);
  if (channel === "none") throw new HttpError(400, "Choose WhatsApp or Telegram first.");
  const gap = channelGap(channel, parseTelegramBotKind(saved.telegram_bot));
  if (gap) throw new HttpError(400, gap);
  const text = await composeDailySummary(shopId);
  try {
    if (channel === "telegram") {
      await sendTelegramToOwner(saved, text);
    } else {
      const to = String(saved.owner_phone ?? "");
      if (!to.replace(/\D/g, "")) throw new HttpError(400, "The shop has no owner phone for WhatsApp.");
      await sendWhatsAppText(to, text);
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, err instanceof Error ? err.message : "Channel did not accept the summary.");
  }
  return { ok: true, channel, sent: true };
}
