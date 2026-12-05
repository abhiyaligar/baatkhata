import { NextResponse } from "next/server";
import { setOrderFulfillment } from "../../../../../lib/customer-order-actions";
import { requireCustomerSession } from "../../../../../lib/customer-session";
import { httpFailure } from "../../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: { id: string } | Promise<{ id: string }> };

export async function PUT(request: Request, context: Context) {
  try {
    const session = await requireCustomerSession();
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    const record = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const result = await setOrderFulfillment({
      orderId: id,
      shopId: session.shopId,
      customerId: session.customerId,
      fulfillment: record.fulfillment,
      deliveryNote: record.delivery_note,
    });
    return NextResponse.json(result);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
