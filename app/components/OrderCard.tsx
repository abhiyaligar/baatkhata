"use client";

import { useState } from "react";
import { qtyEditText, removeLineText } from "../../lib/order-line-edit";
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

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
}

type LineView = {
  phrase: string;
  name: string;
  sku: string;
  confidence: string;
  decision: string;
  qty: string;
  qtyNum: number | null;
  fulfilledQty: string;
  price: string;
  lineTotal: string;
  substitutes: string[];
};

function lineView(line: unknown): LineView | null {
  const record = asRecord(line);
  if (!record) return null;
  const sku =
    typeof record.sku === "string" && record.sku.trim() ? record.sku : "no match";
  const name =
    typeof record.name === "string" && record.name.trim() ? record.name.trim() : "";
  return {
    phrase: showValue(record.raw_phrase),
    name,
    sku,
    confidence: showValue(record.match_confidence),
    decision: showValue(record.decision),
    qty: showValue(record.qty),
    qtyNum: typeof record.qty === "number" && Number.isFinite(record.qty) ? record.qty : null,
    fulfilledQty: showValue(record.fulfilled_qty),
    price: formatRupees(record.price_paise),
    lineTotal: formatRupees(record.line_total_paise),
    substitutes: stringList(record.substitutes),
  };
}

function decisionTone(decision: string): "hold" | "part" | "ok" | "ask" | "other" {
  if (decision === "hold") return "hold";
  if (decision === "part_fill") return "part";
  if (decision === "accept") return "ok";
  if (decision === "ask" || decision === "no_match") return "ask";
  return "other";
}

function decisionLabel(line: LineView): string {
  if (line.decision === "hold") return "Out of stock";
  if (line.decision === "part_fill") {
    if (line.qty !== "—" && line.fulfilledQty !== "—") {
      return `Part · ${line.fulfilledQty}/${line.qty}`;
    }
    return "Part fill";
  }
  if (line.decision === "accept") return "In stock";
  if (line.decision === "ask") return "Need qty";
  if (line.decision === "no_match") return "No match";
  return line.decision;
}

function qtyLabel(line: LineView): string {
  if (line.decision === "part_fill" && line.fulfilledQty !== "—") {
    return `${line.fulfilledQty} of ${line.qty}`;
  }
  return line.qty === "—" ? "—" : `× ${line.qty}`;
}

