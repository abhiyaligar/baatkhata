import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../../lib/owner-auth";
import { httpFailure } from "../../../../../lib/orders";
import { isCustomerUdhaarEnabled, setCustomerUdhaarEnabled } from "../../../../../lib/udhaar";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. Whether customers may ask for udhaar in the counter chat (default off). ?shop_id */
export async function GET(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json({ customer_enabled: await isCustomerUdhaarEnabled(shopId) });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

/** Owner-only. Body: { shop_id, customer_enabled: boolean }. */
export async function POST(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const body = (await request.json().catch(() => null)) as { shop_id?: unknown; customer_enabled?: unknown } | null;
    const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    if (typeof body?.customer_enabled !== "boolean") return NextResponse.json({ error: "customer_enabled must be true or false" }, { status: 400 });
    await setCustomerUdhaarEnabled(shopId, body.customer_enabled);
    return NextResponse.json({ customer_enabled: body.customer_enabled });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
