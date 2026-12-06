/**
 * Shop calendar ranges, computed in code so the model never does date arithmetic.
 *
 * Week convention: weeks start on Monday (the common Indian business convention). "This week" is Monday through
 * today. "Last week" is the previous Monday through Sunday. "Last month" is the full previous calendar month.
 * All days are shop-local (Asia/Kolkata) YYYY-MM-DD strings.
 */

import { shopCalendarDay } from "./shop-time";

export type DayRange = { from: string; to: string };

export type CalendarPeriodKey = "last_week" | "last_month" | "this_month" | "day_before_yesterday";

export type ShopCalendar = {
  today: string;
  weekday: string;
  yesterday: DayRange;
  day_before_yesterday: DayRange;
  this_week: DayRange;
  last_week: DayRange;
  this_month: DayRange;
  last_month: DayRange;
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parts(day: string): [number, number, number] {
  const [y, m, d] = day.split("-").map(Number);
  return [y!, m!, d!];
}

export function addDays(day: string, delta: number): string {
  const [y, m, d] = parts(day);
  const utc = new Date(Date.UTC(y, m - 1, d));
  utc.setUTCDate(utc.getUTCDate() + delta);
  return utc.toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday. */
function weekdayIndex(day: string): number {
  const [y, m, d] = parts(day);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Build every calendar range from a shop-local day. Pure. */
export function calendarFromDay(today: string): ShopCalendar {
  const sinceMonday = (weekdayIndex(today) + 6) % 7;
  const monday = addDays(today, -sinceMonday);
  const [y, m] = parts(today);
  const firstOfMonth = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  const lastOfPrevMonth = addDays(firstOfMonth, -1);
  const firstOfPrevMonth = `${lastOfPrevMonth.slice(0, 7)}-01`;
  const yesterday = addDays(today, -1);
  const before = addDays(today, -2);
  return {
    today,
    weekday: WEEKDAYS[weekdayIndex(today)]!,
    yesterday: { from: yesterday, to: yesterday },
    day_before_yesterday: { from: before, to: before },
    this_week: { from: monday, to: today },
    last_week: { from: addDays(monday, -7), to: addDays(monday, -1) },
    this_month: { from: firstOfMonth, to: today },
    last_month: { from: firstOfPrevMonth, to: lastOfPrevMonth },
  };
}

/** Calendar for an instant, using the shop timezone (Asia/Kolkata). */
export function shopCalendar(now: Date = new Date()): ShopCalendar {
  return calendarFromDay(shopCalendarDay(now));
}

/** "Nov 24" */
export function shortDay(day: string): string {
  const [, m, d] = parts(day);
  return `${MONTHS[m - 1]} ${d}`;
}

/** "Nov 24 - Nov 30", or "Nov 24" for one day. */
export function rangeText(range: DayRange): string {
  return range.from === range.to ? shortDay(range.from) : `${shortDay(range.from)} - ${shortDay(range.to)}`;
}

const PERIOD_LABELS: Record<CalendarPeriodKey, string> = {
  last_week: "Last week",
  last_month: "Last month",
  this_month: "This month",
  day_before_yesterday: "Day before yesterday",
};

export function calendarPeriodLabel(key: CalendarPeriodKey): string {
  return PERIOD_LABELS[key];
}

/** The system prompt block with exact dates. Sent on every owner request. */
export function calendarPromptBlock(cal: ShopCalendar): string {
  const line = (name: string, r: DayRange) => `- ${name}: from ${r.from} to ${r.to} (${rangeText(r)})`;
  return [
    `Shop calendar (Asia/Kolkata). Today is ${cal.weekday} ${cal.today}. Weeks start on Monday.`,
    line("Yesterday", cal.yesterday),
    line("Day before yesterday", cal.day_before_yesterday),
    line("This week (Monday to today)", cal.this_week),
    line("Last week (previous Monday to Sunday)", cal.last_week),
    line("This month (1st to today)", cal.this_month),
    line("Last month (full previous calendar month)", cal.last_month),
    "Calendar period rule: for last week, pichle hafte, last month, pichle mahine, this month, is mahine, a month name, a specific date, a date range, or the same in Kannada, Tamil, Telugu, Malayalam or Hindi script, call the period tool (sales_period, margin_report, top_customers, sales_by_hour, best_margin_items, list_orders) with period=custom and explicit from and to taken from the list above or worked out from today's date. Never use 7d or 30d for them. Use 7d or 30d only when the owner says 7 din, last 7 days, 30 din or last 30 days. Start the reply by naming the exact range, for example \"Last week (Nov 24 - Nov 30)\", and quote the tool's numbers.",
  ].join("\n");
}
