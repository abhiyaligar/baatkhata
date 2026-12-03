import { NextResponse } from "next/server";
import { httpFailure, restockSku } from "../../../../lib/orders";
import { notifyVendorForReorder } from "../../../../lib/owner-ops";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * One-tap restock from Owner stock alerts.
 * Confirms (or reuses) the SKU draft, then soft-fails vendor Telegram/email when secrets are unset.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "JSON body is required" }, { status: 400 });
    }
    const record = body as Record<string, unknown>;
    const shopId = typeof record.shop_id === "string" ? record.shop_id.trim() : "";
    const sku = typeof record.sku === "string" ? record.sku.trim() : "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    if (!sku) return NextResponse.json({ error: "sku is required" }, { status: 400 });

    const result = await restockSku(shopId, sku);
    const reorder = result.reorder as Record<string, unknown> | undefined;
    const reorderId = typeof reorder?.id === "string" ? reorder.id : null;
    const vendor_notify = reorderId
      ? await notifyVendorForReorder(reorderId, { requireSend: false })
      : { ok: true, sent: false, skipped: true, channel: "none", error: null, message: null };

    return NextResponse.json({ ...result, vendor_notify });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
