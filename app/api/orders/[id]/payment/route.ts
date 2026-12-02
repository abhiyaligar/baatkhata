import { NextResponse } from "next/server";
import { httpFailure, payOrder } from "../../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: { id: string } | Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    const method = body && typeof body === "object" ? (body as { method?: unknown }).method : undefined;
    if (method !== "counter" && method !== "upi") {
      return NextResponse.json({ error: "method must be counter or upi" }, { status: 400 });
    }
    const result = await payOrder(id, method);
    return NextResponse.json(result);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
