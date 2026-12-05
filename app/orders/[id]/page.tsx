"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { JsonPane } from "../../components/JsonPane";
import { Thread, type ThreadMessage } from "../../components/Thread";
import { FULFILLMENT_LABEL, orderProgress } from "../../../lib/customer-orders";
import { orderStatusLabel } from "../../../lib/order-labels";
import { resolveInitialDark, writeBkTheme } from "../../../lib/theme";
import "../../glass-theme.css";

type ApiMessage = {
  id: string;
  direction: string;
  body: string;
  blocked: boolean;
  language?: string;
  order_id: string | null;
  payload: unknown;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function errorFrom(body: unknown, status: number): string {
  const record = asRecord(body);
  if (record && typeof record.error === "string" && record.error.trim()) return record.error;
  return `Request failed (${status})`;
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function shopParts(body: unknown): Record<string, unknown>[] {
  const root = asRecord(body);
  if (!root) return [];
  const nested = asRecord(root.shop);
  return nested ? [nested, root] : [root];
}

function shopIdFrom(body: unknown): string | null {
  for (const source of shopParts(body)) {
    const id = stringField(source, "id") ?? stringField(source, "shop_id");
    if (id) return id;
  }
  return null;
}

function shopNameFrom(body: unknown): string | null {
  for (const source of shopParts(body)) {
    const name = stringField(source, "name");
    if (name) return name;
  }
  return null;
}

function isBlocked(value: unknown): boolean {
  return value === true || value === "true" || value === 1;
}

function recordsFrom(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const record = asRecord(item);
    return record ? [record] : [];
  });
}

function listFrom(body: unknown, keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(body)) return recordsFrom(body);
  const root = asRecord(body);
  if (!root) return [];
  for (const key of keys) {
    if (Array.isArray(root[key])) return recordsFrom(root[key]);
  }
  return [];
}

function mapMessage(raw: Record<string, unknown>, index: number): ApiMessage {
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : `message-${index}`,
    direction: typeof raw.direction === "string" ? raw.direction : "",
    body: typeof raw.body === "string" ? raw.body : "",
    blocked: isBlocked(raw.blocked),
    language: typeof raw.language === "string" ? raw.language : undefined,
    order_id: typeof raw.order_id === "string" && raw.order_id ? raw.order_id : null,
    payload: Object.prototype.hasOwnProperty.call(raw, "payload") ? raw.payload : null,
  };
}

function toThread(messages: ApiMessage[]): ThreadMessage[] {
  return messages.map((message) => ({
    id: message.id,
    direction: message.direction,
    body: message.body,
    blocked: message.blocked,
    language: message.language,
  }));
}

function whoLabel(direction: string): string {
  if (direction === "in" || direction === "inbound") return "Customer";
  if (direction === "out" || direction === "outbound") return "Shop";
  return direction || "Message";
}

function Header({
  shopName,
  dark,
  onToggleDark,
}: {
  shopName: string | null;
  dark: boolean;
  onToggleDark: () => void;
}) {
  return (
    <header className="bk-mast">
      <div className="bk-brand-block">
        <p className="bk-brand">
          <span className="bk-brand-mark" aria-hidden="true" />
          BaatKhata
          {shopName ? <span className="muted"> · {shopName}</span> : null}
        </p>
        <nav className="bk-mode-nav" aria-label="Workspace mode">
          <a href="/counter">Counter</a>
          <a href="/owner">Owner</a>
          <a href="/settings">Settings</a>
        </nav>
      </div>
      <div className="bk-tools">
        <button
          type="button"
          className="bk-icon-btn"
          aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          aria-pressed={dark}
          onClick={onToggleDark}
          title={dark ? "Light mode" : "Dark mode"}
        >
          <span aria-hidden="true">{dark ? "☀" : "☾"}</span>
        </button>
      </div>
    </header>
  );
}

