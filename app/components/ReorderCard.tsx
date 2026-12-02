"use client";

import { formatRupees, showValue } from "./OrderCard";

export function ReorderCard({
  id,
  sku,
  explanation,
  confidence,
  suggestedQty,
  costPaise,
  status,
  disabled,
  onYes,
  onNo,
}: {
  id: string | null;
  sku: string;
  explanation: string;
  confidence: unknown;
  suggestedQty: unknown;
  costPaise: unknown;
  status: string;
  disabled: boolean;
  onYes: (id: string) => void;
  onNo: (id: string) => void;
}) {
  return (
    <article className="reorder-card" data-status={status}>
      {explanation ? <p className="explanation">{explanation}</p> : <p className="empty">—</p>}
      <dl className="facts">
        <dt>SKU</dt>
        <dd>{sku || "—"}</dd>
        <dt>Confidence</dt>
        <dd>{showValue(confidence)}</dd>
        <dt>Suggested qty</dt>
        <dd>{showValue(suggestedQty)}</dd>
        <dt>Cost</dt>
        <dd>{formatRupees(costPaise)}</dd>
        <dt>Status</dt>
        <dd>{status || "—"}</dd>
      </dl>
      {status === "pending_owner" && id ? (
        <div className="row-actions">
          <button type="button" disabled={disabled} onClick={() => onYes(id)}>
            Yes
          </button>
          <button type="button" className="secondary" disabled={disabled} onClick={() => onNo(id)}>
            No
          </button>
        </div>
      ) : null}
    </article>
  );
}
