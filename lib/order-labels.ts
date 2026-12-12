/** Human labels for order status / pay method shown on Counter and Owner. */

export const ORDER_STATUS_LABEL: Record<string, string> = {
  needs_name: "Needs name",
  needs_clarification: "Needs an answer",
  confirming_done: "Anything else?",
  awaiting_payment_choice: "Choose payment",
  held_for_counter: "Cash on delivery (held)",
  upi_draft: "UPI draft ready",
  confirmed: "Confirmed",
  paid: "Paid",
  on_credit: "On credit",
  cancelled: "Cancelled",
  rejected: "Rejected",
  needs_clarification_qty: "Needs quantity",
};

/** Orders still waiting on the customer to pay (the list_orders "waiting for payment" alias). */
export const WAITING_FOR_PAYMENT_STATUSES = ["awaiting_payment_choice", "upi_draft"] as const;

export const PAY_METHOD_LABEL: Record<string, string> = {
  counter: "Cash on delivery",
  upi: "Contactless UPI",
};

export function orderStatusLabel(status: string): string {
  const trimmed = status.trim();
  if (!trimmed) return "—";
  return ORDER_STATUS_LABEL[trimmed] ?? trimmed.replaceAll("_", " ");
}

export function payMethodLabel(method: string | null | undefined): string | null {
  if (!method) return null;
  const trimmed = method.trim();
  if (!trimmed) return null;
  return PAY_METHOD_LABEL[trimmed] ?? trimmed;
}

export function parseUpiLink(link: string | null | undefined): {
  href: string | null;
  vpa: string | null;
  amount: string | null;
  note: string | null;
} {
  if (!link || !link.trim()) return { href: null, vpa: null, amount: null, note: null };
  const trimmed = link.trim();
  const href =
    trimmed.startsWith("upi:") || trimmed.startsWith("https://") || trimmed.startsWith("http://")
      ? trimmed
      : null;
  try {
    const url = new URL(trimmed);
    return {
      href,
      vpa: url.searchParams.get("pa"),
      amount: url.searchParams.get("am"),
      note: url.searchParams.get("tn"),
    };
  } catch {
    return { href, vpa: null, amount: null, note: null };
  }
}
