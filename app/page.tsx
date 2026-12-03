"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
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

type Customer = {
  id: string;
  shop_id: string;
  email: string;
  name: string;
};

type ChatTab = {
  id: string;
  title: string;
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

function mapCustomer(raw: unknown): Customer | null {
  const record = asRecord(raw);
  if (!record) return null;
  const id = stringField(record, "id");
  const shopId = stringField(record, "shop_id");
  const email = stringField(record, "email");
  const name = stringField(record, "name");
  if (!id || !shopId || !email || !name) return null;
  return { id, shop_id: shopId, email, name };
}

function mapChat(raw: Record<string, unknown>): ChatTab | null {
  const id = stringField(raw, "id");
  const title = stringField(raw, "title") ?? "Chat";
  if (!id) return null;
  return { id, title };
}

function Header({
  current,
  shopName,
  customer,
  onLogout,
  loggingOut,
}: {
  current: "counter" | "owner" | "order";
  shopName: string | null;
  customer: Customer | null;
  onLogout?: () => void;
  loggingOut?: boolean;
}) {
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
        {customer ? (
          <>
            <span className="muted">{customer.email}</span>
            <button type="button" className="linkish" disabled={loggingOut} onClick={onLogout}>
              Log out
            </button>
          </>
        ) : null}
      </nav>
    </header>
  );
}

