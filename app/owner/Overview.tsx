"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { DeskOrder } from "./OrdersDesk";
import { onboardingProgress, onboardingSteps } from "../../lib/onboarding";
import {
  DEFAULT_LAYOUT,
  OVERVIEW_CARD_IDS,
  OVERVIEW_CARD_META,
  moveCard,
  resolveLayout,
  toggleCard,
  type OverviewCardId,
} from "../../lib/overview-cards";
import type { ChannelView, VendorView } from "./panels";
import { OverviewCard, type CardData } from "./OverviewCards";

type Props = {
  shopName: string | null;
  orders: DeskOrder[];
  shopId: string | null;
  vendors: VendorView[];
  channel: ChannelView | null;
  productCount?: number;
  onJump: (tab: string) => void;
};

export function Overview({
  shopName,
  orders,
  shopId,
  vendors,
  channel,
  productCount = 0,
  onJump,
}: Props) {
  const [layout, setLayout] = useState<OverviewCardId[]>([...DEFAULT_LAYOUT]);
  const [layoutReady, setLayoutReady] = useState(false);
  const [layoutFailed, setLayoutFailed] = useState(false);
  const [layoutTry, setLayoutTry] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<OverviewCardId[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [data, setData] = useState<Record<string, CardData>>({});
  const [dataFailed, setDataFailed] = useState(false);

  useEffect(() => {
    if (!shopId) return;
    setLayoutFailed(false);
    setLayoutReady(false);
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(`/api/owner/overview-layout?shop_id=${encodeURIComponent(shopId)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as { cards?: unknown };
        if (!res.ok) throw new Error("layout");
        setLayout(resolveLayout(body.cards));
      } catch {
        if (!controller.signal.aborted) setLayoutFailed(true);
      } finally {
        if (!controller.signal.aborted) setLayoutReady(true);
      }
    })();
    return () => controller.abort();
  }, [shopId, layoutTry]);

  // Only the cards on the Overview are loaded. top_skus and daily_brief fetch their own data inside the card.
  const shownKey = layout.filter((id) => id !== "top_skus" && id !== "daily_brief").join(",");
  useEffect(() => {
    if (!shopId || !layoutReady || !shownKey) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(`/api/owner/overview?shop_id=${encodeURIComponent(shopId)}&cards=${shownKey}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as { cards?: Record<string, CardData> };
        if (!res.ok || !body.cards) throw new Error("overview");
        setData(body.cards);
        setDataFailed(false);
      } catch {
        if (!controller.signal.aborted) setDataFailed(true);
      }
    })();
    return () => controller.abort();
  }, [shopId, layoutReady, shownKey]);

  const startEdit = useCallback(() => {
    setDraft(layout);
    setNotice(null);
    setEditing(true);
  }, [layout]);

  async function save() {
    if (!shopId) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/owner/overview-layout", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shop_id: shopId, cards: draft }),
      });
      const body = (await res.json().catch(() => ({}))) as { cards?: unknown };
      if (!res.ok) throw new Error("save");
      setLayout(resolveLayout(body.cards));
      setEditing(false);
    } catch {
      setNotice("Could not save your layout. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function resetToDefault() {
    if (!shopId) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/owner/overview-layout?shop_id=${encodeURIComponent(shopId)}`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { cards?: unknown };
      if (!res.ok) throw new Error("reset");
      const next = resolveLayout(body.cards);
      setLayout(next);
      setDraft(next);
      setEditing(false);
    } catch {
      setNotice("Could not reset your layout. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const offCards = useMemo(() => OVERVIEW_CARD_IDS.filter((id) => !draft.includes(id)), [draft]);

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
      <section className="od-card od-overview-bar" aria-label="Customise overview">
        {editing ? (
          <div className="od-edit">
            <div className="od-card-head">
              <div className="od-card-head-copy">
                <h2 style={{ margin: 0, fontSize: "1.05rem" }}>Edit overview</h2>
                <p className="hint" style={{ margin: "0.25rem 0 0" }}>Add or remove cards and change their order.</p>
              </div>
            </div>
            <ul className="od-edit-list">
              {draft.map((id, index) => (
                <li key={id}>
                  <span className="od-edit-name">
                    <strong>{OVERVIEW_CARD_META[id].title}</strong>
                    <span className="hint"> · {OVERVIEW_CARD_META[id].hint}</span>
                  </span>
                  <span className="od-edit-actions">
                    <button type="button" className="bk-btn od-pill" aria-label={`Move ${OVERVIEW_CARD_META[id].title} up`} disabled={index === 0 || busy} onClick={() => setDraft(moveCard(draft, id, -1))}>Up</button>
                    <button type="button" className="bk-btn od-pill" aria-label={`Move ${OVERVIEW_CARD_META[id].title} down`} disabled={index === draft.length - 1 || busy} onClick={() => setDraft(moveCard(draft, id, 1))}>Down</button>
                    <button type="button" className="bk-btn od-pill" aria-label={`Remove ${OVERVIEW_CARD_META[id].title}`} disabled={busy} onClick={() => setDraft(toggleCard(draft, id))}>Remove</button>
                  </span>
                </li>
              ))}
              {offCards.map((id) => (
                <li key={id} data-off="true">
                  <span className="od-edit-name">
                    <strong>{OVERVIEW_CARD_META[id].title}</strong>
                    <span className="hint"> · {OVERVIEW_CARD_META[id].hint}</span>
                  </span>
                  <span className="od-edit-actions">
                    <button type="button" className="bk-btn od-pill od-pill-primary" aria-label={`Add ${OVERVIEW_CARD_META[id].title}`} disabled={busy} onClick={() => setDraft(toggleCard(draft, id))}>Add</button>
                  </span>
                </li>
              ))}
            </ul>
            <div className="od-edit-footer">
              <button type="button" className="bk-btn od-pill od-pill-primary" disabled={busy} onClick={() => void save()}>Save</button>
              <button type="button" className="bk-btn od-pill" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
              <button type="button" className="bk-btn od-pill" disabled={busy} onClick={() => void resetToDefault()}>Reset to default</button>
            </div>
          </div>
        ) : (
          <div className="od-card-head">
            <div className="od-card-head-copy">
              <h2 style={{ margin: 0, fontSize: "1.05rem" }}>Your overview</h2>
              <p className="hint" style={{ margin: "0.25rem 0 0" }}>Pick the cards you want to see here.</p>
            </div>
            <button type="button" className="bk-btn od-pill" onClick={startEdit} disabled={!shopId || !layoutReady || layoutFailed}>Edit overview</button>
          </div>
        )}
        {layoutFailed ? (
          <p className="hint od-notice" role="status">
            Could not load your saved layout.{" "}
            <button type="button" className="bk-btn od-pill" onClick={() => setLayoutTry((n) => n + 1)}>Try again</button>
          </p>
        ) : null}
        {notice ? <p className="hint od-notice" role="status">{notice}</p> : null}
      </section>

      {layoutReady && layout.length === 0 ? (
        <article className="od-card od-empty-overview">
          <p style={{ margin: 0 }}>Your overview is empty. Use Edit overview to add the cards you want to see.</p>
        </article>
      ) : null}

      {layoutReady && !layoutFailed ? layout.map((id) => (
        <OverviewCard key={id} id={id} shopId={shopId} data={data[id]} dataFailed={dataFailed} onJump={onJump} />
      )) : null}
    </div>
  );
}
