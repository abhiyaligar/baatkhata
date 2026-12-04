import { NextResponse } from "next/server";
import { getPool } from "../../../../../lib/db";
import { httpFailure, payOrder } from "../../../../../lib/orders";
import { payMethodFromChoice } from "../../../../../lib/payment-choice";
import { requireCustomerSession } from "../../../../../lib/customer-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: { id: string } | Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const session = await requireCustomerSession();
    const { id } = await context.params;
    const owned = await getPool().query(
      `SELECT id FROM orders WHERE id = $1 AND customer_id = $2 AND shop_id = $3`,
      [id, session.customerId, session.shopId],
    );
    if (owned.rows.length === 0) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    const body = await request.json().catch(() => null);
    const raw = body && typeof body === "object" ? (body as { method?: unknown }).method : undefined;
    // Structured PayChoice button selection — not free-text parsing.
    const method = payMethodFromChoice(raw);
    if (!method) {
      return NextResponse.json({ error: "method must be counter or upi" }, { status: 400 });
    }
    const result = await payOrder(id, method);
    return NextResponse.json(result);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
