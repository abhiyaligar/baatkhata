import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { saveMatchCorrection } from "../../../../lib/owner-learning";
import { httpFailure } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner maps a customer phrase to a SKU. Saved as an alias; matching stays in code. */
export async function POST(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
    const sku = typeof body?.sku === "string" ? body.sku.trim() : "";
    if (!shopId || !sku) return NextResponse.json({ error: "shop_id and sku are required" }, { status: 400 });
    return NextResponse.json(await saveMatchCorrection(shopId, sku, body?.phrase));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
