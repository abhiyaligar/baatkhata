import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { httpFailure } from "../../../../lib/orders";
import { createOwnerCounterSale, parseCounterSaleBody } from "../../../../lib/owner-counter-sale";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Owner-only. Rings up a counter sale the owner took in person.
 * Body: { shop_id, customer_name, phone, email?, lines: [{ sku, qty, unit_price_paise? }],
 * payment: "cash" | "upi" | "cod" | "udhaar", mark_paid?: boolean }.
 */
export async function POST(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const input = parseCounterSaleBody(body);
    const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json(await createOwnerCounterSale(shopId, input), { status: 201 });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
