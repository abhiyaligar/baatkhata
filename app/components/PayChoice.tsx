"use client";

export function PayChoice({
  status,
  disabled,
  onChoose,
}: {
  status: string;
  disabled: boolean;
  onChoose: (method: "counter" | "upi") => void;
}) {
  if (status !== "awaiting_payment_choice") return null;

  return (
    <div className="bk-quick pay-choice" role="group" aria-label="Payment">
      <p className="bk-pay-prompt" style={{ width: "100%", margin: "0 0 0.15rem" }}>
        How will you pay?
      </p>
      <button type="button" className="bk-btn bk-btn-primary" disabled={disabled} onClick={() => onChoose("counter")}>
        Pay at counter
      </button>
      <button type="button" className="bk-btn" disabled={disabled} onClick={() => onChoose("upi")}>
        Pay contactless
      </button>
    </div>
  );
}
