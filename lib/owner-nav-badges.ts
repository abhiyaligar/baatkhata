/** Alert counts shown on owner nav tabs. Counts come from data the desk already loads. */

export type NavBadgeInput = {
  drafts: ReadonlyArray<{ status: string }>;
  orders: ReadonlyArray<{ status: string }>;
  alerts: ReadonlyArray<unknown>;
  /** Exact count of pending orders from the server. Overrides counting the loaded page. */
  pendingOrders?: number | null;
  /** Customers with an unpaid udhaar balance, from the owner udhaar API. */
  udhaarOwing?: number | null;
  /** Vendors the shop owes money to, from the owner vendor payables API. */
  payablesOwed?: number | null;
  /** Vendors with an overdue amount. Shown instead of the owed count when above zero. */
  payablesOverdue?: number | null;
};

/** Order statuses that need the owner or the counter to act. */
export const PENDING_ORDER_STATUSES: readonly string[] = [
  "needs_name",
  "needs_clarification",
  "awaiting_payment_choice",
  "held_for_counter",
];

export function navBadgeCounts(input: NavBadgeInput): Record<string, number> {
  const counts: Record<string, number> = {
    shelf: input.drafts.filter((draft) => draft.status === "pending_owner").length,
    orders: input.pendingOrders ?? input.orders.filter((order) => PENDING_ORDER_STATUSES.includes(order.status)).length,
    stock: input.alerts.length,
  };
  if (input.udhaarOwing != null) counts.udhaar = input.udhaarOwing;
  if (input.payablesOwed != null) counts.payables = input.payablesOverdue != null && input.payablesOverdue > 0 ? input.payablesOverdue : input.payablesOwed;
  return counts;
}

export function badgeLabel(count: number): string {
  if (count <= 0) return "";
  return count > 99 ? "99+" : String(count);
}
