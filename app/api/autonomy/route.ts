import { NextResponse } from "next/server";
import { getAutonomy } from "../../../lib/owner-ops";
import { httpFailure, updateAutonomy } from "../../../lib/orders";

export async function GET(request: Request) {
  try {
    const shopId = new URL(request.url).searchParams.get("shop_id")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const rule = await getAutonomy(shopId);
    if (!rule) return NextResponse.json({ error: "Autonomy rule not found" }, { status: 404 });
    return NextResponse.json(rule);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "JSON body is required" }, { status: 400 });
    }
    const record = body as Record<string, unknown>;
    if (typeof record.shop_id !== "string") {
      return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    }
    if (typeof record.enabled !== "boolean") {
      return NextResponse.json({ error: "enabled must be a boolean" }, { status: 400 });
    }
    if (record.supplier_id !== null && typeof record.supplier_id !== "string") {
      return NextResponse.json({ error: "supplier_id must be a uuid or null" }, { status: 400 });
    }
    if (typeof record.max_paise !== "number") {
      return NextResponse.json({ error: "max_paise must be an integer number of paise" }, { status: 400 });
    }
    if (typeof record.min_confidence !== "number") {
      return NextResponse.json({ error: "min_confidence must be a number" }, { status: 400 });
    }
    if (record.daily_cap_paise !== undefined && record.daily_cap_paise !== null && typeof record.daily_cap_paise !== "number") {
      return NextResponse.json({ error: "daily_cap_paise must be an integer number of paise or null" }, { status: 400 });
    }
    let skuRules: Array<{ sku: string; blocked: boolean; maxPaise: number | null }> | undefined;
    if (record.sku_rules !== undefined) {
      if (!Array.isArray(record.sku_rules)) {
        return NextResponse.json({ error: "sku_rules must be an array" }, { status: 400 });
      }
      skuRules = [];
      for (const item of record.sku_rules) {
        const entry = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
        const max = entry?.max_paise ?? null;
        if (!entry || typeof entry.sku !== "string" || typeof entry.blocked !== "boolean" || (max !== null && typeof max !== "number")) {
          return NextResponse.json({ error: "sku_rules entries need sku, blocked and max_paise" }, { status: 400 });
        }
        skuRules.push({ sku: entry.sku, blocked: entry.blocked, maxPaise: max });
      }
    }
    const rule = await updateAutonomy({
      dailyCapPaise: (record.daily_cap_paise as number | null | undefined) ?? null,
      skuRules,
      shopId: record.shop_id,
      enabled: record.enabled,
      supplierId: record.supplier_id,
      maxPaise: record.max_paise,
      minConfidence: record.min_confidence,
    });
    return NextResponse.json(rule);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
