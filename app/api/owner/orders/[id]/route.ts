import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../../lib/owner-auth";
import { applyOwnerOrderAction } from "../../../../../lib/order-actions";
import { httpFailure } from "../../../../../lib/orders";
import { parseOwnerAction } from "../../../../../lib/rules/order-lifecycle";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/** Owner-only (proxy requires the owner cookie). Body: { action: "confirm" | "mark_paid" | "cancel", reason? }. */
export async function POST(request: Request, context: Context) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as { action?: unknown; reason?: unknown } | null;
    const action = parseOwnerAction(body?.action);
    if (!action) {
      return NextResponse.json({ error: "action must be confirm, mark_paid, or cancel" }, { status: 400 });
    }
    const reason = typeof body?.reason === "string" ? body.reason : undefined;
    return NextResponse.json(await applyOwnerOrderAction(id, action, { reason }));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
