"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Composer, type ComposerPart } from "./components/Composer";
import { OrderCard } from "./components/OrderCard";
import { PayChoice } from "./components/PayChoice";
import { Thread, type ThreadMessage } from "./components/Thread";
import { READING_STATUS, readInboundStream } from "../lib/inbound-stream";

const FOLLOW_UP = new Set(["needs_name", "needs_clarification", "awaiting_payment_choice"]);

type ApiMessage = {
  id: string;
  direction: string;
  body: string;
  blocked: boolean;
  language?: string;
  order_id: string | null;
};

type OrderFields = {
  id: string;
  status: string;
  payMethod: string | null;
  lines: unknown[];
  totalPaise: unknown;
  upiLink: string | null;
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
  };
}

function preferOrder(value: unknown): unknown {
  const record = asRecord(value);
  if (!record) return value;
  const nested = asRecord(record.order);
  if (nested && ("lines" in nested || "total_paise" in nested || "status" in nested)) return nested;
  return value;
}

function orderFields(value: unknown): OrderFields | null {
  const record = asRecord(value);
  if (!record) return null;
  if (!("status" in record) && !("lines" in record) && !("total_paise" in record) && !("id" in record)) {
    return null;
  }
  return {
    id: typeof record.id === "string" ? record.id : "",
    status: typeof record.status === "string" ? record.status : "",
    payMethod: typeof record.pay_method === "string" && record.pay_method ? record.pay_method : null,
    lines: Array.isArray(record.lines) ? record.lines : [],
    totalPaise: "total_paise" in record ? record.total_paise : null,
    upiLink: typeof record.upi_link === "string" && record.upi_link ? record.upi_link : null,
  };
}

// A follow-up answer stays on the order that asked a question.
function followUpOrderId(value: unknown): string | null {
  const fields = orderFields(value);
  if (!fields?.id || !FOLLOW_UP.has(fields.status)) return null;
  return fields.id;
}

function latestOrderId(messages: ApiMessage[]): string | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const orderId = messages[index]?.order_id;
    if (orderId) return orderId;
  }
  return undefined;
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

function Header({ current, shopName }: { current: "counter" | "owner" | "order"; shopName: string | null }) {
  return (
    <header className="topbar">
      <p className="brand">
        BaatKhata
        {shopName ? <span className="muted"> · {shopName}</span> : null}
      </p>
      <nav aria-label="Demo">
        <a href="/" aria-current={current === "counter" ? "page" : undefined}>
          Counter
        </a>
        <a href="/owner" aria-current={current === "owner" ? "page" : undefined}>
          Owner
        </a>
      </nav>
    </header>
  );
}

