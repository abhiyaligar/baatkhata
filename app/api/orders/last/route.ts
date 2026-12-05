import { NextResponse } from "next/server";
import { lastOrderForCustomer } from "../../../../lib/customer-order-actions";
import { requireCustomerSession } from "../../../../lib/customer-session";
import { httpFailure } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The signed-in customer's last placed order as reorder text. */
export async function GET() {
  try {
    const session = await requireCustomerSession();
    const last = await lastOrderForCustomer(session.shopId, session.customerId);
    if (!last) return NextResponse.json({ error: "No earlier order to repeat" }, { status: 404 });
    return NextResponse.json({ order_id: last.orderId, text: last.text, lines: last.lines });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
