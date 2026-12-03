import { describe, expect, it } from "vitest";
import {
  buildDailySalesSnapshot,
  buildSalesSummary,
  coverForSku,
  filterOrders,
  formatCover,
  rankTopSkus,
  stockAlertsFromCover,
  type CoverRow,
} from "../lib/analytics";
import type { DailyQty } from "../lib/rules/types";

function week(qty: number, isObserved = true): DailyQty[] {
  return Array.from({ length: 7 }, () => ({ qty, isObserved }));
}

describe("filterOrders", () => {
  const orders = [
    {
      id: "a",
      status: "held_for_counter",
      customerName: "Chotu",
      rawText: "Maggi 12 wala box",
      totalDisplay: "₹48.00",
    },
    {
      id: "b",
      status: "needs_name",
      customerName: null,
      rawText: "brush and soap",
      totalDisplay: "₹12.00",
    },
    {
      id: "c",
      status: "upi_draft",
      customerName: "Ramesh",
      rawText: "atta 5kg",
      totalDisplay: "₹220.00",
    },
  ];

  it("filters by status and search text", () => {
    expect(filterOrders(orders, { status: "held_for_counter" })).toHaveLength(1);
    expect(filterOrders(orders, { query: "brush" }).map((order) => order.id)).toEqual(["b"]);
    expect(filterOrders(orders, { query: "ramesh", status: "upi_draft" }).map((order) => order.id)).toEqual(["c"]);
    expect(filterOrders(orders, { query: "missing" })).toHaveLength(0);
  });
});

describe("stock alerts and cover", () => {
  it("marks low cover and out of stock", () => {
    const low = coverForSku({
      sku: "SOAP-LUX",
      name: "Soap",
      qty: 14,
      onHand: 2,
      leadTimeDays: 2,
      safetyDays: 3,
      unitPricePaise: 100,
      dailyQty: week(2),
    });
    const empty = coverForSku({
      sku: "BRUSH",
      name: "Brush",
      qty: 0,
      onHand: 0,
      leadTimeDays: 2,
      safetyDays: 2,
      unitPricePaise: 500,
      dailyQty: week(0),
    });
    const ok = coverForSku({
      sku: "ATTA-5",
      name: "Atta",
      qty: 7,
      onHand: 40,
      leadTimeDays: 2,
      safetyDays: 3,
      unitPricePaise: 2000,
      dailyQty: week(1),
    });

    expect(low.shouldReorder).toBe(true);
    expect(formatCover(low.daysCover)).toBe("1");
    expect(ok.shouldReorder).toBe(false);

    const alerts = stockAlertsFromCover([ok, low, empty]);
    expect(alerts.map((alert) => alert.sku)).toEqual(["BRUSH", "SOAP-LUX"]);
    expect(alerts[0].reason).toBe("out_of_stock");
    expect(alerts[1].reason).toBe("low_cover");
  });

  it("ranks top SKUs by week qty", () => {
    const rows: CoverRow[] = [
      {
        sku: "A",
        name: "A",
        onHand: 1,
        avgDaily: 1,
        daysCover: 1,
        horizonDays: 4,
        shouldReorder: true,
        confidence: 1,
        weekQty: 3,
        suggestedQty: 3,
      },
      {
        sku: "B",
        name: "B",
        onHand: 1,
        avgDaily: 2,
        daysCover: 0.5,
        horizonDays: 4,
        shouldReorder: true,
        confidence: 1,
        weekQty: 10,
        suggestedQty: 7,
      },
    ];
    expect(rankTopSkus(rows, 1).map((row) => row.sku)).toEqual(["B"]);
  });

  it("builds a sales summary with display money", () => {
    const summary = buildSalesSummary({
      endDay: "2026-12-01",
      unitsSold: 42,
      observedSkuDays: 20,
      orderCount: 3,
      orderValuePaise: 12550,
    });
    expect(summary.startDay).toBe("2026-11-25");
    expect(summary.endDay).toBe("2026-12-01");
    expect(summary.orderValueDisplay).toBe("₹125.50");
  });

  it("builds a daily sales snapshot", () => {
    const daily = buildDailySalesSnapshot({
      day: "2026-12-03",
      unitsSold: 9,
      orderCount: 2,
      orderValuePaise: 4500,
    });
    expect(daily.day).toBe("2026-12-03");
    expect(daily.orderValueDisplay).toBe("₹45.00");
  });

  it("includes suggested qty on stock alerts", () => {
    const low = coverForSku({
      sku: "SOAP-LUX",
      name: "Soap",
      qty: 14,
      onHand: 2,
      leadTimeDays: 2,
      safetyDays: 3,
      unitPricePaise: 100,
      dailyQty: week(2),
    });
    expect(low.suggestedQty).toBeGreaterThan(0);
    const alerts = stockAlertsFromCover([low]);
    expect(alerts[0]?.suggestedQty).toBe(low.suggestedQty);
  });
});
