import { NextResponse } from "next/server";
import { OWNER_TOKEN_GAP, ownerBotEnv } from "../../../../lib/channels";
import { loadTelegramConfig } from "../../../../lib/telegram-config";
import { handleOwnerTelegramEvent } from "../../../../lib/owner-telegram";
import { describeOwnerTelegramUpdate, ownerTelegramSecretOk } from "../../../../lib/webhooks/telegram-owner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner AI over Telegram (@baatkhataownerbot). Separate from the customer bot route. */
export async function POST(request: Request) {
  await loadTelegramConfig();
  // Soft-fail: a missing token never takes Counter down. This route alone reports the gap.
  if (!ownerBotEnv().token) {
    return NextResponse.json(
      { ok: false, skipped: true, error: OWNER_TOKEN_GAP },
      { status: 503 },
    );
  }
  // Unlike the customer bot, the secret is required. It is the only thing proving the caller is Telegram.
  if (!ownerTelegramSecretOk(request.headers.get("x-telegram-bot-api-secret-token"))) {
    return NextResponse.json({ error: "Telegram webhook secret missing or did not match." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const event = describeOwnerTelegramUpdate(body);
  if (!event) return NextResponse.json({ ok: true, ignored: true });
  // Always ack once the update is accepted so Telegram does not retry a failing message.
  await handleOwnerTelegramEvent(event);
  return NextResponse.json({ ok: true });
}
