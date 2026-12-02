import { NextResponse } from "next/server";
import { receiveReorder } from "../../../../../lib/owner-ops";
import { httpFailure } from "../../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    const qty = body && typeof body === "object" && typeof (body as { qty?: unknown }).qty === "number"
      ? (body as { qty: number }).qty
      : undefined;
    return NextResponse.json(await receiveReorder(id, qty));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
