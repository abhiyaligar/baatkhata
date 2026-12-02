import { NextResponse } from "next/server";
import { confirmReorder, httpFailure } from "../../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: { id: string } | Promise<{ id: string }> };

export async function POST(_request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const result = await confirmReorder(id);
    return NextResponse.json(result);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
