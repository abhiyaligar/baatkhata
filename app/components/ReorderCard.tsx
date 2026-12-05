"use client";

import { formatPercent, pluralize } from "../../lib/format";
import { formatRupees, showValue } from "./OrderCard";

function statusLabel(status: string): string {
  if (status === "confirmed" || status === "auto_created") return "Confirmed";
  if (status === "pending_owner") return "Pending";
  if (status === "rejected") return "Rejected";
  if (status === "received" || status === "delivered") return "Delivered";
  return status || "—";
}

export function ReorderCard({
  id,
  sku,
  name,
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
  name?: string | null;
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
  const confirmed = status === "confirmed" || status === "auto_created";
  const pending = status === "pending_owner";
  const displayName = name?.trim() || sku || "SKU";
  const conf = confidence == null || confidence === "" ? "—" : formatPercent(confidence as number | string);
  const vendor = supplierName || "—";

  return (
    <article className="reorder-card" data-status={status}>
      <header className="od-draft-head">
        <div>
          <p className="od-draft-sku">{sku || "SKU"}</p>
          <h3 className="od-draft-name">{displayName}</h3>
          <p className="od-draft-meta">
            {vendor}
            {conf !== "—" ? ` · Confidence ${conf}` : null}
          </p>
        </div>
        <span className="od-draft-status" data-tone={pending ? "pending" : undefined}>
          {statusLabel(status)}
        </span>
      </header>

      {explanation ? <p className="explanation">{explanation}</p> : <p className="explanation empty">—</p>}

      <dl className="od-draft-metrics">
        <div>
          <dt>Suggested qty</dt>
          <dd>{suggestedQty != null && suggestedQty !== "" && Number.isFinite(Number(suggestedQty)) ? pluralize(Number(suggestedQty), "unit") : showValue(suggestedQty)}</dd>
        </div>
        <div>
          <dt>Estimated cost</dt>
          <dd>{formatRupees(costPaise)}</dd>
        </div>
        <div>
          <dt>Vendor</dt>
          <dd>{vendor}</dd>
        </div>
      </dl>

      {pending && id ? (
        <div className="row-actions">
          <button type="button" className="bk-btn bk-btn-primary" disabled={disabled} onClick={() => onYes(id)}>
            Yes, confirm
          </button>
          <button type="button" className="secondary" disabled={disabled} onClick={() => onNo(id)}>
            Reject
          </button>
        </div>
      ) : null}

      {confirmed && id ? (
        <div className="row-actions">
          {onSendVendor ? (
            <button
              type="button"
              className="bk-btn bk-btn-primary"
              disabled={disabled}
              onClick={() => onSendVendor(id)}
            >
              Send to vendor
            </button>
          ) : null}
          {onReceive ? (
            <button type="button" className="secondary" disabled={disabled} onClick={() => onReceive(id)}>
              Mark delivered
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
