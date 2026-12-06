"use client";

import type { DeskOrder } from "./OrdersDesk";
import { onboardingProgress, onboardingSteps } from "../../lib/onboarding";
import type { AnalyticsView, ChannelView, StockAlertView, VendorView } from "./panels";

type Props = {
  shopName: string | null;
  orders: DeskOrder[];
  alerts: StockAlertView[];
  analytics: AnalyticsView | null;
  vendors: VendorView[];
  channel: ChannelView | null;
  productCount?: number;
  onJump: (tab: string) => void;
};

export function Overview({
  shopName,
  orders,
  alerts,
  analytics,
  vendors,
  channel,
  productCount = 0,
  onJump,
}: Props) {
  const sales = analytics?.sales ?? null;
  const daily = analytics?.daily ?? null;
  const coverHot = (analytics?.cover ?? []).filter((row) => row.shouldReorder).slice(0, 6);
  const spark = coverHot.length
    ? coverHot.map((row) => Math.min(100, Math.max(12, Math.round((row.weekQty || 1) * 12))))
    : [28, 40, 34, 58, 46, 72, 64, 80];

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
      </div>
    </div>
  );
}
