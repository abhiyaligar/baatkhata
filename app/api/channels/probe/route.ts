import { NextResponse } from "next/server";
import { probeChannel } from "../../../../lib/owner-ops";
import { httpFailure } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const shopId = body && typeof body === "object" && typeof (body as { shop_id?: unknown }).shop_id === "string"
      ? (body as { shop_id: string }).shop_id
      : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json(await probeChannel(shopId));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
