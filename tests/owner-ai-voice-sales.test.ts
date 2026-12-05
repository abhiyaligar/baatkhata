import { describe, expect, it } from "vitest";
import { OWNER_SKU_TOOLS } from "../lib/owner-assistant";
import {
  OWNER_SALES_TOOLS,
  buildDayCompare,
  buildDaySnapshot,
  buildSkuSpikeExplanation,
  median,
  resolveShopDayToken,
} from "../lib/owner-assistant-sales";

describe("owner AI sales Q&A", () => {
  it("exposes compare_sales_days and explain_sku_sales alongside catalogue tools", () => {
    const salesNames = OWNER_SALES_TOOLS.map((tool) => tool.function.name).sort();
    expect(salesNames).toEqual(["compare_sales_days", "explain_sku_sales", "weekly_sku_sales"]);
    const catalogue = new Set(OWNER_SKU_TOOLS.map((tool) => tool.function.name));
    expect(catalogue.has("create_sku")).toBe(true);
    expect(catalogue.has("compare_sales_days")).toBe(false);
  });

  it("resolves today / yesterday tokens against shop today", () => {
    expect(resolveShopDayToken("today", "2026-12-04")).toBe("2026-12-04");
    expect(resolveShopDayToken("yesterday", "2026-12-04")).toBe("2026-12-03");
    expect(resolveShopDayToken("2026-11-30", "2026-12-04")).toBe("2026-11-30");
    expect(resolveShopDayToken("nope", "2026-12-04")).toBeNull();
  });

  it("flags thin days and reports movers when comparing", () => {
    const empty = buildDaySnapshot("2026-12-01", []);
    expect(empty.thin).toBe(true);
    expect(empty.thin_reason).toMatch(/No sales_daily/);

    const a = [
      { sku: "MAGGI-12", name: "Maggi 12-pack", qty: 1, is_observed: true },
      { sku: "BISCUIT", name: "Biscuit", qty: 2, is_observed: true },
    ];
    const b = [
      { sku: "MAGGI-12", name: "Maggi 12-pack", qty: 5, is_observed: true },
      { sku: "BISCUIT", name: "Biscuit", qty: 2, is_observed: true },
    ];
    const compare = buildDayCompare("2026-11-30", "2026-12-01", a, b);
    expect(compare.delta_units).toBe(-4);
    expect(compare.top_movers[0]?.sku).toBe("MAGGI-12");
    expect(compare.top_movers[0]?.delta).toBe(-4);
    expect(compare.summary).toMatch(/2026-11-30 sold 3 units and 2026-12-01 sold 7 units, so 2026-11-30 sold 4 units FEWER/);
    expect(compare.honesty.length).toBe(0);
  });

  it("explains Maggi spikes honestly when Activity is empty", () => {
    expect(median([1, 1, 1, 8])).toBe(1);
    const series = [
      { day: "2026-11-25", qty: 1, is_observed: true },
      { day: "2026-11-26", qty: 1, is_observed: true },
      { day: "2026-11-27", qty: 1, is_observed: true },
      { day: "2026-11-28", qty: 1, is_observed: true },
      { day: "2026-11-29", qty: 1, is_observed: true },
      { day: "2026-11-30", qty: 6, is_observed: true },
    ];
    const spike = buildSkuSpikeExplanation({
      sku: "MAGGI-12",
      name: "Maggi 12-pack",
      focusDay: "2026-11-30",
      series,
      activity: [],
    });
    expect(spike.spike).toBe(true);
    expect(spike.honesty.some((line) => /do not explain|Activity/i.test(line))).toBe(true);
    expect(spike.explanation).toMatch(/do not know why|Activity/i);

    const thin = buildSkuSpikeExplanation({
      sku: "MAGGI-12",
      name: "Maggi 12-pack",
      focusDay: "2026-12-04",
      series: [{ day: "2026-12-04", qty: 2, is_observed: true }],
      activity: [],
    });
    expect(thin.honesty.some((line) => /thin history/i.test(line))).toBe(true);
  });

  it("ties a spike to nearby Activity when present", () => {
    const explained = buildSkuSpikeExplanation({
      sku: "MAGGI-12",
      name: "Maggi 12-pack",
      focusDay: "2026-11-30",
      series: [
        { day: "2026-11-28", qty: 1, is_observed: true },
        { day: "2026-11-29", qty: 1, is_observed: true },
        { day: "2026-11-30", qty: 5, is_observed: true },
      ],
      activity: [
        {
          day: "2026-11-30",
          action: "stock_adjusted",
          actor: "owner",
          detail: { sku: "MAGGI-12", delta: -4 },
        },
      ],
    });
    expect(explained.spike).toBe(true);
    expect(explained.related_activity).toHaveLength(1);
    expect(explained.explanation).toMatch(/Nearby Activity/);
  });
});
