import { NextResponse } from "next/server";
import { expireStalePaymentChoices } from "../../../lib/order-actions";
import { pageResult, parsePageParams, wantsPage } from "../../../lib/pagination";
import { ORDER_STATUS_FILTERS } from "../../../lib/analytics";
import { countOrders, countPendingOrders, httpFailure, listOrders } from "../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    try {
      await expireStalePaymentChoices(shopId);
    } catch (err) {
      console.error("payment-choice expiry failed", err instanceof Error ? err.message : err);
    }
    const params = new URL(request.url).searchParams;
    if (wantsPage(params)) {
      const page = parsePageParams(params);
      const status = params.get("status")?.trim() ?? "all";
      if (!(ORDER_STATUS_FILTERS as readonly string[]).includes(status)) {
        return NextResponse.json({ error: "unknown status filter" }, { status: 400 });
      }
      const filter = { q: (params.get("q") ?? "").slice(0, 100), status };
      const [items, total, pending] = await Promise.all([
        listOrders(shopId, page, filter),
        countOrders(shopId, filter),
        countPendingOrders(shopId),
      ]);
      return NextResponse.json({ orders: items, pending_total: pending, ...pageResult(items, total, page) });
    }
    const orders = await listOrders(shopId);
    return NextResponse.json({ orders });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
