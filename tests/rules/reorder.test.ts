import { describe, expect, it } from "vitest";
import { planReorder } from "../../lib/rules/reorder";
import type { DailyQty } from "../../lib/rules/types";

function week(qty: number, isObserved = true): DailyQty[] {
  return Array.from({ length: 7 }, () => ({ qty, isObserved }));
}

describe("planReorder", () => {
  it("suggests a reorder when days of cover are below lead time plus safety", () => {
    const dailyQty = week(2, true);
    const before = dailyQty.map((day) => ({ ...day }));

    const plan = planReorder({
      onHand: 4,
      dailyQty,
      leadTimeDays: 3,
      safetyDays: 4,
      unitPricePaise: 2500,
    });

    expect(dailyQty).toEqual(before);
    expect(plan.avgDaily).toBe(2);
    expect(plan.daysCover).toBe(2);
    expect(plan.shouldReorder).toBe(true);
    expect(plan.suggestedQty).toBe(10);
    expect(plan.confidence).toBe(1);
    expect(plan.lineCostPaise).toBe(25000);
    expect(plan.explanation).toContain("Days of cover are 2");
    expect(plan.explanation).toContain("Suggested qty is 10");
  });

  it("does not reorder when average daily qty is 0", () => {
    const plan = planReorder({
      onHand: 8,
      dailyQty: week(0, true),
      leadTimeDays: 2,
      safetyDays: 3,
      unitPricePaise: 1800,
    });

    expect(plan.avgDaily).toBe(0);
    expect(plan.daysCover).toBeNull();
    expect(plan.shouldReorder).toBe(false);
    expect(plan.suggestedQty).toBe(0);
    expect(plan.lineCostPaise).toBe(0);
    expect(plan.confidence).toBe(1);
    expect(plan.explanation.toLowerCase()).toContain("days of cover");
    expect(plan.explanation).toContain("Suggested qty is 0");
  });

  it("reports confidence of 2/7 and still suggests a reorder when cover is short", () => {
    const dailyQty: DailyQty[] = [
      { qty: 7, isObserved: true },
      { qty: 7, isObserved: true },
      { qty: 0, isObserved: false },
      { qty: 0, isObserved: false },
      { qty: 0, isObserved: false },
      { qty: 0, isObserved: false },
      { qty: 0, isObserved: false },
    ];

    const plan = planReorder({
      onHand: 2,
      dailyQty,
      leadTimeDays: 2,
      safetyDays: 3,
      unitPricePaise: 100,
    });

    expect(plan.avgDaily).toBe(2);
    expect(plan.daysCover).toBe(1);
    expect(plan.confidence).toBe(2 / 7);
    expect(plan.shouldReorder).toBe(true);
    expect(plan.suggestedQty).toBe(8);
    expect(plan.explanation).toContain("Days of cover are 1");
    expect(plan.explanation).toContain("Suggested qty is 8");
  });

  it("does not reorder when days of cover meet lead time plus safety", () => {
    const plan = planReorder({
      onHand: 30,
      dailyQty: week(2, true),
      leadTimeDays: 3,
      safetyDays: 4,
      unitPricePaise: 500,
    });

    expect(plan.daysCover).toBe(15);
    expect(plan.shouldReorder).toBe(false);
    expect(plan.suggestedQty).toBe(0);
    expect(plan.explanation).toContain("Days of cover are 15");
    expect(plan.explanation).toContain("Suggested qty is 0");
  });

  it("rounds the suggested qty up to a whole unit", () => {
    const dailyQty: DailyQty[] = [
      { qty: 1, isObserved: true },
      { qty: 1, isObserved: true },
      { qty: 1, isObserved: true },
      { qty: 1, isObserved: true },
      { qty: 1, isObserved: true },
      { qty: 1, isObserved: true },
      { qty: 2, isObserved: true },
    ];

    const plan = planReorder({
      onHand: 1,
      dailyQty,
      leadTimeDays: 1,
      safetyDays: 2,
      unitPricePaise: 100,
    });

    expect(plan.avgDaily).toBeCloseTo(8 / 7);
    expect(plan.daysCover).toBeCloseTo(0.875);
    expect(plan.shouldReorder).toBe(true);
    expect(plan.suggestedQty).toBe(3);
    expect(plan.lineCostPaise).toBe(300);
  });

  it("does not mutate a frozen daily qty list", () => {
    const dailyQty = Object.freeze(
      week(1, true).map((day) => Object.freeze({ ...day })),
    );

    expect(() =>
      planReorder({
        onHand: 1,
        dailyQty,
        leadTimeDays: 1,
        safetyDays: 1,
        unitPricePaise: 50,
      }),
    ).not.toThrow();
  });

  it("rejects a window that is not 7 days", () => {
    expect(() =>
      planReorder({
        onHand: 1,
        dailyQty: [{ qty: 1, isObserved: true }],
        leadTimeDays: 1,
        safetyDays: 1,
        unitPricePaise: 50,
      }),
    ).toThrow(/7 days/);
  });
});
