import { NextResponse } from "next/server";
import { listCustomers } from "../../../lib/customers";
import { httpFailure } from "../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const customers = await listCustomers(shopId);
    return NextResponse.json({ customers });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
