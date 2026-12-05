import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { listUnmatchedPhrases } from "../../../../lib/owner-learning";
import { httpFailure } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json({ phrases: await listUnmatchedPhrases(shopId) });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
