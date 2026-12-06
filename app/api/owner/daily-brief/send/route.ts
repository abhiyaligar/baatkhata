import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { sendDailySummary } from "../../../../../lib/daily-summary";
import { HttpError } from "../../../../../lib/http-error";
import { hasValidOwnerSession } from "../../../../../lib/owner-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Owner-only. Body: { shop_id }. Sends today's brief now through the same path the scheduler uses and answers with a
 * plain sentence. Never returns provider errors or secrets; the status stays 200 so the panel can show the sentence.
 */
export async function POST(request: Request) {
  if (!hasValidOwnerSession(await cookies())) return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
  if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
  try {
    const sent = await sendDailySummary(shopId);
    return NextResponse.json({ sent: true, channel: sent.channel, message: `Brief sent on ${sent.channel === "telegram" ? "Telegram" : "WhatsApp"}.` });
  } catch (err) {
    console.warn(`[daily-brief] test send failed: ${err instanceof Error ? err.name : "unknown"}`);
    const reason =
      err instanceof HttpError && err.status === 400
        ? err.message
        : "The channel did not accept it. Check the channel settings and try again.";
    return NextResponse.json({ sent: false, channel: null, message: `The brief was not sent. ${reason}` });
  }
}
