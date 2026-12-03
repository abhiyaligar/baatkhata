"use client";

import { formatRupees, showValue } from "./OrderCard";

export function ReorderCard({
  id,
  sku,
  supplierName,
  explanation,
  confidence,
  suggestedQty,
  costPaise,
  status,
  disabled,
  onYes,
  onNo,
  onReceive,
  onSendVendor,
}: {
  id: string | null;
  sku: string;
  supplierName?: string | null;
  explanation: string;
  confidence: unknown;
  suggestedQty: unknown;
  costPaise: unknown;
  status: string;
  disabled: boolean;
  onYes: (id: string) => void;
  onNo: (id: string) => void;
  onReceive?: (id: string) => void;
  onSendVendor?: (id: string) => void;
}) {
  return (
    <article className="reorder-card" data-status={status}>
      {explanation ? <p className="explanation">{explanation}</p> : <p className="empty">—</p>}
      <dl className="facts">
        <dt>SKU</dt>
        <dd>{sku || "—"}</dd>
        <dt>Vendor</dt>
        <dd>{supplierName || "—"}</dd>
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
      {(status === "confirmed" || status === "auto_created") && id ? (
        <div className="row-actions">
          {onSendVendor ? (
            <button type="button" className="secondary" disabled={disabled} onClick={() => onSendVendor(id)}>
              Send to vendor
            </button>
          ) : null}
          {onReceive ? (
            <button type="button" disabled={disabled} onClick={() => onReceive(id)}>
              Mark delivered
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
