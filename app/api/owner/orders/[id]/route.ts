import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../../lib/owner-auth";
import { applyOwnerOrderAction } from "../../../../../lib/order-actions";
import { httpFailure } from "../../../../../lib/orders";
import { parseOwnerAction } from "../../../../../lib/rules/order-lifecycle";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/** Owner-only (proxy requires the owner cookie). Body: { action: "confirm" | "mark_paid" | "cancel" | "put_on_credit", reason?, method? ("cash" | "upi", for mark_paid of an udhaar order) }. */
export async function POST(request: Request, context: Context) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as { action?: unknown; reason?: unknown; method?: unknown } | null;
    const action = parseOwnerAction(body?.action);
    if (!action) {
      return NextResponse.json({ error: "action must be confirm, mark_paid, cancel, or put_on_credit" }, { status: 400 });
    }
    const reason = typeof body?.reason === "string" ? body.reason : undefined;
    const method = body?.method === "upi" ? "upi" : body?.method === "cash" ? "cash" : undefined;
    return NextResponse.json(await applyOwnerOrderAction(id, action, { reason, method }));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
