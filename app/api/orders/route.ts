import { NextResponse } from "next/server";
import { expireStalePaymentChoices } from "../../../lib/order-actions";
import { httpFailure, listOrders } from "../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    try {
      await expireStalePaymentChoices(shopId);
    } catch (err) {
      console.error("payment-choice expiry failed", err instanceof Error ? err.message : err);
    }
    const orders = await listOrders(shopId);
    return NextResponse.json({ orders });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
