import { NextResponse } from "next/server";
import { MediaReadError, ReadInputError } from "../../../../lib/agent/read";
import { processBotInbound } from "../../../../lib/bot-inbound";
import { missingBotEnv } from "../../../../lib/channels";
import { loadTelegramConfig } from "../../../../lib/telegram-config";
import { httpFailure } from "../../../../lib/orders";
import { SieAuthError, SieConfigError, SieRequestError } from "../../../../lib/sie";
import { mediaFailedText, peerReplyLanguage } from "../../../../lib/peer-language";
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

  try {
    const inbound = await loadTelegramInbound(body);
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
      contact: inbound.contact ?? null,
    });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    const failure = httpFailure(err);
    if (isMedia) {
      // A voice note or photo that fails anywhere after the claim gets one friendly reply and a 200.
      // A non-2xx here would release nothing useful: Telegram resends the same media and the shopper
      // would get no reply, or the same reply again.
      console.warn(
        "Telegram media update failed:",
        mediaReadFailure(err) ? "read" : "other",
        err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 200) : "unknown",
      );
      try {
        // Only a read or download problem is "unreadable". Any other failure may follow saved work, so the
        // shopper is asked to check the order before resending (a resend would create a second one).
        const language = await peerReplyLanguage("telegram", described.remoteId);
        await sendTelegramText(described.remoteId, mediaReadFailure(err) ? templatesFor(language).unreadable : mediaFailedText(language));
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
