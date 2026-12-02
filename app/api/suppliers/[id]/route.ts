import { NextResponse } from "next/server";
import { updateVendor } from "../../../../lib/owner-ops";
import { httpFailure } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "JSON body is required" }, { status: 400 });
    const vendor = await updateVendor(id, body as Record<string, unknown>);
    return NextResponse.json(vendor);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
