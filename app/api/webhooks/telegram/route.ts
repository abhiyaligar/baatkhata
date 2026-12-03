import { NextResponse } from "next/server";
import { processBotInbound } from "../../../../lib/bot-inbound";
import { missingBotEnv } from "../../../../lib/channels";
import { httpFailure } from "../../../../lib/orders";
import { loadTelegramInbound, telegramSecretOk } from "../../../../lib/webhooks/telegram";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  // Soft-fail: missing Telegram secrets do not take down Counter; this route alone reports the gap.
  const gap = missingBotEnv("telegram");
  if (gap) {
    return NextResponse.json({ ok: false, skipped: true, error: gap }, { status: 503 });
  }

  if (!telegramSecretOk(request.headers.get("x-telegram-bot-api-secret-token"))) {
    return NextResponse.json({ error: "Telegram webhook secret did not match TELEGRAM_WEBHOOK_SECRET." }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => null);
    const inbound = await loadTelegramInbound(body);
    if (!inbound) {
      // Non-message updates (edited captions without content, etc.) must ack.
      return NextResponse.json({ ok: true, ignored: true });
    }
    const result = await processBotInbound({
      channel: "telegram",
      remoteId: inbound.remoteId,
      text: inbound.text,
      audio: inbound.audio,
      image: inbound.image,
    });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    const failure = httpFailure(err);
    // Ack transport errors that are not config gaps so Telegram does not hammer retries
    // for a single bad message, but surface missing-token and bad-request clearly.
    if (failure.status === 503 || failure.status === 400 || failure.status === 403) {
      return NextResponse.json(
        failure.status === 503 ? { ok: false, skipped: true, ...failure.body } : failure.body,
        { status: failure.status },
      );
    }
    if (failure.status >= 500) {
      return NextResponse.json(failure.body, { status: failure.status });
    }
    return NextResponse.json({ ok: false, error: failure.body.error }, { status: 200 });
  }
}
