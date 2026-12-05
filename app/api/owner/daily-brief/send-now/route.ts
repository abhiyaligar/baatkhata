import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { sendDailySummary } from "../../../../../lib/daily-summary";
import { hasValidOwnerSession } from "../../../../../lib/owner-auth";
import { httpFailure } from "../../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. Body: { shop_id }. Sends the brief now on the saved channel. Does not touch the scheduler's once-a-day log. */
export async function POST(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json(await sendDailySummary(shopId));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
