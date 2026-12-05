import { NextResponse } from "next/server";
import { pageResult, parsePageParams, wantsPage } from "../../../lib/pagination";
import { countActivity, listActivity } from "../../../lib/owner-ops";
import { httpFailure } from "../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const params = new URL(request.url).searchParams;
    if (wantsPage(params)) {
      const page = parsePageParams(params);
      const [items, total] = await Promise.all([listActivity(shopId, page), countActivity(shopId)]);
      return NextResponse.json({ activity: items, ...pageResult(items, total, page) });
    }
    const activity = await listActivity(shopId);
    return NextResponse.json({ activity });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
