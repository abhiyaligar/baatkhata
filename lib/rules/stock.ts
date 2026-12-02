import type { StockDecision } from "./types";

export type { StockDecision, StockDecisionCode } from "./types";

/**
 * Decide how much of a requested quantity can be fulfilled.
 * Returns a new decision and does not change the caller's numbers.
 */
export function decideStock(onHand: number, qty: number): StockDecision {
  const available = onHand;
  const requested = qty;

  if (available >= requested) {
    return { decision: "accept", fulfilledQty: requested };
  }

  if (available > 0 && available < requested) {
    return { decision: "part_fill", fulfilledQty: available };
  }

  return { decision: "hold", fulfilledQty: 0 };
}
