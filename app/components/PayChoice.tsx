"use client";

import { useEffect, useRef } from "react";
import { formatRupees } from "./OrderCard";
import type { PayMethod } from "../../lib/payment-choice";

/**
 * Structured payment chooser — source of truth for Counter pay-step.
 * Buttons post { method } to /api/orders/:id/payment; chat text is only a backup
 * (edits / remove / OOS / reopen win over stray pay keywords).
 */
export function PayChoice({
  status,
  disabled,
  totalPaise,
  onChoose,
}: {
  status: string;
  disabled: boolean;
  totalPaise?: unknown;
  onChoose: (method: PayMethod) => void;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (status !== "awaiting_payment_choice") return;
    const node = rootRef.current;
    if (!node) return;
    // Keep PayChoice above the floating composer after the bill closes.
    const id = window.requestAnimationFrame(() => {
      node.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(id);
  }, [status, totalPaise]);

  if (status !== "awaiting_payment_choice") return null;
  const total = formatRupees(totalPaise);
  const showTotal = total !== "—";

  return (
    <div ref={rootRef} className="bk-quick pay-choice bk-pay-choice" role="group" aria-label="Payment">
      <div className="bk-pay-copy">
        <p className="bk-pay-title">How will you pay?</p>
        <p className="bk-pay-prompt">
          {showTotal ? (
            <>
              Total <strong>{total}</strong>. Use a button below — Hold bill keeps the bag ready and you pay cash on delivery; Pay / UPI opens a draft payment link (not charged). Chat can still edit the bill.
            </>
          ) : (
            <>Use a button below — Hold bill keeps the bag ready and you pay cash on delivery; Pay / UPI opens a draft payment link (not charged). Chat can still edit the bill.</>
          )}
        </p>
      </div>
      <div className="bk-pay-actions">
        <button
          type="button"
          className="bk-btn bk-btn-primary"
          disabled={disabled}
          data-pay-method="counter"
          onClick={() => onChoose("counter")}
        >
          {disabled ? "Saving…" : "Hold bill, cash on delivery"}
        </button>
        <button
          type="button"
          className="bk-btn"
          disabled={disabled}
          data-pay-method="upi"
          onClick={() => onChoose("upi")}
        >
          {disabled ? "Saving…" : "Pay / UPI"}
        </button>
      </div>
    </div>
  );
}
