import { NextResponse } from "next/server";
import { loadTelegramConfig } from "../../../../lib/telegram-config";
import { loadWhatsAppConfig } from "../../../../lib/whatsapp-config";
import { processBotInbound } from "../../../../lib/bot-inbound";
import {
  channelInboundReady,
  missingBotEnv,
  parseTelegramChatId,
  type BotChannel,
} from "../../../../lib/channels";
import { httpFailure, HttpError } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Owner-only deepen path for live bot order→pay when the webhook secret is not
 * on the agent. Runs the same processBotInbound pipeline the Telegram webhook uses
 * (token must already be on the server). WhatsApp stays optional.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "JSON body is required" }, { status: 400 });
    }
    const record = body as Record<string, unknown>;
    const shopId = typeof record.shop_id === "string" ? record.shop_id.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });

    await loadTelegramConfig();

    await loadWhatsAppConfig();
    const channel = parseBotChannel(record.channel);
    const gap = missingBotEnv(channel);
    if (gap || !channelInboundReady(channel)) {
      throw new HttpError(503, gap || missingBotEnv(channel) || `${channel} inbound is not ready`);
    }

    const text = typeof record.text === "string" ? record.text.trim() : "";
    if (!text) return NextResponse.json({ error: "text is required" }, { status: 400 });

    const remoteId = resolveRemoteId(channel, record.remote_id);
    const skipReply = record.skip_reply !== false;

    const result = await processBotInbound({
      channel,
      remoteId,
      text,
      audio: null,
      image: null,
      skipReply,
    });
    return NextResponse.json({ ok: true, shop_id: shopId, result });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(
      failure.status === 503 ? { ok: false, skipped: true, ...failure.body } : failure.body,
      { status: failure.status },
    );
  }
}

function parseBotChannel(value: unknown): BotChannel {
  if (value === "telegram" || value === "whatsapp") return value;
  throw new HttpError(400, "channel must be telegram or whatsapp");
}

function resolveRemoteId(channel: BotChannel, value: unknown): string {
  if (channel === "telegram") {
    if (value == null || value === "") {
      // Synthetic numeric chat id for owner E2E (reply skipped by default).
      return String(-(900_000_000 + (Date.now() % 99_000_000)));
    }
    try {
      const parsed = parseTelegramChatId(value);
      if (!parsed) throw new Error("telegram remote_id is required");
      return parsed;
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : "telegram remote_id must be numeric");
    }
  }
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value == null || value === "") return `e2e-${Date.now()}`;
  throw new HttpError(400, "whatsapp remote_id must be a string");
}
