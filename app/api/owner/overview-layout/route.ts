import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { httpFailure } from "../../../../lib/orders";
import { DEFAULT_LAYOUT, OVERVIEW_CARD_IDS } from "../../../../lib/overview-cards";
import { getOverviewLayout, resetOverviewLayout, saveOverviewLayout } from "../../../../lib/overview-layout";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const meta = { default: DEFAULT_LAYOUT, catalogue: OVERVIEW_CARD_IDS };

async function guard(): Promise<NextResponse | null> {
  if (!hasValidOwnerSession(await cookies())) return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
  return null;
}

function shopParam(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Owner-only. The shop's Overview layout plus the default and the list of known card ids: ?shop_id. */
export async function GET(request: Request) {
  try {
    const denied = await guard();
    if (denied) return denied;
    const shopId = shopParam(new URL(request.url).searchParams.get("shop_id"));
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json({ cards: await getOverviewLayout(shopId), ...meta });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

/** Owner-only. Save the layout: { shop_id, cards: [ids] }. Unknown ids are dropped. */
export async function PUT(request: Request) {
  try {
    const denied = await guard();
    if (denied) return denied;
    const body = await request.json().catch(() => null);
    const record = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const shopId = shopParam(record.shop_id);
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json({ cards: await saveOverviewLayout(shopId, record.cards), ...meta });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

/** Owner-only. Reset to the default layout: ?shop_id. */
export async function DELETE(request: Request) {
  try {
    const denied = await guard();
    if (denied) return denied;
    const shopId = shopParam(new URL(request.url).searchParams.get("shop_id"));
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json({ cards: await resetOverviewLayout(shopId), ...meta });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
