"use client";

import { useState } from "react";
import { orderStatusLabel, parseUpiLink, payMethodLabel } from "../../lib/order-labels";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

export function showValue(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "—";
  if (typeof value === "string") return value.trim() ? value : "—";
  return "—";
}

/** Display paise from the API as rupees. Does not recompute a total. */
export function formatRupees(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return "—";
    return formatPaise(Number(trimmed));
  }
  if (typeof value === "number") return formatPaise(value);
  return "—";
}

function formatPaise(paise: number): string {
  if (!Number.isFinite(paise)) return "—";
  const negative = paise < 0;
  const abs = Math.round(Math.abs(paise));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}₹${whole}.${frac}`;
}

type LineView = {
  phrase: string;
  sku: string;
  confidence: string;
  decision: string;
  qty: string;
  fulfilledQty: string;
  price: string;
  lineTotal: string;
};

function lineView(line: unknown): LineView | null {
  const record = asRecord(line);
  if (!record) return null;
  const sku =
    typeof record.sku === "string" && record.sku.trim() ? record.sku : "no match";
  return {
    phrase: showValue(record.raw_phrase),
    sku,
    confidence: showValue(record.match_confidence),
    decision: showValue(record.decision),
    qty: showValue(record.qty),
    fulfilledQty: showValue(record.fulfilled_qty),
    price: formatRupees(record.price_paise),
    lineTotal: formatRupees(record.line_total_paise),
  };
}

function UpiDraft({ link, totalPaise }: { link: string; totalPaise: unknown }) {
  const parsed = parseUpiLink(link);
  const [copied, setCopied] = useState(false);
  const amountLabel =
    parsed.amount != null
      ? `₹${parsed.amount}`
      : formatRupees(totalPaise) !== "—"
        ? formatRupees(totalPaise)
        : null;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="bk-upi" role="region" aria-label="UPI draft">
      <p className="bk-upi-kicker">UPI draft — not collected yet</p>
      <dl className="bk-upi-facts">
        {parsed.vpa ? (
          <>
            <dt>Pay to</dt>
            <dd>{parsed.vpa}</dd>
          </>
        ) : null}
        {amountLabel ? (
          <>
            <dt>Amount</dt>
            <dd>{amountLabel}</dd>
          </>
        ) : null}
      </dl>
      <div className="bk-upi-actions">
        {parsed.href ? (
          <a className="bk-btn bk-btn-primary" href={parsed.href}>
            Open UPI app
          </a>
        ) : null}
        <button type="button" className="bk-btn" onClick={() => void copyLink()}>
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      <p className="bk-upi-raw" title={link}>
        {link}
      </p>
    </div>
  );
}

export function OrderCard({
  id,
  status,
  payMethod,
  lines,
  totalPaise,
  upiLink,
}: {
  id: string;
  status: string;
  payMethod: string | null;
  lines: unknown[];
  totalPaise: unknown;
  upiLink: string | null;
}) {
  const views = lines.map(lineView).filter((line): line is LineView => line !== null);
  const statusLabel = orderStatusLabel(status);
  const methodLabel = payMethodLabel(payMethod);
  const settled = status === "held_for_counter" || status === "upi_draft";

  return (
    <article className={`order-card${settled ? " order-card-settled" : ""}`} data-status={status || undefined}>
      <h2>Order</h2>
      <p>
        Status: <strong>{statusLabel}</strong>
      </p>
      {methodLabel ? (
        <p>
          Pay method: <strong>{methodLabel}</strong>
        </p>
      ) : null}
      {views.length === 0 ? (
        <p className="empty">No lines.</p>
      ) : (
        <ol className="lines">
          {views.map((line, index) => (
            <li key={`${line.sku}-${index}`}>
              <p className="phrase">{line.phrase}</p>
              <dl className="facts">
                <dt>SKU</dt>
                <dd>{line.sku}</dd>
                <dt>Confidence</dt>
                <dd>{line.confidence}</dd>
                <dt>Decision</dt>
                <dd>{line.decision}</dd>
                <dt>Qty</dt>
                <dd>{line.qty}</dd>
                <dt>Fulfilled qty</dt>
                <dd>{line.fulfilledQty}</dd>
                <dt>Price</dt>
                <dd>{line.price}</dd>
                <dt>Line total</dt>
                <dd>{line.lineTotal}</dd>
              </dl>
            </li>
          ))}
        </ol>
      )}
      <div className="total">
        <span>Total</span>
        <span>{formatRupees(totalPaise)}</span>
      </div>
      {upiLink ? <UpiDraft link={upiLink} totalPaise={totalPaise} /> : null}
      {id ? (
        <p className="order-link">
          <a href={`/orders/${encodeURIComponent(id)}`}>View JSON</a>
        </p>
      ) : null}
    </article>
  );
}
