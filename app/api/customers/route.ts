import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../lib/owner-auth";
import { pageResult, parsePageParams, wantsPage } from "../../../lib/pagination";
import { countCustomers, listCustomers, mergeCustomers, setCustomerArchived } from "../../../lib/customers";
import { HttpError } from "../../../lib/http-error";
import { httpFailure } from "../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const shopId = params.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const includeArchived = params.get("include_archived") === "true";
    if (wantsPage(params)) {
      const page = parsePageParams(params);
      const options = {
        q: (params.get("q") ?? "").slice(0, 100),
        sort: params.get("sort") ?? undefined,
        dir: params.get("dir") ?? undefined,
      };
      const [items, total] = await Promise.all([
        listCustomers(shopId, includeArchived, page, options),
        countCustomers(shopId, includeArchived, options),
      ]);
      return NextResponse.json({ customers: items, ...pageResult(items, total, page) });
    }
    const customers = await listCustomers(shopId, includeArchived);
    return NextResponse.json({ customers });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

/** Owner-only. Body: { shop_id, action: "archive" | "unarchive" | "merge", id, into? }. */
export async function POST(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!shopId || !id) throw new HttpError(400, "shop_id and id are required");
    if (body?.action === "archive" || body?.action === "unarchive") {
      await setCustomerArchived(shopId, id, body.action === "archive");
      return NextResponse.json({ id, archived: body.action === "archive" });
    }
    if (body?.action === "merge") {
      const into = typeof body.into === "string" ? body.into.trim() : "";
      if (!into) throw new HttpError(400, "into is required to merge");
      return NextResponse.json(await mergeCustomers(shopId, into, id));
    }
    throw new HttpError(400, "action must be archive, unarchive, or merge");
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
