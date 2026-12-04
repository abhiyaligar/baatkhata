"use client";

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
  if (status !== "awaiting_payment_choice") return null;
  const total = formatRupees(totalPaise);
  const showTotal = total !== "—";

  return (
    <div className="bk-quick pay-choice bk-pay-choice" role="group" aria-label="Payment">
      <div className="bk-pay-copy">
        <p className="bk-pay-title">How will you pay?</p>
        <p className="bk-pay-prompt">
          {showTotal ? (
            <>
              Total <strong>{total}</strong>. Use a button below — Counter holds the bag; UPI opens a draft link (not charged). Chat can still edit the bill.
            </>
          ) : (
            <>Use a button below — Counter holds the bag; UPI opens a draft link (not charged). Chat can still edit the bill.</>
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
          {disabled ? "Saving…" : "Pay at counter"}
        </button>
        <button
          type="button"
          className="bk-btn"
          disabled={disabled}
          data-pay-method="upi"
          onClick={() => onChoose("upi")}
        >
          {disabled ? "Saving…" : "Pay contactless (UPI)"}
        </button>
      </div>
    </div>
  );
}
