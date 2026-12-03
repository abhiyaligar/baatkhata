import { NextResponse } from "next/server";
import { processBotInbound } from "../../../../lib/bot-inbound";
import { missingBotEnv } from "../../../../lib/channels";
import { httpFailure } from "../../../../lib/orders";
import { loadWhatsAppInbound, verifyWhatsAppChallenge } from "../../../../lib/webhooks/whatsapp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const verified = verifyWhatsAppChallenge(new URL(request.url).searchParams);
  if (!verified.ok) {
    return NextResponse.json({ error: verified.error }, { status: verified.status });
  }
  return new NextResponse(verified.challenge, {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function POST(request: Request) {
  const gap = missingBotEnv("whatsapp");
  if (gap) return NextResponse.json({ error: gap }, { status: 503 });

  try {
    const body = await request.json().catch(() => null);
    const inbound = await loadWhatsAppInbound(body);
    if (!inbound) {
      return NextResponse.json({ ok: true, ignored: true });
    }
    const result = await processBotInbound({
      channel: "whatsapp",
      remoteId: inbound.remoteId,
      text: inbound.text,
      audio: inbound.audio,
      image: inbound.image,
    });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    const failure = httpFailure(err);
    if (failure.status >= 500 || failure.status === 400 || failure.status === 403 || failure.status === 503) {
      return NextResponse.json(failure.body, { status: failure.status });
    }
    return NextResponse.json({ ok: false, error: failure.body.error }, { status: 200 });
  }
}
