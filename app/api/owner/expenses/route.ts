import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { httpFailure } from "../../../../lib/orders";
import { parsePageParams } from "../../../../lib/pagination";
import { HttpError } from "../../../../lib/http-error";
import { addExpense, expenseTotals, isExpenseCategory, listExpenses, monthRange, parseExpenseBody } from "../../../../lib/owner-expenses";
import { periodProfit } from "../../../../lib/owner-profit";
import { shopCalendar } from "../../../../lib/shop-calendar";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Owner-only. Expenses for one month (default this month, shop time), newest first.
 * ?shop_id&month=YYYY-MM&category&limit&offset. Totals (overall, by category, by day) cover the whole month and category filter. profit holds Counter profit and Actual profit for the whole month (all categories).
 */
export async function GET(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const params = new URL(request.url).searchParams;
    const shopId = params.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const month = params.get("month")?.trim() || shopCalendar().today.slice(0, 7);
    const range = monthRange(month);
    const categoryRaw = params.get("category")?.trim() ?? "";
    if (categoryRaw && !isExpenseCategory(categoryRaw)) throw new HttpError(400, "Unknown category");
    const category = isExpenseCategory(categoryRaw) ? categoryRaw : null;
    const page = parsePageParams(params);
    const [list, totals, profit] = await Promise.all([
      listExpenses(shopId, { ...range, category, limit: page.limit, offset: page.offset }),
      expenseTotals(shopId, range.from, range.to, category),
      periodProfit(shopId, range.from, range.to),
    ]);
    return NextResponse.json({ month, expenses: list.items, total: list.total, limit: list.limit, offset: list.offset, totals, profit });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

/** Owner-only. Body: { shop_id, amount_rupees, category, note?, paid_by?: "cash"|"upi", spent_on?: YYYY-MM-DD }. */
export async function POST(request: Request) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const expense = await addExpense(shopId, parseExpenseBody(body, "web"));
    return NextResponse.json({ expense }, { status: 201 });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
