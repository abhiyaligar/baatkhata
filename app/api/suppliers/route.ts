import { NextResponse } from "next/server";
import { createVendor, listVendors, listVendorsPage } from "../../../lib/owner-ops";
import { httpFailure } from "../../../lib/orders";
import { parsePageParams, wantsPage } from "../../../lib/pagination";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Without limit/offset: every vendor ({ vendors }). With them: one page ({ vendors, total, limit, offset }), optional ?q search. */
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const shopId = params.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    if (wantsPage(params)) {
      const result = await listVendorsPage(shopId, parsePageParams(params), params.get("q") ?? "");
      return NextResponse.json({ vendors: result.items, total: result.total, limit: result.limit, offset: result.offset });
    }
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
