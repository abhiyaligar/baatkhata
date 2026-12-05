import { describe, expect, it } from "vitest";
import { mayAutoCreate } from "../../lib/rules/autonomy";
import { planReorder } from "../../lib/rules/reorder";
import type { AutonomyInput, DailyQty } from "../../lib/rules/types";

function allowedInput(overrides: Partial<AutonomyInput> = {}): AutonomyInput {
  return {
    enabled: true,
    lineCostPaise: 1500,
    maxPaise: 20000,
    confidence: 1,
    minConfidence: 0.7,
    hasSales: true,
    ...overrides,
  };
}

describe("mayAutoCreate", () => {
  it("blocks confidence of 2/7 even when it clears a lower rule minimum", () => {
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
    const input = allowedInput({
      confidence: plan.confidence,
      minConfidence: 0,
      lineCostPaise: plan.lineCostPaise,
      maxPaise: 20000,
    });
    const before = { ...input };

    expect(plan.confidence).toBe(2 / 7);
    expect(mayAutoCreate(input)).toEqual({
      allowed: false,
      reason: "low_confidence",
    });
    expect(input).toEqual(before);
  });

  it("allows confidence 1 when the line cost is inside the cap", () => {
    const input = allowedInput({
      confidence: 1,
      minConfidence: 0.9,
      lineCostPaise: 1500,
      maxPaise: 2000,
    });

    expect(mayAutoCreate(input)).toEqual({ allowed: true, reason: null });
  });

  it("allows a line whose cost equals the cap and whose confidence is exactly 0.7", () => {
    expect(
      mayAutoCreate(
        allowedInput({
          confidence: 0.7,
          minConfidence: 0.7,
          lineCostPaise: 20000,
          maxPaise: 20000,
        }),
      ),
    ).toEqual({ allowed: true, reason: null });
  });

  it("blocks a disabled rule", () => {
    expect(mayAutoCreate(allowedInput({ enabled: false }))).toEqual({
      allowed: false,
      reason: "disabled",
    });
  });

  it("blocks a line over the paise cap", () => {
    expect(
      mayAutoCreate(
        allowedInput({
          lineCostPaise: 20001,
          maxPaise: 20000,
          confidence: 1,
        }),
      ),
    ).toEqual({ allowed: false, reason: "over_cap" });
  });

  it("blocks a new SKU that has no sales", () => {
    expect(mayAutoCreate(allowedInput({ hasSales: false }))).toEqual({
      allowed: false,
      reason: "no_sales",
    });
  });

  it("blocks confidence that clears 0.7 but not the rule minimum", () => {
    expect(
      mayAutoCreate(
        allowedInput({
          confidence: 0.75,
          minConfidence: 0.9,
        }),
      ),
    ).toEqual({ allowed: false, reason: "low_confidence" });
  });
});

describe("mayAutoCreate per-SKU rules and daily cap", () => {
  it("blocks a SKU set to always ask", () => {
    expect(mayAutoCreate(allowedInput({ skuRule: { blocked: true, maxPaise: null } }))).toEqual({
      allowed: false,
      reason: "sku_blocked",
    });
  });

  it("applies a tighter per-SKU max", () => {
    expect(mayAutoCreate(allowedInput({ skuRule: { blocked: false, maxPaise: 1000 } })).reason).toBe("over_cap");
    expect(mayAutoCreate(allowedInput({ skuRule: { blocked: false, maxPaise: 2000 } })).allowed).toBe(true);
  });

  it("stops auto-create once the daily cap would be passed", () => {
    expect(mayAutoCreate(allowedInput({ dailyCapPaise: 3000, spentTodayPaise: 1600 }))).toEqual({
      allowed: false,
      reason: "daily_cap",
    });
    expect(mayAutoCreate(allowedInput({ dailyCapPaise: 3000, spentTodayPaise: 1500 })).allowed).toBe(true);
  });

  it("has no daily limit when the cap is null", () => {
    expect(mayAutoCreate(allowedInput({ dailyCapPaise: null, spentTodayPaise: 999999 })).allowed).toBe(true);
  });
});
