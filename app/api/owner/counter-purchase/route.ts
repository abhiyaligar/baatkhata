import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { httpFailure } from "../../../../lib/orders";
import { createCounterPurchase, parseCounterPurchaseBody } from "../../../../lib/owner-counter-purchase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Owner-only. Records stock bought at the counter.
 * Body: { shop_id, vendor_id? | supplier_name, add_to_vendor_list?: boolean (default true), payment: "cash"|"upi"|"credit",
 *         lines: [{ sku, qty, unit_cost_paise, line_total_paise? }] }.
 * Stock, cost, stock ledger, vendor and vendor payables change in one transaction.
 */
export async function POST(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const purchase = await createCounterPurchase(shopId, parseCounterPurchaseBody(body, "web"));
    return NextResponse.json({ purchase }, { status: 201 });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
