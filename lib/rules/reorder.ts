import { formatPercent } from "../format";
import { confidenceLine } from "./demand";
import type { ReorderInput, ReorderPlan } from "./types";

export type { DailyQty, ReorderInput, ReorderPlan } from "./types";

const WINDOW_DAYS = 7;

/** Days of stock a reorder must cover: vendor lead time plus the product's safety days. */
export function reorderHorizonDays(leadTimeDays: number, safetyDays: number): number {
  return leadTimeDays + safetyDays;
}

/** One wording for the horizon, shared by drafts and the vendor screen. */
export function describeHorizon(leadTimeDays: number, safetyDays: number): string {
  const total = reorderHorizonDays(leadTimeDays, safetyDays);
  return `${formatNumber(total)} days (${formatNumber(leadTimeDays)} days vendor lead time plus ${formatNumber(safetyDays)} days safety)`;
}

/**
 * Plan a supplier reorder from seven days of sales.
 * Reads the input only. Average daily sales of 0 never reorders.
 */
export function planReorder(input: ReorderInput): ReorderPlan {
  const onHand = input.onHand;
  const leadTimeDays = input.leadTimeDays;
  const safetyDays = input.safetyDays;
  const unitPricePaise = input.unitPricePaise;
  const dailyQty = input.dailyQty.map((day) => ({
    qty: day.qty,
    isObserved: day.isObserved,
  }));

  if (dailyQty.length !== WINDOW_DAYS) {
    throw new Error(
      `dailyQty must contain ${WINDOW_DAYS} days, received ${dailyQty.length}`,
    );
  }

  let qtySum = 0;
  let observedDays = 0;
  for (const day of dailyQty) {
    qtySum += day.qty;
    if (day.isObserved) {
      observedDays += 1;
    }
  }

  const rawFactor = input.demandFactor;
  const factor = rawFactor != null && Number.isFinite(rawFactor) && rawFactor > 0 ? rawFactor : 1;
  const avgDaily = (qtySum / WINDOW_DAYS) * factor;
  const confidence = observedDays / WINDOW_DAYS;
  const line = confidenceLine(confidence, observedDays, factor === 1 ? null : (input.demandNote ?? null));
  const horizonDays = reorderHorizonDays(leadTimeDays, safetyDays);

  if (avgDaily === 0) {
    return {
      shouldReorder: false,
      avgDaily: 0,
      daysCover: null,
      suggestedQty: 0,
      confidence,
      confidencePercent: line.percent,
      confidenceReason: line.reason,
      lineCostPaise: 0,
      explanation: explainReorder({
        shouldReorder: false,
        avgDaily: 0,
        daysCover: null,
        horizonDays,
        leadTimeDays,
        safetyDays,
        suggestedQty: 0,
        confidence,
      }),
    };
  }

  const daysCover = onHand / avgDaily;
  const shouldReorder = daysCover < horizonDays;
  const suggestedQty = suggestedOrderQty(avgDaily, horizonDays, onHand);
  const lineCostPaise = Math.round(suggestedQty * unitPricePaise);

  return {
    shouldReorder,
    avgDaily,
    daysCover,
    suggestedQty,
    confidence,
    confidencePercent: line.percent,
    confidenceReason: line.reason,
    lineCostPaise,
    explanation: explainReorder({
      shouldReorder,
      avgDaily,
      daysCover,
      horizonDays,
      leadTimeDays,
      safetyDays,
      suggestedQty,
      confidence,
    }),
  };
}

function suggestedOrderQty(
  avgDaily: number,
  horizonDays: number,
  onHand: number,
): number {
  const raw = avgDaily * horizonDays - onHand;
  if (raw <= 0) {
    return 0;
  }
  const snapped = Math.round(raw * 1e9) / 1e9;
  return Math.ceil(snapped);
}

function explainReorder(plan: {
  shouldReorder: boolean;
  avgDaily: number;
  daysCover: number | null;
  horizonDays: number;
  leadTimeDays: number;
  safetyDays: number;
  suggestedQty: number;
  confidence: number;
}): string {
  const opening = plan.shouldReorder
    ? "A reorder is suggested."
    : "No reorder is suggested.";
  const cover =
    plan.daysCover === null
      ? "Days of cover are not defined because average daily sales are 0."
      : plan.shouldReorder
        ? `Days of cover are ${formatNumber(plan.daysCover)}, below ${describeHorizon(plan.leadTimeDays, plan.safetyDays)}.`
        : `Days of cover are ${formatNumber(plan.daysCover)}, which meets ${describeHorizon(plan.leadTimeDays, plan.safetyDays)}.`;

  return [
    opening,
    `Average daily sales are ${formatNumber(plan.avgDaily)}.`,
    cover,
    `Suggested qty is ${formatNumber(plan.suggestedQty)}.`,
    `Confidence is ${formatPercent(plan.confidence)} from observed sales days.`,
  ].join(" ");
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  if (Number.isInteger(rounded)) {
    return String(rounded);
  }
  return rounded.toFixed(2);
}
