import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../../lib/owner-auth";
import { httpFailure } from "../../../../../lib/orders";
import { parsePageParams } from "../../../../../lib/pagination";
import { addCredit, getCustomerLedger, recordPayment } from "../../../../../lib/udhaar";
import { rupeesToPaise } from "../../../../../lib/udhaar-input";
import { sendReminderNow } from "../../../../../lib/udhaar-reminders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ customerId: string }> };

/** Owner-only. One customer's balance and ledger entries (newest first): ?shop_id&limit&offset. */
export async function GET(request: Request, context: Context) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const { customerId } = await context.params;
    const params = new URL(request.url).searchParams;
    const shopId = params.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const ledger = await getCustomerLedger(shopId, customerId, parsePageParams(params));
    return NextResponse.json(ledger);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

/**
 * Owner-only. Body: { shop_id, action: "add_credit" | "record_payment" | "send_reminder", amount_rupees?, method? ("cash" | "upi"), note? }.
 * The desk asks for confirmation before calling this.
 */
export async function POST(request: Request, context: Context) {
  try {
    if (!hasValidOwnerSession(await cookies())) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const { customerId } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const shopId = typeof body?.shop_id === "string" ? body.shop_id.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const note = typeof body?.note === "string" ? body.note : null;
    if (body?.action === "add_credit") {
      return NextResponse.json(await addCredit(shopId, customerId, rupeesToPaise(body.amount_rupees), { note, createdBy: "owner" }));
    }
    if (body?.action === "record_payment") {
      const method = body.method === "upi" ? "upi" : body.method === "cash" ? "cash" : null;
      if (!method) return NextResponse.json({ error: "method must be cash or upi" }, { status: 400 });
      return NextResponse.json(await recordPayment(shopId, customerId, rupeesToPaise(body.amount_rupees), method, { note, createdBy: "owner" }));
    }
    if (body?.action === "send_reminder") {
      return NextResponse.json(await sendReminderNow(shopId, customerId));
    }
    return NextResponse.json({ error: "action must be add_credit, record_payment, or send_reminder" }, { status: 400 });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
