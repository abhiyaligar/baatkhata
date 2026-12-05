import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { composeDailySummary } from "../../../../../lib/daily-summary";
import { hasValidOwnerSession } from "../../../../../lib/owner-auth";
import { httpFailure } from "../../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. ?shop_id. Renders the brief that would be sent now. Sends nothing and writes nothing. */
export async function GET(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json({ text: await composeDailySummary(shopId) });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
