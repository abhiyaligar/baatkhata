import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../../../lib/owner-auth";
import { messageCustomerAboutOrder } from "../../../../../../lib/order-actions";
import { httpFailure } from "../../../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/** Owner-only. Body: { message: string }. Posts into the customer's chat thread. */
export async function POST(request: Request, context: Context) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as { message?: unknown } | null;
    return NextResponse.json(await messageCustomerAboutOrder(id, body?.message));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
