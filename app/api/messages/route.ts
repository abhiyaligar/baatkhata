import { NextResponse } from "next/server";
import { httpFailure, listMessages } from "../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const shopId = url.searchParams.get("shop_id")?.trim() ?? "";
    const audience = url.searchParams.get("audience")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const messages = await listMessages(shopId, audience);
    return NextResponse.json(messages);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
