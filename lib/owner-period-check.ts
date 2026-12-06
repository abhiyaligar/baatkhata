/**
 * Safety net for calendar periods. When the owner asks for last week, last month, this month or the day before
 * yesterday and the model calls a period tool with 7d, 30d or no dates, the call is rewritten to the exact
 * from/to from the shop calendar before it runs. A custom from/to chosen by the model passes through unchanged.
 */

import type { ChatToolCall } from "./sie";
import { detectCalendarPeriod } from "./owner-ai-router";
import { calendarPeriodLabel, rangeText, shortDay, type DayRange, type ShopCalendar } from "./shop-calendar";

export const PERIOD_TOOL_NAMES = [
  "sales_period",
  "margin_report",
  "top_customers",
  "sales_by_hour",
  "best_margin_items",
  "list_orders",
] as const;

export type PeriodCorrection = { call: ChatToolCall; range: DayRange; label: string };

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw || "{}") as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function correctPeriodCall(userText: string, call: ChatToolCall, cal: ShopCalendar): PeriodCorrection | null {
  if (!(PERIOD_TOOL_NAMES as readonly string[]).includes(call.function.name)) return null;
  const key = detectCalendarPeriod(userText);
  if (!key) return null;
  const args = parseArgs(call.function.arguments);
  const hasRange = typeof args.from === "string" && args.from.trim() !== "" && typeof args.to === "string" && args.to.trim() !== "";
  if (hasRange) return null;
  const range = cal[key];
  const fixed: ChatToolCall = {
    ...call,
    function: { ...call.function, arguments: JSON.stringify({ ...args, period: "custom", from: range.from, to: range.to }) },
  };
  return { call: fixed, range, label: `${calendarPeriodLabel(key)} (${rangeText(range)})` };
}

/** True when the reply already names the range, as ISO dates or as "Nov 24" style days. */
export function mentionsRange(body: string, range: DayRange): boolean {
  if (body.includes(range.from) && body.includes(range.to)) return true;
  const day = (iso: string) => {
    const short = shortDay(iso);
    const [mon, num] = short.split(" ");
    return new RegExp(`\\b(${mon} ${num}|${num} ${mon})\\b`, "i").test(body);
  };
  return day(range.from) && day(range.to);
}

/** Add the exact range to a reply that does not state it. */
export function withRange(body: string, correction: { range: DayRange; label: string }): string {
  if (mentionsRange(body, correction.range)) return body;
  return `${correction.label}\n${body}`.trim();
}
