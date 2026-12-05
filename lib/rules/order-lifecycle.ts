/** Owner order actions and the payment-choice expiry rule. Pure, no database. */

export type OwnerOrderAction = "confirm" | "mark_paid" | "cancel" | "put_on_credit";

const FROM: Record<OwnerOrderAction, readonly string[]> = {
  confirm: ["held_for_counter", "upi_draft"],
  mark_paid: ["held_for_counter", "upi_draft", "confirmed", "on_credit"],
  put_on_credit: ["awaiting_payment_choice", "held_for_counter", "upi_draft", "confirmed"],
  cancel: [
    "needs_name",
    "needs_clarification",
    "confirming_done",
    "awaiting_payment_choice",
    "held_for_counter",
    "upi_draft",
    "confirmed",
    "on_credit",
  ],
};

/** Statuses that already took stock off the shelf (see payOrder). */
const STOCK_HELD = new Set(["held_for_counter", "upi_draft", "confirmed", "on_credit"]);

const TARGET: Record<OwnerOrderAction, string> = {
  confirm: "confirmed",
  mark_paid: "paid",
  cancel: "cancelled",
  put_on_credit: "on_credit",
};

export function canOwnerAct(status: string, action: OwnerOrderAction): boolean {
  return FROM[action].includes(status);
}

export function ownerActionTarget(action: OwnerOrderAction): string {
  return TARGET[action];
}

export function holdsStock(status: string): boolean {
  return STOCK_HELD.has(status);
}

export function availableOwnerActions(status: string): OwnerOrderAction[] {
  return (Object.keys(FROM) as OwnerOrderAction[]).filter((action) => canOwnerAct(status, action));
}

export function parseOwnerAction(value: unknown): OwnerOrderAction | null {
  return value === "confirm" || value === "mark_paid" || value === "cancel" || value === "put_on_credit" ? value : null;
}

export type PaymentWait = "fresh" | "remind" | "expired";

/** Remind at half the TTL, expire at the TTL. */
export function paymentChoiceWait(
  createdAt: Date,
  now: Date,
  ttlMinutes: number,
  alreadyReminded: boolean,
): PaymentWait {
  const ageMinutes = (now.getTime() - createdAt.getTime()) / 60000;
  if (ageMinutes >= ttlMinutes) return "expired";
  if (!alreadyReminded && ageMinutes >= ttlMinutes / 2) return "remind";
  return "fresh";
}
