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
    <div className="pay-choice" role="group" aria-label="Payment">
      <button type="button" disabled={disabled} onClick={() => onChoose("counter")}>
        Pay at counter
      </button>
      <button type="button" disabled={disabled} onClick={() => onChoose("upi")}>
        Pay contactless
      </button>
    </div>
  );
}
