import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../../lib/owner-auth";
import { httpFailure } from "../../../../../lib/orders";
import { parsePageParams } from "../../../../../lib/pagination";
import { rupeesToPaise } from "../../../../../lib/udhaar-input";
import { addBill, parseCreditDays, parseMethod, recordPayment, setCreditDays, vendorAccount } from "../../../../../lib/vendor-payables";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ vendorId: string }> };

/** Owner-only. One vendor's balance, aging and ledger entries (newest first): ?shop_id&limit&offset. */
export async function GET(request: Request, context: Context) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const { vendorId } = await context.params;
    const params = new URL(request.url).searchParams;
    const shopId = params.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    return NextResponse.json(await vendorAccount(shopId, vendorId, parsePageParams(params)));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

/**
 * Owner-only. Body: { shop_id, action: "add_bill" | "record_payment" | "set_credit_days", amount_rupees?, method?
 * ("cash" | "upi" | "bank" | "cheque"), bill_no?, due_date? (YYYY-MM-DD), reorder_id?, advance? (true to allow paying more
 * than is owed), reference?, credit_days?, note? }. The desk asks for confirmation before calling this.
 */
export async function POST(request: Request, context: Context) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const { vendorId } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const note = typeof body?.note === "string" ? body.note : null;
    if (body?.action === "add_bill") {
      return NextResponse.json(
        await addBill(shopId, vendorId, rupeesToPaise(body.amount_rupees), {
          note,
          createdBy: "owner",
          reorderId: typeof body.reorder_id === "string" && body.reorder_id ? body.reorder_id : null,
          billNo: typeof body.bill_no === "string" ? body.bill_no : null,
          dueDate: typeof body.due_date === "string" ? body.due_date : null,
        }),
      );
    }
    if (body?.action === "record_payment") {
      return NextResponse.json(
        await recordPayment(shopId, vendorId, rupeesToPaise(body.amount_rupees), parseMethod(body.method), {
          note,
          createdBy: "owner",
          advance: body.advance === true,
          reference: typeof body.reference === "string" ? body.reference : null,
        }),
      );
    }
    if (body?.action === "set_credit_days") {
      return NextResponse.json(await setCreditDays(shopId, vendorId, parseCreditDays(body.credit_days), { createdBy: "owner" }));
    }
    return NextResponse.json({ error: "action must be add_bill, record_payment, or set_credit_days" }, { status: 400 });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
