import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../../../lib/owner-auth";
import { httpFailure } from "../../../../../../lib/orders";
import { reverseEntry } from "../../../../../../lib/vendor-payables";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ entryId: string }> };

/** Owner-only. Reverse one vendor ledger entry by adding the opposite one. Body: { shop_id, note? }. */
export async function POST(request: Request, context: Context) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const { entryId } = await context.params;
    const body = (await request.json().catch(() => null)) as { shop_id?: unknown; note?: unknown } | null;
    const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const note = typeof body?.note === "string" ? body.note : null;
    return NextResponse.json(await reverseEntry(shopId, entryId, { note, createdBy: "owner" }));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
