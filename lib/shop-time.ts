/**
 * Kirana desk calendar day. Render Postgres runs in UTC; shop ops use India time.
 * Never treat `created_at::date` (UTC) as the shop day.
 */

export const SHOP_TIMEZONE = "Asia/Kolkata";

/** YYYY-MM-DD for an instant in the shop timezone. */
export function shopCalendarDay(instant: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: SHOP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/** SQL expression: timestamptz → shop-local date. */
export function sqlShopDate(column = "created_at"): string {
  return `((${column}) AT TIME ZONE '${SHOP_TIMEZONE}')::date`;
}

/** SQL expression: current shop-local calendar day. */
export function sqlShopToday(): string {
  return `((now() AT TIME ZONE '${SHOP_TIMEZONE}')::date)`;
}
