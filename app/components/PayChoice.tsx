"use client";

import { formatRupees } from "./OrderCard";

export function PayChoice({
  status,
  disabled,
  totalPaise,
  onChoose,
}: {
  status: string;
  disabled: boolean;
  totalPaise?: unknown;
  onChoose: (method: "counter" | "upi") => void;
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
              Total <strong>{total}</strong>. Counter holds the bag; UPI opens a draft link — not a charged payment.
            </>
          ) : (
            <>Counter holds the bag; UPI opens a draft link — not a charged payment.</>
          )}
        </p>
      </div>
      <div className="bk-pay-actions">
        <button
          type="button"
          className="bk-btn bk-btn-primary"
          disabled={disabled}
          onClick={() => onChoose("counter")}
        >
          {disabled ? "Saving…" : "Pay at counter"}
        </button>
        <button type="button" className="bk-btn" disabled={disabled} onClick={() => onChoose("upi")}>
          {disabled ? "Saving…" : "Pay contactless (UPI)"}
        </button>
      </div>
    </div>
  );
}
