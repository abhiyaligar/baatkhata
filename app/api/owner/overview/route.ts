import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { httpFailure } from "../../../../lib/orders";
import { overviewCardData, parseRequestedCards } from "../../../../lib/overview-data";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. Compact data (top 5 plus totals) for only the requested cards: ?shop_id&cards=a,b. */
export async function GET(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const params = new URL(request.url).searchParams;
    const shopId = params.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const cards = parseRequestedCards(params.get("cards"));
    return NextResponse.json({ cards: await overviewCardData(shopId, cards) });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
