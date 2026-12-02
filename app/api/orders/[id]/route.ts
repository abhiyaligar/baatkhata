import { NextResponse } from "next/server";
import { getOrder, httpFailure } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: { id: string } | Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const order = await getOrder(id);
    if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
    return NextResponse.json(order);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
