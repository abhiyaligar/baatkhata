"use client";

import { useState } from "react";
import { FULFILLMENT_LABEL, fulfillmentEditable, type Fulfillment } from "../../lib/customer-orders";

/** Pickup or delivery for an order that has not been closed out yet. */
export function FulfillmentChoice({
  status,
  fulfillment,
  deliveryNote,
  disabled,
  onSave,
}: {
  status: string;
  fulfillment: Fulfillment;
  deliveryNote: string | null;
  disabled: boolean;
  onSave: (fulfillment: Fulfillment, note: string) => Promise<void>;
}) {
  const [note, setNote] = useState(deliveryNote ?? "");
  if (!fulfillmentEditable(status)) return null;

  return (
    <div className="bk-quick bk-fulfillment" role="group" aria-label="Pickup or delivery">
      <p className="bk-pay-title">Pickup or delivery?</p>
      <div className="bk-pay-actions">
        {(["pickup", "delivery"] as const).map((option) => (
          <button
            key={option}
            type="button"
            className={`bk-btn${fulfillment === option ? " bk-btn-primary" : ""}`}
            aria-pressed={fulfillment === option}
            disabled={disabled}
            onClick={() => {
              if (option === "pickup") void onSave("pickup", "");
            }}
            data-fulfillment={option}
          >
            {FULFILLMENT_LABEL[option]}
          </button>
        ))}
      </div>
      <form
        className="bk-fulfillment-form"
        onSubmit={(event) => {
          event.preventDefault();
          void onSave("delivery", note);
        }}
      >
        <label>
          Delivery address or landmark
          <input
            value={note}
            maxLength={200}
            disabled={disabled}
            placeholder="House, street, landmark"
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <button type="submit" className="bk-btn" disabled={disabled || !note.trim()}>
          {fulfillment === "delivery" ? "Update delivery" : "Deliver to this address"}
        </button>
      </form>
    </div>
  );
}
