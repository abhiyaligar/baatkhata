import type { DailyQty } from "./types";

export interface DemandAdjustment {
  /** Multiplier on average daily sales. 1 means no change. Clamped to 0.6 to 1.5. */
  factor: number;
  /** Plain note for the owner, or null when nothing was adjusted. */
  note: string | null;
}

const MIN_FACTOR = 0.6;
const MAX_FACTOR = 1.5;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function weekdayOf(day: string, offset: number): number {
  const [year, month, date] = day.split("-").map(Number);
  const utc = new Date(Date.UTC(year, (month || 1) - 1, (date || 1) + offset));
  return utc.getUTCDay();
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Adjust the flat 7-day average for the days a reorder must cover.
 * Trend: last 3 days against the 4 before them. Weekday: how the upcoming days sold
 * on the same weekday last week. Both are shrunk halfway toward 1 because each
 * figure comes from only a few days of sales. This is a plain rule, not an AI call.
 */
export function demandAdjustment(input: {
  dailyQty: readonly DailyQty[];
  /** Last day of the seven, YYYY-MM-DD. */
  endDay: string;
  horizonDays: number;
}): DemandAdjustment {
  const qty = input.dailyQty;
  if (qty.length !== 7 || !/^\d{4}-\d{2}-\d{2}$/.test(input.endDay)) return { factor: 1, note: null };
  const total = qty.reduce((sum, day) => sum + day.qty, 0);
  const observed = qty.filter((day) => day.isObserved).length;
  if (total <= 0 || observed < 4) return { factor: 1, note: null };
  const avg = total / 7;
  const notes: string[] = [];
  let factor = 1;

  const recent = (qty[4].qty + qty[5].qty + qty[6].qty) / 3;
  const earlier = (qty[0].qty + qty[1].qty + qty[2].qty + qty[3].qty) / 4;
  if (earlier > 0) {
    const raw = recent / earlier;
    const shrunk = 1 + (Math.min(2, Math.max(0.4, raw)) - 1) / 2;
    if (Math.abs(shrunk - 1) >= 0.1) {
      factor *= shrunk;
      notes.push(raw > 1 ? "sales are rising" : "sales are slowing");
    }
  }

  const ahead = Math.min(7, Math.max(1, Math.ceil(input.horizonDays)));
  if (ahead < 7) {
    let sum = 0;
    for (let step = 1; step <= ahead; step += 1) {
      const wd = weekdayOf(input.endDay, step);
      const index = qty.findIndex((_, i) => weekdayOf(input.endDay, i - 6) === wd);
      sum += qty[index]?.qty ?? avg;
    }
    const raw = sum / ahead / avg;
    const shrunk = 1 + (Math.min(2, Math.max(0.4, raw)) - 1) / 2;
    if (Math.abs(shrunk - 1) >= 0.1) {
      factor *= shrunk;
      const names = Array.from({ length: ahead }, (_, i) => WEEKDAYS[weekdayOf(input.endDay, i + 1)]).join("/");
      notes.push(raw > 1 ? `${names} usually sell more` : `${names} usually sell less`);
    }
  }

  const clamped = round2(Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, factor)));
  if (clamped === 1 || notes.length === 0) return { factor: 1, note: null };
  return { factor: clamped, note: notes.join(", ") };
}

/** One line for the owner: confidence as a percent plus the reason behind it. */
export function confidenceLine(confidence: number, observedDays: number, adjustmentNote: string | null): {
  percent: number;
  reason: string;
} {
  const percent = Math.round(Math.min(1, Math.max(0, confidence)) * 100);
  const base = `${observedDays} of 7 days of sales seen`;
  return { percent, reason: adjustmentNote ? `${base}; ${adjustmentNote}` : base };
}
