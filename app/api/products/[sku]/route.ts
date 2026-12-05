import { NextResponse } from "next/server";
import { httpFailure } from "../../../../lib/orders";
import { getProductBySku, updateProduct, type ProductInput } from "../../../../lib/products";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function asInput(body: Record<string, unknown>): ProductInput {
  const aliases = Array.isArray(body.aliases)
    ? body.aliases.map((item) => String(item)).filter(Boolean)
    : typeof body.aliases === "string"
      ? body.aliases
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : undefined;
  const priceRupees =
    typeof body.price_rupees === "number"
      ? body.price_rupees
      : body.price_rupees != null && body.price_rupees !== ""
        ? Number(body.price_rupees)
        : undefined;
  const onHand =
    typeof body.on_hand === "number"
      ? body.on_hand
      : body.on_hand != null && body.on_hand !== ""
        ? Number(body.on_hand)
        : undefined;
  const safetyDays =
    typeof body.safety_days === "number"
      ? body.safety_days
      : body.safety_days != null && body.safety_days !== ""
        ? Number(body.safety_days)
        : undefined;
  return {
    sku: typeof body.sku === "string" ? body.sku : undefined,
    name: typeof body.name === "string" ? body.name : undefined,
    aliases,
    unit: typeof body.unit === "string" ? body.unit : undefined,
    price_paise: typeof body.price_paise === "number" ? body.price_paise : undefined,
    cost_paise: body.cost_paise === null ? null : typeof body.cost_paise === "number" ? body.cost_paise : undefined,
    price_rupees: priceRupees != null && Number.isFinite(priceRupees) ? priceRupees : undefined,
    on_hand: onHand != null && Number.isFinite(onHand) ? onHand : undefined,
    safety_days: safetyDays != null && Number.isFinite(safetyDays) ? safetyDays : undefined,
    supplier_id: typeof body.supplier_id === "string" ? body.supplier_id : undefined,
    active: typeof body.active === "boolean" ? body.active : undefined,
  };
}

export async function GET(request: Request, context: { params: Promise<{ sku: string }> }) {
  try {
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const { sku } = await context.params;
    const product = await getProductBySku(shopId, decodeURIComponent(sku));
    return NextResponse.json({ product });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ sku: string }> }) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "JSON body is required" }, { status: 400 });
    }
    const record = body as Record<string, unknown>;
    if (typeof record.shop_id !== "string" || !record.shop_id.trim()) {
      return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    }
    const { sku } = await context.params;
    const product = await updateProduct(record.shop_id.trim(), decodeURIComponent(sku), asInput(record), {
      source: "manual",
    });
    return NextResponse.json({ product });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
