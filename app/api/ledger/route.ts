import { NextResponse } from "next/server";
import { listLedger } from "../../../lib/owner-ops";
import { httpFailure } from "../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const ledger = await listLedger(shopId);
    return NextResponse.json({ ledger });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
