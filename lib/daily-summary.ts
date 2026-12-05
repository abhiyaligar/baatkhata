import { channelGap, parseChannel } from "./channels";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { listUnmatchedPhrases } from "./owner-learning";
import { getChannel, getOwnerAnalytics } from "./owner-ops";
import { listReorders } from "./orders";
import { buildReorderPriorities, type PriorityAlert } from "./reorder-priority";
import { sendTelegramText } from "./webhooks/telegram";
import { sendWhatsAppText } from "./webhooks/whatsapp";

export type DailySummaryInput = {
  shopName: string;
  day: string;
  orderCount: number;
  orderValueDisplay: string;
  heldCount: number;
  heldDisplay: string;
  needsReorder: Array<{ name: string; on_hand: number; suggested_qty: number }>;
  draftsWaiting: number;
  poOpen: number;
  unmatched: Array<{ phrase: string; count: number }>;
};

/** Plain text for Telegram or WhatsApp. No AI call: every number comes from the database. */
export function buildDailySummary(input: DailySummaryInput): string {
  const lines = [`${input.shopName} summary for ${input.day}`];
  lines.push(`Sales today: ${input.orderCount} order${input.orderCount === 1 ? "" : "s"}, ${input.orderValueDisplay}.`);
  if (input.heldCount > 0) lines.push(`Held at the counter: ${input.heldCount} (${input.heldDisplay}).`);
  if (input.needsReorder.length > 0) {
    lines.push(`Needs a reorder (${input.needsReorder.length}):`);
    for (const row of input.needsReorder.slice(0, 5)) {
      lines.push(`- ${row.name}: ${row.on_hand} left, suggest ${row.suggested_qty}`);
    }
    if (input.needsReorder.length > 5) lines.push(`- and ${input.needsReorder.length - 5} more`);
  } else {
    lines.push("Nothing new needs a reorder.");
  }
  if (input.draftsWaiting > 0) lines.push(`Reorder drafts waiting for your approval: ${input.draftsWaiting}.`);
  if (input.poOpen > 0) lines.push(`Purchase orders waiting for delivery: ${input.poOpen}.`);
  if (input.unmatched.length > 0) {
    const top = input.unmatched.slice(0, 3).map((row) => `"${row.phrase}" x${row.count}`).join(", ");
    lines.push(`Phrases we could not match: ${top}. Teach them in the owner desk.`);
  }
  return lines.join("\n");
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export async function composeDailySummary(shopId: string, shopName: string): Promise<string> {
  const analytics = await getOwnerAnalytics(shopId);
  const daily = record(analytics.daily);
  const held = record(analytics.paid_held);
  const alerts = (Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : []).map((raw): PriorityAlert => {
    const row = record(raw);
    return {
      sku: String(row.sku ?? ""),
      name: String(row.name ?? ""),
      on_hand: Number(row.on_hand ?? 0),
      reason: String(row.reason ?? ""),
      suggested_qty: Number(row.suggested_qty ?? 0),
    };
  });
  const reorders = await listReorders(shopId);
  const rows = buildReorderPriorities(
    alerts,
    reorders.map((row) => ({
      id: String(row.id),
      sku: String(row.sku),
      status: String(row.status),
      suggested_qty: Number(row.suggested_qty ?? 0),
    })),
  );
  const unmatched = await listUnmatchedPhrases(shopId, 3);
  return buildDailySummary({
    shopName,
    day: String(daily.day ?? new Date().toISOString().slice(0, 10)),
    orderCount: Number(daily.order_count ?? 0),
    orderValueDisplay: String(daily.order_value_display ?? "₹0.00"),
    heldCount: Number(held.held_count ?? 0),
    heldDisplay: String(held.held_display ?? "₹0.00"),
    needsReorder: rows.filter((row) => row.state === "needs_draft"),
    draftsWaiting: rows.filter((row) => row.state === "draft_pending").length,
    poOpen: rows.filter((row) => row.state === "po_open").length,
    unmatched,
  });
}

/**
 * Why the summary cannot be sent right now, or null when it can. Shared by the cron route path
 * (sendDailySummary) and the Owner AI send_owner_summary tool so both report the same problem.
 */
export async function summaryChannelGap(shopId: string): Promise<string | null> {
  const saved = await getChannel(shopId);
  const channel = parseChannel(saved.channel);
  if (channel === "none") return "No Telegram chat is set up for this shop. Choose a channel in the owner desk first.";
  if (channel === "telegram" && !String(saved.telegram_chat_id ?? "").trim()) {
    return "No Telegram chat is configured for this shop. Add the chat id in the owner desk first.";
  }
  return channelGap(channel);
}

/** Send today's summary to the owner on the shop's saved channel (Telegram or WhatsApp). */
export async function sendDailySummary(shopId: string): Promise<{ ok: true; channel: string; sent: true }> {
  const saved = await getChannel(shopId);
  const channel = parseChannel(saved.channel);
  if (channel === "none") throw new HttpError(400, "Choose WhatsApp or Telegram first.");
  const gap = channelGap(channel);
  if (gap) throw new HttpError(400, gap);
  const shop = await getPool().query(`SELECT name FROM shops WHERE id = $1`, [shopId]);
  const text = await composeDailySummary(shopId, String(shop.rows[0]?.name ?? "Your shop"));
  try {
    if (channel === "telegram") {
      await sendTelegramText(String(saved.telegram_chat_id ?? ""), text);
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