export default function CounterPage() {
  const [shopId, setShopId] = useState<string | null>(null);
  const [shopName, setShopName] = useState<string | null>(null);
  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [order, setOrder] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const refresh = useCallback(async (shop: string, preferredOrderId?: string, signal?: AbortSignal) => {
    const params = new URLSearchParams({ shop_id: shop, audience: "customer" });
    const msgRes = await fetch(`/api/messages?${params.toString()}`, { cache: "no-store", signal });
    const msgBody = await readBody(msgRes);
    if (!msgRes.ok) throw new Error(errorFrom(msgBody, msgRes.status));
    const nextMessages = listFrom(msgBody, ["messages"]).map(mapMessage);
    const orderId = preferredOrderId ?? latestOrderId(nextMessages);
    if (signal?.aborted) return;
    setMessages(nextMessages);
    if (!orderId) {
      setOrder(null);
      return;
    }
    const orderRes = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, { cache: "no-store", signal });
    const orderBody = await readBody(orderRes);
    if (!orderRes.ok) throw new Error(errorFrom(orderBody, orderRes.status));
    if (orderBody === null) throw new Error("Order response was empty.");
    if (signal?.aborted) return;
    setOrder(preferOrder(orderBody));
  }, []);

  const boot = useCallback(
    async (signal: AbortSignal) => {
      const shopRes = await fetch("/api/shop", { cache: "no-store", signal });
      const shopBody = await readBody(shopRes);
      if (!shopRes.ok) throw new Error(errorFrom(shopBody, shopRes.status));
      const id = shopIdFrom(shopBody);
      if (!id) throw new Error("The shop response did not include a shop id.");
      if (signal.aborted) return;
      setShopId(id);
      setShopName(shopNameFrom(shopBody));
      await refresh(id, undefined, signal);
    },
    [refresh],
  );

  useEffect(() => {
    const controller = new AbortController();
    boot(controller.signal)
      .catch((err: unknown) => {
        if (isAbort(err) || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load the counter.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [boot]);

  async function send(part: ComposerPart): Promise<void> {
    if (busy.current) throw new Error("Please wait.");
    if (!shopId) throw new Error("Shop is not loaded yet.");
    busy.current = true;
    setSending(true);
    setProgress(READING_STATUS);
    setError(null);
    let accepted = false;
    try {
      const body = new FormData();
      body.set("shop_id", shopId);
      if (part.kind === "text") body.set("text", part.text);
      if (part.kind === "audio") body.set("audio", part.file);
      if (part.kind === "image") body.set("image", part.file);
      const orderId = followUpOrderId(order);
      if (orderId) body.set("order_id", orderId);
      body.set("stream", "1");

      const res = await fetch("/api/inbound", {
        method: "POST",
        body,
        cache: "no-store",
        headers: { Accept: "text/event-stream" },
      });
      const data = res.headers.get("content-type")?.includes("text/event-stream")
        ? await readInboundStream(res, (text) => setProgress(text))
        : await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      accepted = true;

      const record = asRecord(data);
      const returnedId =
        record && typeof record.order_id === "string" && record.order_id ? record.order_id : undefined;
      try {
        await refresh(shopId, returnedId);
      } catch (err) {
        if (record) setOrder(preferOrder(record));
        const detail = err instanceof Error ? err.message : "Could not reload.";
        setError(`Sent, but the thread did not reload. ${detail}`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Send failed.";
      setError(message);
      if (!accepted) throw err instanceof Error ? err : new Error(message);
    } finally {
      busy.current = false;
      setSending(false);
      setProgress(null);
    }
  }

  async function choosePayment(method: "counter" | "upi") {
    const fields = orderFields(order);
    if (busy.current || !shopId || !fields?.id || fields.status !== "awaiting_payment_choice") return;
    busy.current = true;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(fields.id)}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ method }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      try {
        await refresh(shopId, fields.id);
      } catch (err) {
        setOrder(preferOrder(data));
        const detail = err instanceof Error ? err.message : "Could not reload.";
        setError(`Payment was saved, but the order did not reload. ${detail}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  const current = orderFields(order);

  return (
    <div className="page">
      <Header current="counter" shopName={shopName} />
      <main>
        <h1>Counter</h1>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {loading ? (
          <p className="empty">Loading…</p>
        ) : shopId ? (
          <div className="split">
            <section aria-label="Thread">
              <h2>Thread</h2>
              <Thread messages={toThread(messages)} />
              {progress ? (
                <p className="notice" role="status">
                  {progress}
                </p>
              ) : null}
              <PayChoice status={current?.status ?? ""} disabled={sending} onChoose={(method) => void choosePayment(method)} />
              <Composer disabled={sending || !shopId} onSend={send} />
            </section>
            <aside aria-label="Current order">
              {current ? (
                <OrderCard
                  id={current.id}
                  status={current.status}
                  payMethod={current.payMethod}
                  lines={current.lines}
                  totalPaise={current.totalPaise}
                  upiLink={current.upiLink}
                />
              ) : (
                <p className="empty">No order yet.</p>
              )}
            </aside>
          </div>
        ) : null}
      </main>
    </div>
  );
}
