import { NextResponse } from "next/server";
import { createVendor, listVendors } from "../../../lib/owner-ops";
import { httpFailure } from "../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const vendors = await listVendors(shopId);
    return NextResponse.json({ vendors });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "JSON body is required" }, { status: 400 });
    const record = body as Record<string, unknown>;
    if (typeof record.shop_id !== "string") return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const vendor = await createVendor(record.shop_id, record);
    return NextResponse.json(vendor, { status: 201 });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
