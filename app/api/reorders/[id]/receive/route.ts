import { NextResponse } from "next/server";
import { receiveReorder } from "../../../../../lib/owner-ops";
import { httpFailure } from "../../../../../lib/orders";
import { HttpError } from "../../../../../lib/http-error";
import { rupeesToPaise } from "../../../../../lib/udhaar-input";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    const qty = body && typeof body === "object" && typeof (body as { qty?: unknown }).qty === "number"
      ? (body as { qty: number }).qty
      : undefined;
    // Optional: { bill: { amount_rupees, bill_no?, due_date? (YYYY-MM-DD) } } records the vendor bill with the delivery.
    const rawBill = body && typeof body === "object" ? (body as { bill?: unknown }).bill : undefined;
    let bill: { amountPaise: number; billNo: string | null; dueDate: string | null } | null = null;
    if (rawBill != null) {
      if (typeof rawBill !== "object") throw new HttpError(400, "bill must be an object");
      const fields = rawBill as Record<string, unknown>;
      bill = {
        amountPaise: rupeesToPaise(fields.amount_rupees),
        billNo: typeof fields.bill_no === "string" ? fields.bill_no : null,
        dueDate: typeof fields.due_date === "string" ? fields.due_date : null,
      };
    }
    return NextResponse.json(await receiveReorder(id, qty, bill));
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
