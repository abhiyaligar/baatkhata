import { NextResponse } from "next/server";
import { processBotInbound } from "../../../../lib/bot-inbound";
import { missingBotEnv } from "../../../../lib/channels";
import { httpFailure } from "../../../../lib/orders";
import { loadWhatsAppInbound, verifyWhatsAppChallenge, verifyWhatsAppSignature } from "../../../../lib/webhooks/whatsapp";
import { loadWhatsAppConfig } from "../../../../lib/whatsapp-config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  await loadWhatsAppConfig();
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
  await loadWhatsAppConfig();
  // The signature covers the exact bytes Meta sent, so read the raw text before parsing.
  const raw = await request.text().catch(() => "");
  const signature = verifyWhatsAppSignature(raw, request.headers.get("x-hub-signature-256"));
  if (!signature.ok) return NextResponse.json({ error: signature.error }, { status: signature.status });

  const gap = missingBotEnv("whatsapp");
  if (gap) return NextResponse.json({ error: gap }, { status: 503 });

  try {
    let body: unknown = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }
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
