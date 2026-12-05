import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { httpFailure } from "../../../../lib/orders";
import { parsePageParams } from "../../../../lib/pagination";
import { listBalances } from "../../../../lib/udhaar";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SORTS = ["balance", "name", "oldest", "recent"] as const;

/** Owner-only. Customers who owe money: ?shop_id&q&sort(balance|name|oldest|recent)&dir&limit&offset. Includes total_outstanding_paise for every match. */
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
    const result = await listBalances(shopId, { q: params.get("q") ?? "", sort, dir, limit: page.limit, offset: page.offset });
    return NextResponse.json({ customers: result.items, total: result.total, limit: result.limit, offset: result.offset, total_outstanding_paise: result.total_outstanding_paise });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
