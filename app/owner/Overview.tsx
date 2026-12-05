"use client";

import { whatsappUiVisibility } from "../../lib/channels";
import type { DeskOrder } from "./OrdersDesk";
import { onboardingProgress, onboardingSteps } from "../../lib/onboarding";
import { UnmatchedPhrases } from "./UnmatchedPhrases";
import type { AnalyticsView, ChannelView, DraftView, StockAlertView, VendorView } from "./panels";
import { SparkleIcon } from "../components/icons";

type Props = {
  shopName: string | null;
  upiMissing?: boolean;
  orders: DeskOrder[];
  drafts: DraftView[];
  alerts: StockAlertView[];
  analytics: AnalyticsView | null;
  vendors: VendorView[];
  channel: ChannelView | null;
  autonomyEnabled: boolean;
  busy: boolean;
  shopId?: string | null;
  productCount?: number;
  onCheckShelf: () => void;
  onJump: (tab: string) => void;
};

function countByStatus(orders: DeskOrder[], status: string): number {
  return orders.filter((order) => order.status === status).length;
}

function pct(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.max(4, Math.round((part / whole) * 100));
}

export function Overview({
  shopName,
  upiMissing = false,
  orders,
  drafts,
  alerts,
  analytics,
  vendors,
  channel,
  autonomyEnabled,
  busy,
  shopId = null,
  productCount = 0,
  onCheckShelf,
  onJump,
}: Props) {
  const needsName = countByStatus(orders, "needs_name");
  const needsClarification = countByStatus(orders, "needs_clarification");
  const confirmingDone = countByStatus(orders, "confirming_done");
  const awaitingPay = countByStatus(orders, "awaiting_payment_choice");
  const held = countByStatus(orders, "held_for_counter");
  const upi = countByStatus(orders, "upi_draft");
  const pipelineMax = Math.max(
    1,
    needsName,
    needsClarification,
    confirmingDone,
    awaitingPay,
    held + upi,
    orders.length,
  );
  const pendingShelf = drafts.filter((draft) => draft.status === "pending_owner").length;
  const activeVendors = vendors.filter((vendor) => vendor.active).length;
  const sales = analytics?.sales ?? null;
  const daily = analytics?.daily ?? null;
  const coverHot = (analytics?.cover ?? []).filter((row) => row.shouldReorder).slice(0, 6);
  const spark = coverHot.length
    ? coverHot.map((row) => Math.min(100, Math.max(12, Math.round((row.weekQty || 1) * 12))))
    : [28, 40, 34, 58, 46, 72, 64, 80];
  const alertRate = orders.length ? Math.round(((held + upi) / orders.length) * 100) : 0;
  const channelOk = channel?.channel && channel.channel !== "none";
  const waUi = whatsappUiVisibility({
    outboundConfigured: channel?.whatsappConfigured === true,
    inboundReady: channel?.whatsappInboundReady === true,
    selectedChannel: channel?.channel,
  });
  const exploreHint = alerts[0]
    ? `Why is ${alerts[0].sku} only ${alerts[0].daysCoverDisplay} days of cover?`
    : "Which SKUs need a shelf check today?";

  const steps = onboardingSteps({
    shopProfileSet: Boolean(shopName?.trim()),
    productCount,
    vendorCount: vendors.length,
    channelConnected:
      channel?.telegramConfigured === true || channel?.whatsappConfigured === true || channel?.emailConfigured === true,
    orderCount: orders.length,
  });
  const progress = onboardingProgress(steps);

  return (
    <div className="od-grid" aria-label="Owner overview">
      {progress.complete ? null : (
        <article className="od-card od-onboarding" aria-labelledby="onboarding-heading">
          <header className="od-card-head">
            <div className="od-card-head-copy">
              <h2 id="onboarding-heading" style={{ margin: 0, fontSize: "1.15rem", letterSpacing: "-0.03em" }}>
                Get your shop ready ({progress.done} of {progress.total})
              </h2>
              <p className="hint" style={{ margin: "0.25rem 0 0" }}>
                Each step ticks off by itself when the shop has the data.
              </p>
            </div>
          </header>
          <ol className="od-onboarding-list">
            {steps.map((step) => (
              <li key={step.id} data-done={step.done ? "true" : "false"}>
                <span className="od-onboarding-mark" aria-hidden="true">{step.done ? "✓" : "○"}</span>
                <span className="od-onboarding-label">{step.label}</span>
                {step.done ? (
                  <span className="od-onboarding-state">Done</span>
                ) : step.href ? (
                  <a className="bk-btn od-pill" href={step.href}>Open</a>
                ) : (
                  <button type="button" className="bk-btn od-pill" onClick={() => onJump(step.tab)}>
                    Open
                  </button>
                )}
              </li>
            ))}
          </ol>
        </article>
      )}
      <article className="od-card" aria-labelledby="daily-snapshot-heading">
        <header className="od-card-head">
          <div className="od-card-head-copy">
            <h2 id="daily-snapshot-heading" style={{ margin: 0, fontSize: "1.15rem", letterSpacing: "-0.03em" }}>
              Daily sales snapshot
            </h2>
            <p className="hint" style={{ margin: "0.25rem 0 0" }}>
              {daily?.day ? `Shop day ${daily.day} (Asia/Kolkata)` : "Waiting for today's sales"} · held + UPI that day
            </p>
          </div>
          <button type="button" className="bk-btn od-pill" onClick={() => onJump("analytics")}>
            Full analytics
          </button>
        </header>
        <div className="od-kpi-row" style={{ marginTop: "0.85rem" }}>
          <article className="od-card od-kpi">
            <p className="label">Today&apos;s value</p>
            <p className="value">
              {daily?.orderValueDisplay ?? "₹0.00"}
              <span className="od-trend up">held + UPI</span>
            </p>
          </article>
          <article className="od-card od-kpi">
            <p className="label">Units today</p>
            <p className="value">
              {daily?.unitsSold ?? 0}
              <span className="od-trend up">paid today</span>
            </p>
          </article>
          <article className="od-card od-kpi">
            <p className="label">Orders today</p>
            <p className="value">
              {daily?.orderCount ?? 0}
              <span className="od-trend up">at counter</span>
            </p>
          </article>
        </div>
      </article>

      <div className="od-kpi-row">
        <article className="od-card od-kpi">
          <p className="label">Order value (7d)</p>
          <p className="value">
            {sales?.orderValueDisplay ?? "₹0.00"}
            <span className="od-trend up">held + UPI</span>
          </p>
        </article>
        <article className="od-card od-kpi">
          <p className="label">Units sold</p>
          <p className="value">
            {sales?.unitsSold ?? 0}
            <span className="od-trend up">{sales?.windowDays ?? 7}d</span>
          </p>
        </article>
        <button type="button" className="od-card od-kpi od-kpi-button" onClick={() => onJump("stock")}>
          <p className="label">Stock alerts</p>
          <p className="value">
            {alerts.length}
            <span className={`od-trend ${alerts.length ? "down" : "up"}`}>
              {alerts.length ? "needs eye" : "clear"}
            </span>
          </p>
        </button>
      </div>

      <div className="od-overview">
        <article className="od-card">
          <header className="od-card-head">
            <div className="od-card-head-copy">
              <h2 style={{ margin: 0, fontSize: "1.15rem", letterSpacing: "-0.03em" }}>Order funnel</h2>
              <p className="hint" style={{ margin: "0.25rem 0 0" }}>
                Counter pipeline for {shopName ?? "this shop"}, from the 25 most recent orders.
              </p>
            </div>
            <button type="button" className="bk-btn od-pill" onClick={() => onJump("orders")}>
              Open orders
            </button>
          </header>

          <div className="od-funnel">
            <FunnelRow label="Needs name" count={needsName} width={pct(needsName, pipelineMax)} />
            <FunnelRow label="Needs answer" count={needsClarification} width={pct(needsClarification, pipelineMax)} />
            <FunnelRow
              label="Anything else?"
              count={confirmingDone}
              width={pct(confirmingDone, pipelineMax)}
            />
            <FunnelRow
              label="Choose payment"
              count={awaitingPay}
              width={pct(awaitingPay, pipelineMax)}
              solid
            />
            <FunnelRow label="Held / UPI" count={held + upi} width={pct(held + upi, pipelineMax)} />
            <FunnelRow label="Recent orders" count={orders.length} width={pct(orders.length, pipelineMax)} />
          </div>

          <div className="od-glass-input" role="search">
            <span aria-hidden="true"><SparkleIcon size={14} /></span>
            <input
              readOnly
              value={exploreHint}
              aria-label="Suggested next question"
              onFocus={(event) => event.currentTarget.select()}
            />
            <span className="od-chip">/shelf</span>
          </div>
        </article>

        <div className="od-grid">
          <article className="od-card">
            <h2 style={{ margin: 0, fontSize: "1.05rem" }}>Shelf pulse</h2>
            <p className="hint" style={{ margin: "0.25rem 0 0" }}>
              Pending drafts {pendingShelf} · active vendors {activeVendors}
            </p>
            <div className="od-progress">
              <Progress label="Pending owner" value={Math.min(100, pendingShelf * 20)} tone="pink" suffix={`${pendingShelf}`} />
              <Progress
                label="Stock alerts"
                value={Math.min(100, alerts.length * 12)}
                tone="blue"
                suffix={`${alerts.length}`}
              />
              <Progress
                label="Autonomy"
                value={autonomyEnabled ? 100 : 18}
                tone="green"
                suffix={autonomyEnabled ? "on" : "off"}
              />
            </div>
            <div style={{ marginTop: "0.9rem", display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
              <button type="button" className="bk-btn bk-btn-primary od-pill od-pill-primary" disabled={busy} onClick={onCheckShelf}>
                {busy ? "Checking…" : "Check shelf"}
              </button>
              <button type="button" className="bk-btn od-pill" onClick={() => onJump("shelf")}>
                Shelf board
              </button>
            </div>
          </article>

          <article className="od-card od-insight">
            <p style={{ margin: 0, fontWeight: 650, opacity: 0.92 }}>Conversion to held / UPI</p>
            <p className="value">{alertRate}%</p>
            <p>
              {held + upi} settled of {orders.length || 0} recent orders. Use Autonomy and Channels when the desk should act without you.
            </p>
          </article>
        </div>
      </div>

      <div className="od-overview">
        <article className="od-card">
          <header className="od-card-head">
            <div className="od-card-head-copy">
              <h2 style={{ margin: 0, fontSize: "1.05rem" }}>Movement</h2>
              <p className="hint" style={{ margin: "0.25rem 0 0" }}>
                Week qty on SKUs that already need reorder attention.
              </p>
            </div>
            <button type="button" className="bk-btn od-pill" onClick={() => onJump("analytics")}>
              Analytics
            </button>
          </header>
          <div className="od-spark" aria-hidden="true">
            {spark.map((height, index) => (
              <span key={`${height}-${index}`} style={{ height: `${height}%`, animationDelay: `${index * 40}ms` }} />
            ))}
          </div>
          <ul className="od-status-list" style={{ marginTop: "0.9rem" }}>
            {(alerts.slice(0, 4).length
              ? alerts.slice(0, 4)
              : [{ sku: "—", name: "No alerts", onHand: 0, daysCoverDisplay: "—", horizonDays: 0, reason: "ok", suggestedQty: 0 }]
            ).map((alert) => (
              <li key={`${alert.sku}-${alert.name}`}>
                <span>
                  <strong>{alert.sku}</strong>
                  <span className="hint"> · {alert.name}</span>
                </span>
                <span className={`od-badge ${alert.reason === "ok" ? "ok" : "warn"}`}>
                  {alert.reason === "ok" ? "steady" : alert.daysCoverDisplay}
                </span>
              </li>
            ))}
          </ul>
        </article>

        <article className="od-card">
          <h2 style={{ margin: 0, fontSize: "1.05rem" }}>System status</h2>
          <p className="hint" style={{ margin: "0.25rem 0 0.75rem" }}>
            Quick health for the desk, bots, and restock loop.
          </p>
          <ul className="od-status-list">
            <li>
              <span>Owner notes channel</span>
              <span className={`od-badge ${channelOk ? "ok" : "off"}`}>{channelOk ? channel?.channel : "in-app only"}</span>
            </li>
            {waUi.inbound ? (
              <>
            <li>
              <span>WhatsApp outbound</span>
              <span className={`od-badge ${channel?.whatsappConfigured ? "ok" : "off"}`}>
                {channel?.whatsappConfigured ? "ready" : "optional"}
              </span>
            </li>
            <li>
              <span>WhatsApp inbound</span>
              <span className={`od-badge ${channel?.whatsappInboundReady ? "ok" : "off"}`}>
                {channel?.whatsappInboundReady ? "ready" : "optional"}
              </span>
            </li>
              </>
            ) : null}
            <li>
              <span>Telegram</span>
              <span className={`od-badge ${channel?.telegramConfigured ? "ok" : "off"}`}>
                {channel?.telegramConfigured ? "ready" : "missing"}
              </span>
            </li>
            <li>
              <span>Email (receipts / PO)</span>
              <span
                className={`od-badge ${
                  !channel?.emailConfigured ? "off" : channel.emailOnboardingFrom || channel.emailGap ? "warn" : "ok"
                }`}
              >
                {!channel?.emailConfigured
                  ? "optional"
                  : channel.emailOnboardingFrom
                    ? "domain gap"
                    : channel.emailGap
                      ? "gap"
                      : "ready"}
              </span>
            </li>
            <li>
              <span>Shop UPI ID</span>
              <span className={`od-badge ${upiMissing ? "warn" : "ok"}`}>{upiMissing ? "not set" : "set"}</span>
            </li>
            <li>
              <span>Autonomy rule</span>
              <span className={`od-badge ${autonomyEnabled ? "ok" : "off"}`}>{autonomyEnabled ? "enabled" : "disabled"}</span>
            </li>
            <li>
              <span>Vendors on file</span>
              <span className="od-badge ok">{activeVendors}</span>
            </li>
          </ul>
          <div style={{ marginTop: "0.9rem", display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
            <button type="button" className="bk-btn od-pill" onClick={() => onJump("channels")}>
              Channels
            </button>
            <button type="button" className="bk-btn od-pill" onClick={() => onJump("vendors")}>
              Vendors
            </button>
            <button type="button" className="bk-btn od-pill" onClick={() => onJump("autonomy")}>
              Autonomy
            </button>
            <button type="button" className="bk-btn od-pill" onClick={() => onJump("activity")}>
              Activity
            </button>
          </div>
        </article>
      </div>
      <UnmatchedPhrases shopId={shopId} />
    </div>
  );
}

function FunnelRow({
  label,
  count,
  width,
  solid = false,
}: {
  label: string;
  count: number;
  width: number;
  solid?: boolean;
}) {
  return (
    <div className="od-funnel-row">
      <span>{label}</span>
      <div className="od-bar">
        <i className={solid ? "solid" : undefined} style={{ ["--od-w" as string]: `${width}%` }} />
      </div>
      <span className="od-bar-meta">{count}</span>
    </div>
  );
}

function Progress({
  label,
  value,
  tone,
  suffix,
}: {
  label: string;
  value: number;
  tone: "blue" | "green" | "pink";
  suffix: string;
}) {
  return (
    <div className="od-progress-row">
      <header>
        <span>{label}</span>
        <span>{suffix}</span>
      </header>
      <div className="od-progress-track">
        <i className={tone} style={{ ["--od-w" as string]: `${Math.max(6, value)}%` }} />
      </div>
    </div>
  );
}
