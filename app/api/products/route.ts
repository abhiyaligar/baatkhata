import { NextResponse } from "next/server";
import { httpFailure } from "../../../lib/orders";
import { pageResult, parsePageParams, wantsPage } from "../../../lib/pagination";
import { createProduct, listProducts, listProductsPage, type ProductInput } from "../../../lib/products";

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
  const num = (value: unknown): number | undefined => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
  };
  return {
    sku: typeof body.sku === "string" ? body.sku : undefined,
    name: typeof body.name === "string" ? body.name : undefined,
    aliases,
    unit: typeof body.unit === "string" ? body.unit : undefined,
    price_paise: num(body.price_paise),
    price_rupees: num(body.price_rupees),
    on_hand: num(body.on_hand),
    safety_days: num(body.safety_days),
    supplier_id: typeof body.supplier_id === "string" ? body.supplier_id : undefined,
    active: typeof body.active === "boolean" ? body.active : undefined,
  };
}

export async function GET(request: Request) {
  try {
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const params = new URL(request.url).searchParams;
    if (wantsPage(params) || params.has("q")) {
      const page = parsePageParams(params);
      const { items, total } = await listProductsPage(shopId, { ...page, q: params.get("q") ?? "" });
      return NextResponse.json({ products: items, ...pageResult(items, total, page) });
    }
    const products = await listProducts(shopId);
    return NextResponse.json({ products });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "JSON body is required" }, { status: 400 });
    }
    const record = body as Record<string, unknown>;
    if (typeof record.shop_id !== "string" || !record.shop_id.trim()) {
      return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    }
    const product = await createProduct(record.shop_id.trim(), asInput(record), { source: "manual" });
    return NextResponse.json({ product }, { status: 201 });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
