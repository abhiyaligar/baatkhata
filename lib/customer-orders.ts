import { HttpError } from "./http-error";

export const FULFILLMENTS = ["pickup", "delivery"] as const;
export type Fulfillment = (typeof FULFILLMENTS)[number];

export const FULFILLMENT_LABEL: Record<Fulfillment, string> = {
  pickup: "Pickup at the shop",
  delivery: "Home delivery",
};

export function parseFulfillment(value: unknown): Fulfillment {
  if (value === "pickup" || value === "delivery") return value;
  throw new HttpError(400, "fulfillment must be pickup or delivery");
}

/** Delivery needs an address or landmark so the shop knows where to go. Pickup ignores the note. */
export function parseDeliveryNote(fulfillment: Fulfillment, value: unknown): string | null {
  if (fulfillment === "pickup") return null;
  const note = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!note) throw new HttpError(400, "Add a delivery address or landmark");
  if (note.length > 200) throw new HttpError(400, "Delivery note must be at most 200 characters");
  return note;
}

/** Statuses where the customer may still change pickup or delivery. */
export const FULFILLMENT_EDITABLE_STATUSES = ["awaiting_payment_choice", "held_for_counter", "upi_draft", "confirmed"] as const;

export function fulfillmentEditable(status: string): boolean {
  return (FULFILLMENT_EDITABLE_STATUSES as readonly string[]).includes(status);
}

export type ReorderLine = { name: string | null; qty: number };

function qtyText(qty: number): string {
  return Number.isInteger(qty) ? String(qty) : String(Math.round(qty * 1000) / 1000);
}

/**
 * Text for a "reorder last order" message. It goes through the normal order parser, so current
 * prices and stock apply. Lines with no catalogue name or no quantity are dropped.
 */
export function buildReorderText(lines: ReorderLine[]): string {
  return lines
    .filter((line) => line.name && line.name.trim() && Number.isFinite(line.qty) && line.qty > 0)
    .map((line) => `${qtyText(line.qty)} ${line.name!.trim()}`)
    .join(", ");
}

export type OrderStep = { id: string; label: string; state: "done" | "current" | "todo" };

/** Steps a customer sees on the order status page. Cancelled and rejected orders show a single end state. */
export function orderProgress(status: string): OrderStep[] {
  if (status === "cancelled") return [{ id: "cancelled", label: "Cancelled", state: "current" }];
  if (status === "rejected") return [{ id: "rejected", label: "Not accepted", state: "current" }];
  const stage = (() => {
    if (status === "paid") return 3;
    if (status === "confirmed") return 2;
    if (status === "held_for_counter" || status === "upi_draft") return 1;
    return 0;
  })();
  const steps = ["Order placed", "Held for you", "Confirmed by shop", "Paid"];
  return steps.map((label, index) => ({
    id: `step-${index}`,
    label,
    state: index < stage ? "done" : index === stage ? "current" : "todo",
  }));
}
