"use client";

import { useEffect, useState, type ReactNode } from "react";
import { OVERVIEW_CARD_META, type OverviewCardId } from "../../lib/overview-cards";
import { formatRupees } from "../components/OrderCard";

type ListItem = { id?: string; sku?: string; name?: string; customer_name?: string | null; balance_display?: string; total_display?: string; status?: string; on_hand?: number; days_cover_display?: string; reason?: string; lead_time_days?: number };

export type CardData = {
  error?: boolean;
  total?: number;
  total_display?: string;
  overdue_display?: string;
  items?: ListItem[];
  day?: string;
  sales_display?: string;
  units?: number;
  orders?: number;
  recorded_orders?: number;
  recorded_display?: string;
  counter_profit_display?: string | null;
  actual_profit_display?: string | null;
  expenses_display?: string;
  profit_estimated?: boolean;
  month?: string;
};

type Props = {
  id: OverviewCardId;
  shopId: string | null;
  data: CardData | undefined;
  dataFailed: boolean;
  onJump: (tab: string) => void;
};

function Shell({ id, hint, onJump, children }: { id: OverviewCardId; hint?: string; onJump: (tab: string) => void; children: ReactNode }) {
  const meta = OVERVIEW_CARD_META[id];
  return (
    <article className="od-card od-overview-card" data-card={id} aria-labelledby={`ov-${id}`}>
      <header className="od-card-head">
        <div className="od-card-head-copy">
          <h2 id={`ov-${id}`} style={{ margin: 0, fontSize: "1.05rem" }}>{meta.title}</h2>
          {hint ? <p className="hint" style={{ margin: "0.25rem 0 0" }}>{hint}</p> : null}
        </div>
        <button type="button" className="bk-btn od-pill" onClick={() => onJump(meta.tab)}>View all</button>
      </header>
      {children}
    </article>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="hint od-card-note">{children}</p>;
}

function Rows({ rows }: { rows: Array<{ key: string; left: ReactNode; right?: ReactNode; warn?: boolean }> }) {
  return (
    <ul className="od-status-list">
      {rows.map((row) => (
        <li key={row.key}>
          <span>{row.left}</span>
          {row.right ? <span className={`od-badge ${row.warn ? "warn" : "ok"}`}>{row.right}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Fetches a small JSON resource for the card. Failures become a friendly state, never the raw error. */
function useCardFetch<T>(url: string | null): { value: T | null; failed: boolean; loading: boolean } {
  const [state, setState] = useState<{ value: T | null; failed: boolean; loading: boolean }>({ value: null, failed: false, loading: Boolean(url) });
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(url, { cache: "no-store", signal: controller.signal });
        const body = (await res.json().catch(() => null)) as T | null;
        if (!res.ok || !body) throw new Error("failed");
        setState({ value: body, failed: false, loading: false });
      } catch {
        if (!controller.signal.aborted) setState({ value: null, failed: true, loading: false });
      }
    })();
    return () => controller.abort();
  }, [url]);
  return state;
}

function TopSkusCard({ shopId, onJump }: { shopId: string | null; onJump: (tab: string) => void }) {
  const { value, failed, loading } = useCardFetch<{ top_skus: Array<{ sku: string; name: string; units: number; revenue_paise: number }> }>(
    shopId ? `/api/owner/analytics-charts?shop_id=${encodeURIComponent(shopId)}` : null,
  );
  const items = (value?.top_skus ?? []).slice(0, 5);
  return (
    <Shell id="top_skus" hint="By revenue, last 30 days" onJump={onJump}>
      {failed ? <Note>Could not load this card right now.</Note> : loading ? <Note>Loading…</Note> : items.length === 0 ? (
        <Note>No sales yet. Your best sellers will show up here.</Note>
      ) : (
        <Rows rows={items.map((s) => ({ key: s.sku, left: <><strong>{s.sku}</strong><span className="hint"> · {s.name}</span></>, right: formatRupees(s.revenue_paise) }))} />
      )}
    </Shell>
  );
}

type Brief = { enabled: boolean; send_time: string; channel: string; channel_gap: string | null; last_send: { brief_day: string; status: string } | null };

function DailyBriefSummary({ shopId, onJump }: { shopId: string | null; onJump: (tab: string) => void }) {
  const { value, failed, loading } = useCardFetch<Brief>(shopId ? `/api/owner/daily-brief?shop_id=${encodeURIComponent(shopId)}` : null);
  return (
    <Shell id="daily_brief" onJump={onJump}>
      {failed ? <Note>Could not load this card right now.</Note> : loading || !value ? <Note>Loading…</Note> : (
        <Rows
          rows={[
            { key: "on", left: <span>Daily brief</span>, right: value.enabled ? `On at ${value.send_time}` : "Off", warn: !value.enabled },
            { key: "last", left: <span className="hint">{value.last_send ? `Last: ${value.last_send.status} for ${value.last_send.brief_day}` : "Not sent yet"}</span> },
            ...(value.channel_gap ? [{ key: "gap", left: <span className="hint">{value.channel_gap}</span> }] : []),
          ]}
        />
      )}
    </Shell>
  );
}

/** "1.40" becomes "1.40 days left" (a cover of exactly 1 reads "1 day left"); a missing value stays as is. */
export function coverLabel(display: string | undefined): string {
  const text = (display ?? "").trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return text;
  return `${text} ${Number(text) === 1 ? "day" : "days"} left`;
}

export function OverviewCard({ id, shopId, data, dataFailed, onJump }: Props) {
  if (id === "top_skus") return <TopSkusCard shopId={shopId} onJump={onJump} />;
  if (id === "daily_brief") return <DailyBriefSummary shopId={shopId} onJump={onJump} />;
  const meta = OVERVIEW_CARD_META[id];
  if (dataFailed || data?.error) {
    return <Shell id={id} onJump={onJump}><Note>Could not load this card right now.</Note></Shell>;
  }
  if (!data) return <Shell id={id} onJump={onJump}><Note>Loading…</Note></Shell>;
  const items = data.items ?? [];

  switch (id) {
    case "sales_today":
      return (
        <Shell id={id} hint={data.day ? `Shop day ${data.day} (Asia/Kolkata)` : meta.hint} onJump={onJump}>
          <Rows
            rows={[
              { key: "v", left: <span>Sales value</span>, right: data.sales_display ?? "₹0.00" },
              { key: "u", left: <span>Units sold</span>, right: String(data.units ?? 0) },
              { key: "o", left: <span>Orders</span>, right: String(data.orders ?? 0) },
              { key: "r", left: <span>Recorded by you</span>, right: `${data.recorded_orders ?? 0} · ${data.recorded_display ?? "₹0.00"}` },
              { key: "cp", left: <span>Counter profit</span>, right: data.counter_profit_display ?? "n/a" },
              { key: "ex", left: <span>Expenses</span>, right: data.expenses_display ?? "₹0.00" },
              { key: "ap", left: <span>Actual profit</span>, right: data.actual_profit_display ?? "n/a" },
            ]}
          />
          {data.profit_estimated ? <Note>Counter profit uses an estimated cost for some items.</Note> : null}
          {!data.units && !data.orders ? <Note>No sales yet today.</Note> : null}
        </Shell>
      );
    case "stock_alerts":
      return (
        <Shell id={id} hint={`${data.total ?? 0} need attention`} onJump={onJump}>
          {items.length === 0 ? <Note>All clear. Nothing is running low.</Note> : (
            <Rows rows={items.map((a) => ({ key: String(a.sku), warn: true, left: <><strong>{a.sku}</strong><span className="hint"> · {a.name}</span></>, right: a.reason === "out_of_stock" ? "Out" : coverLabel(a.days_cover_display) }))} />
          )}
        </Shell>
      );
    case "orders_pending":
      return (
        <Shell id={id} hint={`${data.total ?? 0} waiting`} onJump={onJump}>
          {items.length === 0 ? <Note>No orders waiting on you.</Note> : (
            <Rows rows={items.map((o) => ({ key: String(o.id), warn: true, left: <><strong>{o.customer_name ?? "Customer"}</strong><span className="hint"> · {o.total_display}</span></>, right: String(o.status).replace(/_/g, " ") }))} />
          )}
        </Shell>
      );
    case "udhaar":
      return (
        <Shell id={id} hint={`${data.total ?? 0} customers owe ${data.total_display ?? "₹0.00"}`} onJump={onJump}>
          {items.length === 0 ? <Note>No one owes you anything.</Note> : (
            <Rows rows={items.map((c) => ({ key: String(c.id), warn: true, left: <strong>{c.name}</strong>, right: c.balance_display }))} />
          )}
        </Shell>
      );
    case "vendor_dues":
      return (
        <Shell id={id} hint={`${data.total ?? 0} vendors owed ${data.total_display ?? "₹0.00"}`} onJump={onJump}>
          {items.length === 0 ? <Note>You do not owe any vendor.</Note> : (
            <Rows rows={items.map((v) => ({ key: String(v.id), warn: true, left: <strong>{v.name}</strong>, right: v.balance_display }))} />
          )}
        </Shell>
      );
    case "expenses":
      return (
        <Shell id={id} hint={`${data.month ?? "This month"}: ${data.total ?? 0} entries`} onJump={onJump}>
          <Rows
            rows={[
              { key: "cp", left: <span>Counter profit</span>, right: data.counter_profit_display ?? "n/a" },
              { key: "ex", left: <span>Expenses</span>, right: data.total_display ?? "₹0.00", warn: (data.total ?? 0) > 0 },
              { key: "ap", left: <span>Actual profit</span>, right: data.actual_profit_display ?? "n/a" },
            ]}
          />
          {items.length === 0 ? <Note>No expenses this month.</Note> : (
            <Rows rows={items.map((c) => ({ key: String(c.id), left: <span>{c.name}</span>, right: c.balance_display }))} />
          )}
          {data.profit_estimated ? <Note>Counter profit uses an estimated cost for some items.</Note> : null}
        </Shell>
      );
    case "vendors":
      return (
        <Shell id={id} hint={`${data.total ?? 0} vendors`} onJump={onJump}>
          {items.length === 0 ? <Note>No vendors yet. Add one from the Vendors tab.</Note> : (
            <Rows rows={items.map((v) => ({ key: String(v.id), left: <strong>{v.name}</strong>, right: `${v.lead_time_days ?? 0}d lead` }))} />
          )}
        </Shell>
      );
    default:
      return null;
  }
}
