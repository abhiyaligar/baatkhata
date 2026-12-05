import type { AutonomyDecision, AutonomyInput } from "./types";

export type { AutonomyBlockReason, AutonomyDecision, AutonomyInput } from "./types";

/**
 * Confidence below this floor is never auto-created, even when a rule's
 * own minimum is lower. Matches the product rule of 0.70.
 */
const AUTO_CREATE_CONFIDENCE_FLOOR = 0.7;

/**
 * Whether a reorder draft may be created without an owner tap.
 * Does not change the caller's input.
 */
export function mayAutoCreate(input: AutonomyInput): AutonomyDecision {
  const enabled = input.enabled;
  const hasSales = input.hasSales;
  const lineCostPaise = input.lineCostPaise;
  const maxPaise = input.maxPaise;
  const confidence = input.confidence;
  const minConfidence = input.minConfidence;

  if (!enabled) {
    return { allowed: false, reason: "disabled" };
  }
  if (!hasSales) {
    return { allowed: false, reason: "no_sales" };
  }
  const skuRule = input.skuRule ?? null;
  if (skuRule?.blocked) {
    return { allowed: false, reason: "sku_blocked" };
  }
  if (lineCostPaise > maxPaise) {
    return { allowed: false, reason: "over_cap" };
  }
  if (skuRule && skuRule.maxPaise != null && lineCostPaise > skuRule.maxPaise) {
    return { allowed: false, reason: "over_cap" };
  }
  if (
    !(confidence >= minConfidence) ||
    !(confidence >= AUTO_CREATE_CONFIDENCE_FLOOR)
  ) {
    return { allowed: false, reason: "low_confidence" };
  }
  const dailyCap = input.dailyCapPaise;
  if (dailyCap != null && (input.spentTodayPaise ?? 0) + lineCostPaise > dailyCap) {
    return { allowed: false, reason: "daily_cap" };
  }
  return { allowed: true, reason: null };
}