function AuthPanel({
  mode,
  onMode,
  onSubmit,
  busy,
  error,
}: {
  mode: "login" | "signup";
  onMode: (mode: "login" | "signup") => void;
  onSubmit: (fields: { email: string; password: string; name: string }) => Promise<void>;
  busy: boolean;
  error: string | null;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await onSubmit({ email, password, name });
  }

  return (
    <form className="owner-lock auth-panel" onSubmit={(event) => void handleSubmit(event)}>
      <p className="notice">
        Sign in with email and password to open your private counter chats. Other customers&apos; threads stay hidden.
      </p>
      <div className="auth-mode" role="tablist" aria-label="Account">
        <button
          type="button"
          className={mode === "login" ? undefined : "secondary"}
          role="tab"
          aria-selected={mode === "login"}
          disabled={busy}
          onClick={() => onMode("login")}
        >
          Log in
        </button>
        <button
          type="button"
          className={mode === "signup" ? undefined : "secondary"}
          role="tab"
          aria-selected={mode === "signup"}
          disabled={busy}
          onClick={() => onMode("signup")}
        >
          Sign up
        </button>
      </div>
      {mode === "signup" ? (
        <label>
          Name (optional)
          <input
            type="text"
            name="name"
            autoComplete="name"
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
      ) : null}
      <label>
        Email
        <input
          type="email"
          name="email"
          autoComplete="email"
          required
          value={email}
          disabled={busy}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <label>
        Password
        <input
          type="password"
          name="password"
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          required
          minLength={8}
          value={password}
          disabled={busy}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={busy}>
        {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Log in"}
      </button>
    </form>
  );
}

export default function CounterPage() {
  const [shopId, setShopId] = useState<string | null>(null);
  const [shopName, setShopName] = useState<string | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [authConfigured, setAuthConfigured] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [authBusy, setAuthBusy] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [chats, setChats] = useState<ChatTab[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [order, setOrder] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [creatingChat, setCreatingChat] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const refreshThread = useCallback(
    async (shop: string, chatId: string, preferredOrderId?: string, signal?: AbortSignal) => {
      const params = new URLSearchParams({ shop_id: shop, audience: "customer", chat_id: chatId });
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
    },
    [],
  );

  const loadChats = useCallback(async (signal?: AbortSignal): Promise<ChatTab[]> => {
    const res = await fetch("/api/chats", { cache: "no-store", signal });
    const body = await readBody(res);
    if (!res.ok) throw new Error(errorFrom(body, res.status));
    const next = listFrom(body, ["chats"]).flatMap((row) => {
      const chat = mapChat(row);
      return chat ? [chat] : [];
    });
    if (!signal?.aborted) setChats(next);
    return next;
  }, []);

  const boot = useCallback(
    async (signal: AbortSignal) => {
      const [shopRes, sessionRes] = await Promise.all([
        fetch("/api/shop", { cache: "no-store", signal }),
        fetch("/api/auth/session", { cache: "no-store", signal }),
      ]);
      const shopBody = await readBody(shopRes);
      if (!shopRes.ok) throw new Error(errorFrom(shopBody, shopRes.status));
      const id = shopIdFrom(shopBody);
      if (!id) throw new Error("The shop response did not include a shop id.");
      if (signal.aborted) return;
      setShopId(id);
      setShopName(shopNameFrom(shopBody));

      const sessionBody = await readBody(sessionRes);
      if (!sessionRes.ok) throw new Error(errorFrom(sessionBody, sessionRes.status));
      const session = asRecord(sessionBody);
      setAuthConfigured(session?.configured !== false);
      const nextCustomer = mapCustomer(session?.customer);
      if (!nextCustomer || session?.authenticated !== true) {
        setCustomer(null);
        setChats([]);
        setActiveChatId(null);
        setMessages([]);
        setOrder(null);
        return;
      }
      setCustomer(nextCustomer);
      const nextChats = await loadChats(signal);
      const first = nextChats[0]?.id ?? null;
      if (signal.aborted) return;
      setActiveChatId(first);
      if (first) await refreshThread(id, first, undefined, signal);
    },
    [loadChats, refreshThread],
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

  useEffect(() => {
    if (!shopId || !activeChatId || !customer) return;
    const controller = new AbortController();
    setError(null);
    setMessages([]);
    setOrder(null);
    refreshThread(shopId, activeChatId, undefined, controller.signal).catch((err: unknown) => {
      if (isAbort(err) || controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not load this chat.");
    });
    return () => controller.abort();
  }, [shopId, activeChatId, customer, refreshThread]);

  async function submitAuth(fields: { email: string; password: string; name: string }) {
    setAuthBusy(true);
    setError(null);
    try {
      const path = authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          email: fields.email,
          password: fields.password,
          ...(authMode === "signup" && fields.name.trim() ? { name: fields.name.trim() } : {}),
        }),
      });
      const body = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(body, res.status));
      const nextCustomer = mapCustomer(asRecord(body)?.customer);
      if (!nextCustomer) throw new Error("Account response was incomplete.");
      setCustomer(nextCustomer);
      setShopId(nextCustomer.shop_id);
      const nextChats = await loadChats();
      setActiveChatId(nextChats[0]?.id ?? null);
      setMessages([]);
      setOrder(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function logout() {
    setLoggingOut(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST", cache: "no-store" });
      const body = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(body, res.status));
      setCustomer(null);
      setChats([]);
      setActiveChatId(null);
      setMessages([]);
      setOrder(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log out.");
    } finally {
      setLoggingOut(false);
    }
  }

  async function createChat() {
    if (creatingChat) return;
    setCreatingChat(true);
    setError(null);
    try {
      const res = await fetch("/api/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({}),
      });
      const body = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(body, res.status));
      const chat = mapChat(asRecord(asRecord(body)?.chat) ?? {});
      if (!chat) throw new Error("Chat was not created.");
      const nextChats = await loadChats();
      setActiveChatId(chat.id);
      if (!nextChats.some((row) => row.id === chat.id)) {
        setChats([chat, ...nextChats]);
      }
      setMessages([]);
      setOrder(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open a new chat.");
    } finally {
      setCreatingChat(false);
    }
  }

  async function send(part: ComposerPart): Promise<void> {
    if (busy.current) throw new Error("Please wait.");
    if (!shopId) throw new Error("Shop is not loaded yet.");
    if (!activeChatId) throw new Error("Open a chat tab first.");
    busy.current = true;
    setSending(true);
    setProgress(READING_STATUS);
    setError(null);
    let accepted = false;
    try {
      const body = new FormData();
      body.set("shop_id", shopId);
      body.set("chat_id", activeChatId);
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
        await refreshThread(shopId, activeChatId, returnedId);
        await loadChats();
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
    if (busy.current || !shopId || !activeChatId || !fields?.id || fields.status !== "awaiting_payment_choice") return;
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
        await refreshThread(shopId, activeChatId, fields.id);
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
      <Header
        current="counter"
        shopName={shopName}
        customer={customer}
        onLogout={() => void logout()}
        loggingOut={loggingOut}
      />
      <main>
        <h1>Counter</h1>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {loading ? (
          <p className="empty">Loading…</p>
        ) : !authConfigured ? (
          <p className="error" role="alert">
            Customer sign-in is not configured. Set SESSION_SECRET on the server.
          </p>
        ) : !customer ? (
          <AuthPanel
            mode={authMode}
            onMode={setAuthMode}
            onSubmit={submitAuth}
            busy={authBusy}
            error={null}
          />
        ) : shopId ? (
          <div className="stack">
            <div className="chat-tabs" role="tablist" aria-label="Your chats">
              {chats.map((chat) => (
                <button
                  key={chat.id}
                  type="button"
                  role="tab"
                  className={chat.id === activeChatId ? undefined : "secondary"}
                  aria-selected={chat.id === activeChatId}
                  disabled={sending}
                  onClick={() => setActiveChatId(chat.id)}
                >
                  {chat.title}
                </button>
              ))}
              <button type="button" className="secondary" disabled={sending || creatingChat} onClick={() => void createChat()}>
                {creatingChat ? "Opening…" : "New chat"}
              </button>
            </div>
            {activeChatId ? (
              <div className="split">
                <section aria-label="Thread">
                  <h2>Thread</h2>
                  <Thread messages={toThread(messages)} />
                  {progress ? (
                    <p className="notice" role="status">
                      {progress}
                    </p>
                  ) : null}
                  <PayChoice
                    status={current?.status ?? ""}
                    disabled={sending}
                    onChoose={(method) => void choosePayment(method)}
                  />
                  <Composer disabled={sending || !shopId || !activeChatId} onSend={send} />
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
                    <p className="empty">No order yet in this chat.</p>
                  )}
                </aside>
              </div>
            ) : (
              <p className="empty">Create a chat tab to start ordering.</p>
            )}
          </div>
        ) : null}
      </main>
    </div>
  );
}
