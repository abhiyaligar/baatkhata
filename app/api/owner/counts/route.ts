import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { countPendingOrders, countPendingReorders, httpFailure } from "../../../../lib/orders";
import { getOwnerAnalytics } from "../../../../lib/owner-ops";
import { listBalances } from "../../../../lib/udhaar";
import { payablesTotals } from "../../../../lib/vendor-payables";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Owner-only. Just the numbers behind the desk nav badges: ?shop_id. One small response instead of
 * loading the drafts, orders, alerts, udhaar and payables lists on every desk visit.
 */
export async function GET(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const [shelf, orders, analytics, udhaar, payables] = await Promise.all([
      countPendingReorders(shopId),
      countPendingOrders(shopId),
      getOwnerAnalytics(shopId),
      listBalances(shopId, { limit: 1, offset: 0 }),
      payablesTotals(shopId),
    ]);
    return NextResponse.json({
      shelf,
      orders,
      stock: Number(analytics.stock_alert_count ?? 0),
      udhaar: udhaar.total,
      payables: payables.vendors_owed,
      payables_overdue: payables.vendors_overdue,
    });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