function LineEditor({
  title,
  qty,
  disabled,
  onCartAction,
}: {
  title: string;
  qty: number | null;
  disabled: boolean;
  onCartAction: (text: string) => void;
}) {
  const [value, setValue] = useState(String(qty ?? 1));
  const parsed = Number(value);
  const text = value.trim() === "" ? null : qtyEditText(title, parsed);
  const unchanged = qty !== null && Math.floor(parsed) === qty;
  const removeText = removeLineText(title);
  return (
    <div className="bk-line-edit" role="group" aria-label={`Edit ${title}`}>
      <label className="bk-line-edit-qty">
        <span>Qty</span>
        <input
          type="number"
          min={1}
          max={999}
          step={1}
          inputMode="numeric"
          value={value}
          disabled={disabled}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <button
        type="button"
        className="bk-btn"
        disabled={disabled || !text || unchanged || parsed < 1}
        onClick={() => text && onCartAction(text)}
      >
        Update
      </button>
      <button
        type="button"
        className="bk-btn bk-btn-oos"
        disabled={disabled || !removeText}
        onClick={() => removeText && onCartAction(removeText)}
      >
        Remove
      </button>
    </div>
  );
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
  disabled = false,
  onCartAction,
}: {
  id: string;
  status: string;
  payMethod: string | null;
  lines: unknown[];
  totalPaise: unknown;
  upiLink: string | null;
  disabled?: boolean;
  /** Sends mid-order chat text (skip OOS / pick substitute) through the existing inbound path. */
  onCartAction?: (text: string) => void;
}) {
  const views = lines.map(lineView).filter((line): line is LineView => line !== null);
  const statusLabel = orderStatusLabel(status);
  const methodLabel = payMethodLabel(payMethod);
  const settled = status === "held_for_counter" || status === "upi_draft" || status === "confirmed" || status === "paid";
  const held = status === "held_for_counter";
  const upiReady = status === "upi_draft";
  const canEditCart =
    (status === "confirming_done" || status === "awaiting_payment_choice") &&
    typeof onCartAction === "function";
  const holdLines = views.filter((line) => line.decision === "hold");
  const partLines = views.filter((line) => line.decision === "part_fill");
  const substituteChips = holdLines.flatMap((line) =>
    line.substitutes.map((name) => ({
      key: `${line.sku}-${name}`,
      label: name,
      text: `uske jagah ${name}`,
    })),
  );

  return (
    <article
      className={`order-card${settled ? " order-card-settled" : ""}${held ? " order-card-held" : ""}${upiReady ? " order-card-upi" : ""}`}
      data-status={status || undefined}
    >
      <h2>Order</h2>
      <div
        className={`bk-order-status${held ? " is-held" : ""}${upiReady ? " is-upi" : ""}${status === "awaiting_payment_choice" ? " is-pay" : ""}${status === "confirming_done" ? " is-confirm" : ""}`}
        role="status"
      >
        <strong>{statusLabel}</strong>
        {methodLabel ? <span className="bk-order-status-method">{methodLabel}</span> : null}
        {status === "confirming_done" ? (
          <span className="bk-order-status-hint">Say if you need anything else</span>
        ) : null}
        {held ? <span className="bk-order-status-hint">Bag ready, cash on delivery</span> : null}
        {upiReady ? <span className="bk-order-status-hint">Draft link only — not charged</span> : null}
      </div>

      {(holdLines.length > 0 || partLines.length > 0) && (
        <div className="bk-oos-panel" role="region" aria-label="Stock issues">
          <div className="bk-oos-summary">
            {holdLines.length > 0 ? (
              <span className="bk-chip bk-chip-oos">
                {holdLines.length} OOS hold{holdLines.length === 1 ? "" : "s"}
              </span>
            ) : null}
            {partLines.length > 0 ? (
              <span className="bk-chip bk-chip-part">
                {partLines.length} part-fill{partLines.length === 1 ? "" : "s"}
              </span>
            ) : null}
          </div>
          {holdLines.length > 0 ? (
            <ul className="bk-oos-list">
              {holdLines.map((line, index) => (
                <li key={`oos-${line.sku}-${index}`}>
                  <span className="bk-oos-item-name">{line.name || line.phrase}</span>
                  {line.substitutes.length > 0 ? (
                    <span className="bk-oos-item-hint">Try {line.substitutes.join(" / ")}</span>
                  ) : (
                    <span className="bk-oos-item-hint">No substitute in stock</span>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {canEditCart && holdLines.length > 0 ? (
            <div className="bk-oos-actions" role="group" aria-label="Out of stock actions">
              <button
                type="button"
                className="bk-btn bk-btn-oos"
                disabled={disabled}
                onClick={() => onCartAction("skip oos")}
              >
                Skip all OOS
              </button>
              {substituteChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  className="bk-btn bk-btn-sub"
                  disabled={disabled}
                  title={chip.text}
                  onClick={() => onCartAction(chip.text)}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}

      {views.length === 0 ? (
        <p className="empty">No lines.</p>
      ) : (
        <ol className="lines">
          {views.map((line, index) => {
            const tone = decisionTone(line.decision);
            const title = line.name || line.phrase;
            return (
              <li key={`${line.sku}-${index}`} className={`bk-line bk-line-${tone}`} data-decision={line.decision}>
                <div className="bk-line-head">
                  <div className="bk-line-main">
                    <p className="phrase">{title}</p>
                    {line.name && line.phrase !== "—" && line.name !== line.phrase ? (
                      <p className="bk-line-name">{line.phrase}</p>
                    ) : null}
                  </div>
                  <span className={`bk-chip bk-chip-${tone}`}>{decisionLabel(line)}</span>
                </div>
                <div className="bk-line-meta">
                  <span className="bk-line-qty" title={`SKU ${line.sku} · confidence ${line.confidence}`}>
                    {qtyLabel(line)}
                    {line.price !== "—" ? ` · ${line.price}` : ""}
                  </span>
                  <strong className="bk-line-total">{line.lineTotal}</strong>
                </div>
                {canEditCart && line.decision !== "hold" && line.decision !== "no_match" && onCartAction ? (
                  <LineEditor
                    key={`${title}-${line.qty}`}
                    title={title}
                    qty={line.qtyNum}
                    disabled={disabled}
                    onCartAction={onCartAction}
                  />
                ) : null}
                {canEditCart && line.decision === "hold" && line.substitutes.length > 0 ? (
                  <div className="bk-line-subs" role="group" aria-label={`Substitutes for ${title}`}>
                    {line.substitutes.map((name) => (
                      <button
                        key={name}
                        type="button"
                        className="bk-btn bk-btn-sub"
                        disabled={disabled}
                        onClick={() => onCartAction(`uske jagah ${name}`)}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      <div className="total">
        <span>Total</span>
        <span>{formatRupees(totalPaise)}</span>
      </div>
      {canEditCart ? (
        <p className="bk-order-edit-hint">Change a quantity or remove a line before you pay. The total updates after each edit.</p>
      ) : null}
      {status === "awaiting_payment_choice" || held || upiReady ? (
        <dl className="bk-pay-explain" aria-label="What the payment choices mean">
          <div className={held ? "is-active" : undefined}>
            <dt>Hold bill (cash on delivery)</dt>
            <dd>The bag is kept ready. You pay in person at the shop. Nothing is charged online.</dd>
          </div>
          <div className={upiReady ? "is-active" : undefined}>
            <dt>Pay / UPI</dt>
            <dd>You get a UPI payment link for this total. It is only a draft. The shop confirms the payment on its side.</dd>
          </div>
        </dl>
      ) : null}
      {upiLink ? <UpiDraft link={upiLink} totalPaise={totalPaise} /> : null}
      {id ? (
        <p className="order-link">
          <a href={`/orders/${encodeURIComponent(id)}`}>View JSON</a>
        </p>
      ) : null}
    </article>
  );
}
