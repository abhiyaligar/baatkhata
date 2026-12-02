import { NextResponse } from "next/server";
import { httpFailure, runReorders } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const shopId = body && typeof body === "object" ? (body as { shop_id?: unknown }).shop_id : undefined;
    if (typeof shopId !== "string" || !shopId.trim()) {
      return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    }
    const reorders = await runReorders(shopId.trim());
    return NextResponse.json(reorders);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
