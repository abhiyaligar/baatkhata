"use client";

import { useEffect, useState } from "react";
import { formatRupees } from "../components/OrderCard";

type Charts = {
  from: string;
  to: string;
  sales: Array<{ day: string; units: number; revenue_paise: number }>;
  top_skus: Array<{ sku: string; name: string; units: number; revenue_paise: number }>;
  orders_by_status: Array<{ label: string; count: number }>;
  orders_by_payment: Array<{ label: string; count: number }>;
  orders_by_channel: Array<{ label: string; count: number }>;
  udhaar: Array<{ day: string; balance_paise: number }>;
  stock: { total: number; out_of_stock: number; in_stock: number };
  expenses: {
    total_paise: number;
    by_day: Array<{ day: string; total_paise: number }>;
    by_category: Array<{ category: string; label: string; total_paise: number }>;
    by_month: Array<{ month: string; total_paise: number }>;
    counter_profit_paise: number | null;
    actual_profit_paise: number | null;
    estimated_cost_skus: number;
  };
};

const W = 640;
const H = 180;
const PAD = { l: 8, r: 8, t: 10, b: 22 };

function shortDay(day: string): string {
  const [, m, d] = day.split("-");
  return `${d}/${m}`;
}

/** Line (or area) chart over days. Pure SVG, colours come from the owner theme variables. */
function LineChart({ points, label }: { points: Array<{ day: string; value: number }>; label: string }) {
  const max = Math.max(1, ...points.map((p) => p.value));
  const min = Math.min(0, ...points.map((p) => p.value));
  const span = max - min || 1;
  const x = (i: number) => PAD.l + (points.length <= 1 ? 0 : (i * (W - PAD.l - PAD.r)) / (points.length - 1));
  const y = (v: number) => PAD.t + (1 - (v - min) / span) * (H - PAD.t - PAD.b);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const base = y(Math.max(0, min));
  const area = `${line} L${x(points.length - 1).toFixed(1)},${base.toFixed(1)} L${x(0).toFixed(1)},${base.toFixed(1)} Z`;
  return (
    <svg className="od-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="none">
      <line className="od-chart-axis" x1={PAD.l} x2={W - PAD.r} y1={base} y2={base} />
      <path className="od-chart-area" d={area} />
      <path className="od-chart-line" d={line} />
      {points.length > 0 ? (
        <>
          <text className="od-chart-tick" x={PAD.l} y={H - 6}>
            {shortDay(points[0]!.day)}
          </text>
          <text className="od-chart-tick" x={W - PAD.r} y={H - 6} textAnchor="end">
            {shortDay(points[points.length - 1]!.day)}
          </text>
        </>
      ) : null}
    </svg>
  );
}