export default function OrderPage() {
  const params = useParams();
  const rawId = params?.id;
  const orderId = Array.isArray(rawId) ? rawId[0] : rawId;
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(resolveInitialDark());
  }, []);

  function toggleDark() {
    setDark((prev) => {
      const next = !prev;
      writeBkTheme(next ? "dark" : "light");
      return next;
    });
  }

  const [shopName, setShopName] = useState<string | null>(null);
  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [payload, setPayload] = useState<unknown>(null);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!orderId) {
      setLoading(false);
      setError("Order id is missing.");
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;

    (async () => {
      setLoading(true);
      setError(null);
      setReady(false);
      setMessages([]);
      try {
        const [shopRes, orderRes] = await Promise.all([
          fetch("/api/shop", { cache: "no-store", signal }),
          fetch(`/api/orders/${encodeURIComponent(orderId)}`, { cache: "no-store", signal }),
        ]);
        const shopBody = await readBody(shopRes);
        const orderBody = await readBody(orderRes);
        if (signal.aborted) return;
        if (!orderRes.ok) throw new Error(errorFrom(orderBody, orderRes.status));
        if (orderBody === null) throw new Error("Order response was empty.");
        // Show the order JSON unchanged. Do not reconcile it with the message text.
        setPayload(orderBody);
        setReady(true);

        if (!shopRes.ok) throw new Error(errorFrom(shopBody, shopRes.status));
        const shopId = shopIdFrom(shopBody);
        if (!shopId) throw new Error("The shop response did not include a shop id.");
        setShopName(shopNameFrom(shopBody));

        const query = new URLSearchParams({
          shop_id: shopId,
          audience: "customer",
          order_id: orderId,
        });
        const msgRes = await fetch(`/api/messages?${query.toString()}`, { cache: "no-store", signal });
        const msgBody = await readBody(msgRes);
        if (!msgRes.ok) throw new Error(errorFrom(msgBody, msgRes.status));
        if (signal.aborted) return;
        setMessages(listFrom(msgBody, ["messages"]).map(mapMessage));
      } catch (err) {
        if (isAbort(err) || signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load the order.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [orderId]);

  const orderRecord = asRecord(payload);
  const status = typeof orderRecord?.status === "string" ? orderRecord.status : "";
  const fulfillment = orderRecord?.fulfillment === "delivery" ? "delivery" : "pickup";
  const deliveryNote = typeof orderRecord?.delivery_note === "string" ? orderRecord.delivery_note : null;
  const totalDisplay = typeof orderRecord?.total_display === "string" ? orderRecord.total_display : null;
  const orderLines = recordsFrom(orderRecord?.lines).filter((line) => Number(line.fulfilled_qty ?? 0) > 0 || Number(line.qty ?? 0) > 0);
  const steps = status ? orderProgress(status) : [];

  const showPayloads = messages.some((message) => message.payload !== null && message.payload !== undefined);

  return (
    <div className={`bk-app${dark ? " dark" : ""}`}>
      <div className="bk-shell">
      <Header shopName={shopName} dark={dark} onToggleDark={toggleDark} />
      <main className="stack">
        <div className="bk-hero">
          <div>
            <h1>Order</h1>
            {orderId ? <p className="muted order-id">{orderId}</p> : null}
          </div>
        </div>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {ready && status ? (
          <section className="pane" aria-label="Order status">
            <h2>{orderStatusLabel(status)}</h2>
            <ol className="bk-order-steps">
              {steps.map((step) => (
                <li key={step.id} aria-current={step.state === "current" ? "step" : undefined} data-state={step.state}>
                  {step.state === "done" ? "Done: " : step.state === "current" ? "Now: " : "Next: "}
                  {step.label}
                </li>
              ))}
            </ol>
            <p className="muted">
              {FULFILLMENT_LABEL[fulfillment]}
              {fulfillment === "delivery" && deliveryNote ? ` to ${deliveryNote}` : ""}
            </p>
            {orderLines.length > 0 ? (
              <ul>
                {orderLines.map((line, index) => (
                  <li key={index}>
                    {String(line.fulfilled_qty ?? line.qty)} x {typeof line.name === "string" && line.name ? line.name : String(line.raw_phrase ?? "Item")}
                    {typeof line.line_total_display === "string" ? ` · ${line.line_total_display}` : ""}
                  </li>
                ))}
              </ul>
            ) : null}
            {totalDisplay ? <p><strong>Total {totalDisplay}</strong></p> : null}
          </section>
        ) : null}
        <div className="order-panes">
          <section className="pane" aria-label="Messages">
            <h2>Messages</h2>
            {loading ? (
              <p className="empty">Loading…</p>
            ) : (
              <Thread messages={toThread(messages)} emptyLabel="No messages for this order." />
            )}
          </section>
          <section className="pane" aria-label="JSON">
            <h2>JSON</h2>
            {ready ? (
              <JsonPane payload={payload} />
            ) : loading ? (
              <p className="empty">Loading…</p>
            ) : null}
            {showPayloads ? (
              <div className="subsection">
                <h3>Message payloads</h3>
                <div className="stack">
                  {messages.map((message, index) => (
                    <div key={`${message.id}-${index}`}>
                      <p className="muted">
                        {whoLabel(message.direction)}
                        {message.blocked ? " · Blocked" : ""}
                      </p>
                      <JsonPane payload={message.payload} label="Message payload" />
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        </div>
      </main>
      </div>
    </div>
  );
}
