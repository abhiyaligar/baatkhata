import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { cronSecretMatches } from "../../../../lib/cron-auth";
import { sendDailySummary } from "../../../../lib/daily-summary";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { httpFailure } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Send the owner's daily summary to Telegram (or WhatsApp). Callable by a scheduler with
 * `Authorization: Bearer $CRON_SECRET`, or by a signed-in owner. Scheduling is infra: docs/infrastructure.md.
 */
export async function POST(request: Request) {
  try {
    const allowed =
      cronSecretMatches(request.headers.get("authorization")) || hasValidOwnerSession(await cookies());
    if (!allowed) return NextResponse.json({ error: "Owner PIN or cron secret required" }, { status: 401 });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const shopId =
      typeof body?.shop_id === "string" && body.shop_id.trim()
        ? body.shop_id.trim()
        : process.env.NEXT_PUBLIC_SHOP_ID?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json(await sendDailySummary(shopId));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
