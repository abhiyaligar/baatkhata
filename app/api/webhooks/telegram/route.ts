import { NextResponse } from "next/server";
import { MediaReadError, ReadInputError } from "../../../../lib/agent/read";
import { processBotInbound } from "../../../../lib/bot-inbound";
import { missingBotEnv } from "../../../../lib/channels";
import { loadTelegramConfig } from "../../../../lib/telegram-config";
import { httpFailure } from "../../../../lib/orders";
import { SieAuthError, SieConfigError, SieRequestError } from "../../../../lib/sie";
import { templatesFor } from "../../../../lib/reply-templates";
import {
  claimTelegramUpdate,
  describeTelegramUpdate,
  loadTelegramInbound,
  releaseTelegramUpdate,
  sendTelegramText,
  telegramSecretOk,
  telegramUpdateId,
} from "../../../../lib/webhooks/telegram";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function mediaReadFailure(err: unknown): boolean {
  return (
    err instanceof MediaReadError ||
    err instanceof ReadInputError ||
    err instanceof SieConfigError ||
    err instanceof SieAuthError ||
    err instanceof SieRequestError
  );
}

export async function POST(request: Request) {
  // Soft-fail: missing Telegram secrets do not take down Counter; this route alone reports the gap.
  await loadTelegramConfig();
  const gap = missingBotEnv("telegram");
  if (gap) {
    return NextResponse.json({ ok: false, skipped: true, error: gap }, { status: 503 });
  }

  if (!telegramSecretOk(request.headers.get("x-telegram-bot-api-secret-token"))) {
    return NextResponse.json({ error: "Telegram webhook secret did not match the saved webhook secret." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const described = describeTelegramUpdate(body);
  if (!described) {
    // Non-message updates (edited captions without content, etc.) must ack.
    return NextResponse.json({ ok: true, ignored: true });
  }
  const isMedia = Boolean(described.voiceFileId || described.photoFileId);

  // A re-delivered update (Telegram retries slow webhooks) is acked without a second reply.
  const updateId = telegramUpdateId(body);
  if (!claimTelegramUpdate(updateId)) {
    return NextResponse.json({ ok: true, duplicate: true });
  }

  let downloadFailure = false;
  try {
    let inbound;
    try {
      inbound = await loadTelegramInbound(body);
    } catch (err) {
      downloadFailure = true;
      throw err;
    }
    if (!inbound) {
      return NextResponse.json({ ok: true, ignored: true });
    }
    const result = await processBotInbound({
      channel: "telegram",
      remoteId: inbound.remoteId,
      text: inbound.text,
      audio: inbound.audio,
      image: inbound.image,
      messageId: inbound.messageId,
      isPrivate: inbound.isPrivate,
    });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    const failure = httpFailure(err);
    // Only a failed download or read means "unreadable". Any other failure (for example after an order was
    // saved) keeps the normal path so the shopper is not told their media was unreadable.
    if (isMedia && (mediaReadFailure(err) || downloadFailure)) {
      // A voice note or photo that failed to download, save or read gets one friendly reply and a 200.
      // A non-2xx here makes Telegram resend the same media and the shopper gets the reply again.
      try {
        await sendTelegramText(described.remoteId, templatesFor("hinglish").unreadable);
      } catch {
        // Soft-fail: the ack below still stops the retry loop.
      }
      return NextResponse.json({ ok: false, unreadable: true });
    }
    // Text failed before any reply went out, so let Telegram deliver it again.
    releaseTelegramUpdate(updateId);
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
