import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { hasValidOwnerSession } from "../../../lib/owner-auth";
import { getShop, httpFailure, updateShopProfile } from "../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const shopId = new URL(request.url).searchParams.get("shop_id");
    const shop = await getShop(shopId);
    return NextResponse.json(shop);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

export async function PUT(request: Request) {
  try {
    const jar = await cookies();
    if (!hasValidOwnerSession(jar)) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const body = await request.json().catch(() => null);
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "JSON body is required" }, { status: 400 });
    }
    const record = body as Record<string, unknown>;
    const shopId = typeof record.shop_id === "string" && record.shop_id.trim() ? record.shop_id.trim() : null;
    const shop = await updateShopProfile(shopId, record);
    return NextResponse.json({ shop });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
