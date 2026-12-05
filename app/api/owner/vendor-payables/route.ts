import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { httpFailure } from "../../../../lib/orders";
import { parsePageParams } from "../../../../lib/pagination";
import { payablesTotals, vendorDues } from "../../../../lib/vendor-payables";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SORTS = ["balance", "name", "oldest", "due", "overdue"] as const;

/**
 * Owner-only. Vendors the shop owes: ?shop_id&q&sort(balance|name|oldest|due|overdue)&dir&overdue=1&limit&offset.
 * Includes total_outstanding_paise and total_overdue_paise for every match, plus whole-shop totals.
 */
export async function GET(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const params = new URL(request.url).searchParams;
    const shopId = params.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const page = parsePageParams(params);
    const sort = SORTS.find((item) => item === params.get("sort")) ?? "balance";
    const dir = params.get("dir") === "asc" ? "asc" : params.get("dir") === "desc" ? "desc" : undefined;
    const overdueOnly = params.get("overdue") === "1" || params.get("overdue") === "true";
    const result = await vendorDues(shopId, { q: params.get("q") ?? "", sort, dir, overdueOnly, limit: page.limit, offset: page.offset });
    return NextResponse.json({
      vendors: result.items,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      total_outstanding_paise: result.total_outstanding_paise,
      total_overdue_paise: result.total_overdue_paise,
      shop_totals: await payablesTotals(shopId),
    });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
