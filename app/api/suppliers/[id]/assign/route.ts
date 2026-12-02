import { NextResponse } from "next/server";
import { assignSku } from "../../../../../lib/owner-ops";
import { httpFailure } from "../../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    const sku = body && typeof body === "object" && typeof (body as { sku?: unknown }).sku === "string" ? (body as { sku: string }).sku : "";
    const product = await assignSku(id, sku);
    return NextResponse.json(product);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
