import { describe, expect, it } from "vitest";
import {
  buildDailySalesSnapshot,
  bucketHourlySales,
  buildSalesSummary,
  coverForSku,
  filterOrders,
  formatCover,
  rankTopCustomers,
  rankTopSkus,
  splitPaidHeld,
  summarizeMargin,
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
        confidencePercent: 100,
        confidenceReason: "test fixture",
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
        confidencePercent: 100,
        confidenceReason: "test fixture",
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

describe("paid vs held split", () => {
  it("keeps held and UPI value out of the paid total", () => {
    const split = splitPaidHeld([
      { status: "paid", totalPaise: 10000 },
      { status: "held_for_counter", totalPaise: 5000 },
      { status: "upi_draft", totalPaise: 2500 },
      { status: "confirmed", totalPaise: 500 },
      { status: "cancelled", totalPaise: 9999 },
    ]);
    expect(split.paidPaise).toBe(10000);
    expect(split.paidCount).toBe(1);
    expect(split.heldPaise).toBe(8000);
    expect(split.heldCount).toBe(3);
    expect(split.paidDisplay).toBe("₹100.00");
  });
});

describe("rankTopCustomers", () => {
  it("sums counted orders per customer and skips anonymous and cancelled ones", () => {
    const rows = rankTopCustomers([
      { customerId: "a", customerName: "Asha", status: "paid", totalPaise: 3000 },
      { customerId: "a", customerName: "Asha", status: "held_for_counter", totalPaise: 1000 },
      { customerId: "b", customerName: "Bhim", status: "paid", totalPaise: 5000 },
      { customerId: "c", customerName: "Chai", status: "cancelled", totalPaise: 90000 },
      { customerId: null, customerName: null, status: "paid", totalPaise: 70000 },
    ]);
    expect(rows.map((row) => row.name)).toEqual(["Bhim", "Asha"]);
    expect(rows[1]).toMatchObject({ orderCount: 2, valuePaise: 4000, valueDisplay: "₹40.00" });
  });
});

describe("bucketHourlySales", () => {
  it("fills 24 buckets with counted orders only", () => {
    const buckets = bucketHourlySales([
      { hour: 9, status: "paid", totalPaise: 100 },
      { hour: 9, status: "upi_draft", totalPaise: 200 },
      { hour: 18, status: "rejected", totalPaise: 999 },
      { hour: 30, status: "paid", totalPaise: 999 },
    ]);
    expect(buckets).toHaveLength(24);
    expect(buckets[9]).toEqual({ hour: 9, orderCount: 2, valuePaise: 300 });
    expect(buckets[18].orderCount).toBe(0);
  });
});

describe("summarizeMargin", () => {
  it("is null when no line has a cost", () => {
    expect(summarizeMargin([{ revenuePaise: 1000, units: 2, costPaise: null }]).marginPaise).toBeNull();
  });

  it("uses only lines with a cost and reports coverage", () => {
    const m = summarizeMargin([
      { revenuePaise: 1000, units: 2, costPaise: 400 },
      { revenuePaise: 1000, units: 1, costPaise: null },
    ]);
    expect(m.marginPaise).toBe(200);
    expect(m.marginPercent).toBe(20);
    expect(m.coveredShare).toBe(0.5);
    expect(m.marginDisplay).toBe("₹2.00");
  });
});
