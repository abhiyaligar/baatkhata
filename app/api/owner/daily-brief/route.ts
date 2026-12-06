import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getBriefSettings, getLastBriefSend, saveBriefSettings } from "../../../../lib/daily-brief-settings";
import { summaryChannelGap } from "../../../../lib/daily-summary";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { httpFailure } from "../../../../lib/orders";
import { getChannel } from "../../../../lib/owner-ops";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function view(shopId: string) {
  const channel = await getChannel(shopId);
  return {
    ...(await getBriefSettings(shopId)),
    channel: channel.channel,
    telegram_bot: channel.telegram_bot,
    channel_gap: await summaryChannelGap(shopId),
    last_send: await getLastBriefSend(shopId),
  };
}

/** Owner-only. ?shop_id. Daily brief settings, the channel it goes to (with the gap message when none) and the last send. */
export async function GET(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json(await view(shopId));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

/** Owner-only. Body: { shop_id, enabled?: boolean, send_time?: "HH:MM" }. */
export async function PUT(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "JSON body is required" }, { status: 400 });
    const shopId = typeof body.shop_id === "string" ? body.shop_id.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    await saveBriefSettings(shopId, body);
    return NextResponse.json(await view(shopId));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