/** Horizontal bars in a list: label, bar, value. */
function BarList({ rows, format }: { rows: Array<{ key: string; label: string; value: number }>; format: (value: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="od-bar-list">
      {rows.map((row) => (
        <li key={row.key}>
          <span className="od-bar-label" title={row.label}>
            {row.label}
          </span>
          <span className="od-bar-track">
            <span className="od-bar-fill" style={{ width: `${Math.max(2, (row.value / max) * 100)}%` }} />
          </span>
          <span className="od-bar-value">{format(row.value)}</span>
        </li>
      ))}
    </ul>
  );
}

const humanize = (value: string) => value.replace(/_/g, " ");

/** Charts from the database. Fetches only when mounted, which is when the Analytics tab opens. */
/** Empty state for the expenses panel, which sits under a profit summary that always has numbers. */
export const EXPENSES_EMPTY_COPY = "No expenses in the last 30 days.";

export function OwnerCharts({ shopId, refreshKey = 0 }: { shopId: string | null; refreshKey?: number }) {
  const [data, setData] = useState<Charts | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!shopId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(`/api/owner/analytics-charts?shop_id=${encodeURIComponent(shopId)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok) throw new Error(typeof body.error === "string" ? body.error : `Request failed (${res.status})`);
        setData(body as unknown as Charts);
        setError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load charts.");
      }
    })();
    return () => controller.abort();
  }, [shopId, refreshKey]);

  if (error) {
    return (
      <section className="panel" aria-labelledby="charts-heading">
        <h2 id="charts-heading">Charts</h2>
        <p className="error" role="alert">
          {error}
        </p>
      </section>
    );
  }
  if (!data) {
    return (
      <section className="panel" aria-labelledby="charts-heading">
        <h2 id="charts-heading">Charts</h2>
        <p className="hint">Loading charts…</p>
      </section>
    );
  }

  const totalRevenue = data.sales.reduce((sum, d) => sum + d.revenue_paise, 0);
  const hasSales = data.sales.some((d) => d.revenue_paise > 0);
  const hasUdhaar = data.udhaar.some((d) => d.balance_paise !== 0);
  const closing = data.udhaar[data.udhaar.length - 1]?.balance_paise ?? 0;
  const empty = <p className="hint">No data in the last 30 days.</p>;

  return (
    <div className="grid gap-4">
      <section className="panel" aria-labelledby="sales-chart-heading">
        <h2 id="sales-chart-heading">Daily sales value (30 days)</h2>
        <p className="hint">
          Units sold times current price, per shop day (Asia/Kolkata), {shortDay(data.from)} to {shortDay(data.to)}.
          {hasSales ? ` Total ${formatRupees(totalRevenue)}.` : ""}
        </p>
        {hasSales ? (
          <LineChart points={data.sales.map((d) => ({ day: d.day, value: d.revenue_paise }))} label="Daily sales value, last 30 days" />
        ) : (
          empty
        )}
      </section>

      <section className="panel" aria-labelledby="top-sku-chart-heading">
        <h2 id="top-sku-chart-heading">Top SKUs by sales value (30 days)</h2>
        {data.top_skus.length === 0 ? (
          empty
        ) : (
          <BarList
            rows={data.top_skus.map((s) => ({ key: s.sku, label: `${s.sku} ${s.name}`, value: s.revenue_paise }))}
            format={(v) => formatRupees(v)}
          />
        )}
      </section>

      <section className="panel" aria-labelledby="orders-chart-heading">
        <h2 id="orders-chart-heading">Orders (30 days)</h2>
        {data.orders_by_status.length === 0 ? (
          empty
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <h3>Orders by status</h3>
              <BarList
                rows={data.orders_by_status.map((r) => ({ key: r.label, label: humanize(r.label), value: r.count }))}
                format={String}
              />
            </div>
            <div>
              <h3>Orders by channel</h3>
              <BarList
                rows={data.orders_by_channel.map((r) => ({ key: r.label, label: r.label, value: r.count }))}
                format={String}
              />
            </div>
            <div>
              <h3>Orders by payment</h3>
              <BarList
                rows={data.orders_by_payment.map((r) => ({ key: r.label, label: humanize(r.label), value: r.count }))}
                format={String}
              />
            </div>
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="udhaar-chart-heading">
        <h2 id="udhaar-chart-heading">Udhaar owed (30 days)</h2>
        <p className="hint">Running balance customers owe the shop. Now {formatRupees(closing)}.</p>
        {hasUdhaar ? (
          <LineChart points={data.udhaar.map((d) => ({ day: d.day, value: d.balance_paise }))} label="Udhaar balance, last 30 days" />
        ) : (
          empty
        )}
      </section>

      <section className="panel" aria-labelledby="expenses-chart-heading">
        <h2 id="expenses-chart-heading">Expenses and profit (30 days)</h2>
        <ul className="od-list" aria-label="Profit for the last 30 days">
          <li>
            Counter profit (sales minus cost of goods):{" "}
            <strong>{data.expenses.counter_profit_paise == null ? "Not set" : formatRupees(data.expenses.counter_profit_paise)}</strong>
          </li>
          <li>
            Expenses: <strong>{formatRupees(data.expenses.total_paise)}</strong>
          </li>
          <li>
            Actual profit (Counter profit minus expenses):{" "}
            <strong>{data.expenses.actual_profit_paise == null ? "Not set" : formatRupees(data.expenses.actual_profit_paise)}</strong>
          </li>
        </ul>
        {data.expenses.estimated_cost_skus > 0 ? (
          <p className="hint">
            {data.expenses.estimated_cost_skus} item{data.expenses.estimated_cost_skus === 1 ? " uses" : "s use"} an estimated cost (85% of price), so Counter profit is an estimate.
          </p>
        ) : null}
        {data.expenses.total_paise > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <h3>Expenses by day</h3>
              <LineChart points={data.expenses.by_day.map((d) => ({ day: d.day, value: d.total_paise }))} label="Expenses by day, last 30 days" />
            </div>
            <div>
              <h3>Expenses by category</h3>
              <BarList
                rows={data.expenses.by_category.map((c) => ({ key: c.category, label: c.label, value: c.total_paise }))}
                format={(v) => formatRupees(v)}
              />
            </div>
          </div>
        ) : (
          <p className="hint">{EXPENSES_EMPTY_COPY}</p>
        )}
        <h3>Expenses by month</h3>
        <BarList rows={data.expenses.by_month.map((m) => ({ key: m.month, label: m.month, value: m.total_paise }))} format={(v) => formatRupees(v)} />
      </section>

      <section className="panel" aria-labelledby="stock-chart-heading">
        <h2 id="stock-chart-heading">Stock health</h2>
        {data.stock.total === 0 ? (
          <p className="hint">No active SKUs yet.</p>
        ) : (
          <BarList
            rows={[
              { key: "in", label: "In stock", value: data.stock.in_stock },
              { key: "out", label: "Out of stock", value: data.stock.out_of_stock },
            ]}
            format={(v) => `${v} of ${data.stock.total}`}
          />
        )}
      </section>
    </div>
  );
}
