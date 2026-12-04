"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Composer, type ComposerPart } from "./components/Composer";
import { OrderCard } from "./components/OrderCard";
import { PayChoice } from "./components/PayChoice";
import { ChatThinking } from "./components/ChatThinking";
import { Thread, type ThreadMessage } from "./components/Thread";
import { CommandPalette, type CommandItem } from "./components/CommandPalette";
import { READING_STATUS, readInboundStream } from "../lib/inbound-stream";
import "./glass-theme.css";
import "./counter-chat.css";

const FOLLOW_UP = new Set(["needs_name", "needs_clarification", "awaiting_payment_choice"]);
const CHAT_NAV_MOBILE_MQ = "(max-width: 720px)";
const CHAT_NAV_STORAGE_KEY = "baatkhata-counter-chat-nav";

function isChatNavMobileViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia(CHAT_NAV_MOBILE_MQ).matches;
}

function readDesktopChatNavOpen(): boolean {
  try {
    const stored = window.localStorage.getItem(CHAT_NAV_STORAGE_KEY);
    if (stored === "closed") return false;
    if (stored === "open") return true;
  } catch {
    /* ignore */
  }
  return true;
}

function writeDesktopChatNavOpen(open: boolean) {
  try {
    window.localStorage.setItem(CHAT_NAV_STORAGE_KEY, open ? "open" : "closed");
  } catch {
    /* ignore */
  }
}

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
  phone: string | null;
};

type ChatTab = {
  id: string;
  title: string;
};

type SkuOption = {
  sku: string;
  name: string;
  priceDisplay?: string;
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
  const phone = stringField(record, "phone");
  return { id, shop_id: shopId, email, name, phone };
}

function mapChat(raw: Record<string, unknown>): ChatTab | null {
  const id = stringField(raw, "id");
  const title = stringField(raw, "title") ?? "Chat";
  if (!id) return null;
  return { id, title };
}

function mapSkuOptions(body: unknown): SkuOption[] {
  return listFrom(body, ["products"]).flatMap((row) => {
    const sku = stringField(row, "sku");
    const name = stringField(row, "name");
    if (!sku || !name) return [];
    const onHand = Number(row.on_hand ?? 0);
    if (!Number.isFinite(onHand) || onHand <= 0) return [];
    return [
      {
        sku,
        name,
        priceDisplay: stringField(row, "price_display") ?? undefined,
      },
    ];
  });
}

function Header({
  shopName,
  customer,
  dark,
  onToggleDark,
  onOpenCommand,
  onLogout,
  loggingOut,
}: {
  shopName: string | null;
  customer: Customer | null;
  dark: boolean;
  onToggleDark: () => void;
  onOpenCommand?: () => void;
  onLogout?: () => void;
  loggingOut?: boolean;
}) {
  return (
    <header className="bk-mast">
      <div className="bk-brand-block">
        <p className="bk-brand">
          <span className="bk-brand-mark" aria-hidden="true" />
          BaatKhata
          {shopName ? <span className="muted"> · {shopName}</span> : null}
        </p>
        <div className="bk-meta" aria-label="Sections">
          <a href="/" aria-current="page">
            Counter
          </a>
          <span aria-hidden="true">·</span>
          <a href="/owner">Owner</a>
          {customer ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{customer.email}</span>
              <span aria-hidden="true">·</span>
              <button type="button" className="linkish" disabled={loggingOut} onClick={onLogout}>
                {loggingOut ? "Signing out…" : "Log out"}
              </button>
            </>
          ) : null}
        </div>
      </div>
      <div className="bk-tools">
        {customer && onOpenCommand ? (
          <button type="button" className="bk-cmdk-trigger" onClick={onOpenCommand} aria-label="Open command palette">
            Search
            <kbd className="bk-cmdk-kbd">⌘K</kbd>
          </button>
        ) : null}
        <button
          type="button"
          className="bk-icon-btn"
          aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          onClick={onToggleDark}
        >
          {dark ? "☀" : "☾"}
        </button>
      </div>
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
  mode: "login" | "signup" | "reset";
  onMode: (mode: "login" | "signup" | "reset") => void;
  onSubmit: (fields: { email: string; password: string; name: string; phone: string }) => Promise<void>;
  busy: boolean;
  error: string | null;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await onSubmit({ email, password, name, phone });
  }

  const title = mode === "signup" ? "Create account" : mode === "reset" ? "Reset password" : "Welcome back";
  const hint =
    mode === "reset"
      ? "Prove the email and contact number from signup, then choose a new password."
      : mode === "signup"
        ? "Name and contact stay on your account so the counter can skip asking every time."
        : "Sign in to pick up your chats and orders.";
  const submitLabel = mode === "signup" ? "Create account" : mode === "reset" ? "Save new password" : "Log in";

  return (
    <form className="bk-card bk-auth" onSubmit={(event) => void handleSubmit(event)}>
      <h2>{title}</h2>
      <p className="hint">{hint}</p>
      <div className="bk-mode" role="tablist" aria-label="Account">
        <button type="button" role="tab" aria-selected={mode === "login"} disabled={busy} onClick={() => onMode("login")}>
          Log in
        </button>
        <button type="button" role="tab" aria-selected={mode === "signup"} disabled={busy} onClick={() => onMode("signup")}>
          Sign up
        </button>
        <button type="button" role="tab" aria-selected={mode === "reset"} disabled={busy} onClick={() => onMode("reset")}>
          Reset
        </button>
      </div>
      <div className="bk-fields">
        {mode === "signup" ? (
          <label>
            Name
            <input
              type="text"
              name="name"
              autoComplete="name"
              required
              value={name}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        ) : null}
        {mode === "signup" || mode === "reset" ? (
          <label>
            Contact number
            <input
              type="tel"
              name="phone"
              autoComplete="tel"
              inputMode="tel"
              required
              value={phone}
              disabled={busy}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="10-digit mobile"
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
          {mode === "reset" ? "New password" : "Password"}
          <input
            type="password"
            name="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
            minLength={8}
            value={password}
            disabled={busy}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="bk-btn bk-btn-primary" disabled={busy}>
        {busy ? "Please wait…" : submitLabel}
      </button>
      {mode === "login" ? (
        <p className="hint bk-auth-footer">
          <button type="button" className="linkish" disabled={busy} onClick={() => onMode("reset")}>
            Forgot password?
          </button>
        </p>
      ) : null}
    </form>
  );
}

export default function CounterPage() {
  const [shopId, setShopId] = useState<string | null>(null);
  const [shopName, setShopName] = useState<string | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [authConfigured, setAuthConfigured] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "signup" | "reset">("login");
  const [authBusy, setAuthBusy] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [chats, setChats] = useState<ChatTab[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [order, setOrder] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [paying, setPaying] = useState(false);
  const [creatingChat, setCreatingChat] = useState(false);
  const [progressLines, setProgressLines] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dark, setDark] = useState(false);
  // Default closed to avoid desktop "open" bleeding into the mobile drawer before hydrate.
  const [chatNavOpen, setChatNavOpen] = useState(false);
  const [skuOptions, setSkuOptions] = useState<SkuOption[]>([]);
  const [draft, setDraft] = useState<{ text: string; key: number } | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const busy = useRef(false);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  function pushDraft(text: string) {
    setDraft((prev) => ({ text, key: (prev?.key ?? 0) + 1 }));
  }

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem("baatkhata-theme");
      if (stored === "dark") setDark(true);
      else if (stored === "light") setDark(false);
      else if (window.matchMedia("(prefers-color-scheme: dark)").matches) setDark(true);
    } catch {
      /* ignore */
    }
    // Mobile drawer is ephemeral; only desktop open/closed is restored from storage.
    setChatNavOpen(isChatNavMobileViewport() ? false : readDesktopChatNavOpen());
  }, []);

  useEffect(() => {
    const mq = window.matchMedia(CHAT_NAV_MOBILE_MQ);
    function onViewportChange() {
      if (mq.matches) {
        // Crossing into mobile: close drawer without rewriting the desktop preference.
        setChatNavOpen(false);
        return;
      }
      setChatNavOpen(readDesktopChatNavOpen());
    }
    mq.addEventListener("change", onViewportChange);
    return () => mq.removeEventListener("change", onViewportChange);
  }, []);

  function toggleChatNav(next?: boolean) {
    setChatNavOpen((prev) => {
      const value = typeof next === "boolean" ? next : !prev;
      // Persist desktop preference only — mobile open must not poison desktop/mobile sync.
      if (!isChatNavMobileViewport()) writeDesktopChatNavOpen(value);
      return value;
    });
  }

  useEffect(() => {
    if (!chatNavOpen || !customer) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") toggleChatNav(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chatNavOpen, customer]);

  function toggleDark() {
    setDark((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("baatkhata-theme", next ? "dark" : "light");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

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
      setSkuOptions(mapSkuOptions(shopBody));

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

  useEffect(() => {
    if (!sending || progressLines.length === 0) return;
    const pane = chatScrollRef.current;
    if (!pane) return;
    pane.scrollTo({ top: pane.scrollHeight, behavior: "smooth" });
  }, [sending, progressLines]);

  async function submitAuth(fields: { email: string; password: string; name: string; phone: string }) {
    setAuthBusy(true);
    setError(null);
    try {
      const path =
        authMode === "signup"
          ? "/api/auth/signup"
          : authMode === "reset"
            ? "/api/auth/reset-password"
            : "/api/auth/login";
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          email: fields.email,
          password: fields.password,
          ...(authMode === "signup"
            ? { name: fields.name.trim(), phone: fields.phone.trim() }
            : authMode === "reset"
              ? { phone: fields.phone.trim() }
              : {}),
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
      setProgressLines([]);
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
      setProgressLines([]);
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
    setProgressLines([READING_STATUS]);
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
        ? await readInboundStream(res, (text) => {
            setProgressLines((prev) => (prev.at(-1) === text ? prev : [...prev, text]));
          })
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
      const raw = err instanceof Error ? err.message : "Send failed.";
      const message =
        /\(502\)|\(503\)|Bad Gateway|Service Unavailable/i.test(raw)
          ? "Shop is waking up — wait a moment and send again."
          : raw;
      setError(message);
      if (!accepted) throw err instanceof Error ? err : new Error(message);
    } finally {
      busy.current = false;
      setSending(false);
      setProgressLines([]);
    }
  }

  async function choosePayment(method: "counter" | "upi") {
    const fields = orderFields(order);
    if (busy.current || paying || !shopId || !activeChatId || !fields?.id || fields.status !== "awaiting_payment_choice") {
      return;
    }
    busy.current = true;
    setPaying(true);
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
      setPaying(false);
    }
  }

  const current = orderFields(order);

  const commandItems: CommandItem[] = [];
  if (customer) {
    commandItems.push(
      {
        id: "action-new-chat",
        label: "New chat",
        hint: "Start fresh",
        group: "Actions",
        keywords: ["create", "open", "thread"],
        disabled: sending || paying || creatingChat,
        action: () => void createChat(),
      },
      {
        id: "action-chats-nav",
        label: "Open chats menu",
        hint: "Side list",
        group: "Actions",
        keywords: ["nav", "sidebar", "threads"],
        action: () => toggleChatNav(true),
      },
      {
        id: "intent-order-status",
        label: "Ask about my order",
        hint: "Draft",
        group: "Orders",
        keywords: ["status", "bill", "payment", "track"],
        disabled: !activeChatId || sending || paying,
        action: () => pushDraft("What's the status of my order?"),
      },
      {
        id: "intent-order-list",
        label: "Show my bill",
        hint: "Draft",
        group: "Orders",
        keywords: ["order", "total", "lines"],
        disabled: !activeChatId || sending || paying,
        action: () => pushDraft("Show my current bill"),
      },
      {
        id: "intent-catalogue",
        label: "Browse catalogue",
        hint: "Draft",
        group: "Catalogue",
        keywords: ["sku", "products", "stock", "search"],
        disabled: !activeChatId || sending || paying,
        action: () => pushDraft("What do you have in stock?"),
      },
    );

    if (current?.status === "awaiting_payment_choice") {
      commandItems.push(
        {
          id: "intent-pay-counter",
          label: "Pay at counter",
          hint: "Draft",
          group: "Orders",
          keywords: ["payment", "cash"],
          disabled: sending || paying,
          action: () => pushDraft("I'll pay at the counter"),
        },
        {
          id: "intent-pay-upi",
          label: "Pay with UPI",
          hint: "Draft",
          group: "Orders",
          keywords: ["payment", "upi"],
          disabled: sending || paying,
          action: () => pushDraft("I'll pay with UPI"),
        },
      );
    }

    for (const chat of chats) {
      commandItems.push({
        id: `chat-${chat.id}`,
        label: chat.title,
        hint: chat.id === activeChatId ? "Current" : "Jump",
        group: "Chats",
        keywords: ["thread", "conversation"],
        disabled: sending || paying || chat.id === activeChatId,
        action: () => {
          setActiveChatId(chat.id);
          setProgressLines([]);
          if (isChatNavMobileViewport()) toggleChatNav(false);
        },
      });
    }

    for (const option of skuOptions) {
      commandItems.push({
        id: `sku-${option.sku}`,
        label: option.name,
        hint: option.priceDisplay ?? option.sku,
        group: "Catalogue",
        keywords: [option.sku, "add", "order"],
        disabled: !activeChatId || sending || paying,
        action: () => pushDraft(`1 ${option.name}`),
      });
    }
  }

  return (
    <div className={`bk-app${dark ? " dark" : ""}`}>
      <div className="bk-shell">
        <Header
          shopName={shopName}
          customer={customer}
          dark={dark}
          onToggleDark={toggleDark}
          onOpenCommand={customer ? () => setCommandOpen(true) : undefined}
          onLogout={() => void logout()}
          loggingOut={loggingOut}
        />
        <CommandPalette
          open={commandOpen}
          onOpenChange={setCommandOpen}
          items={commandItems}
          enabled={Boolean(customer)}
          placeholder="Search chats, catalogue, orders…"
          title="Counter command"
        />
        <main className="stack">
          <div className="bk-hero">
            <div>
              <h1>{customer ? "Counter" : "Sign in"}</h1>
              <p>
                {customer
                  ? "Text, voice, or a photo list. Quiet status lines show in the thread while the counter works."
                  : "Log in or create an account. Reset with email + contact number — no OTP."}
              </p>
            </div>
            {customer ? (
              <div className="bk-hero-actions">
                <button
                  type="button"
                  className="bk-btn bk-btn-primary"
                  disabled={sending || paying || creatingChat}
                  onClick={() => void createChat()}
                >
                  {creatingChat ? "Opening…" : "New chat"}
                </button>
              </div>
            ) : null}
          </div>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          {loading ? (
            <p className="empty bk-loading">Loading counter…</p>
          ) : !authConfigured ? (
            <p className="error" role="alert">
              Customer sign-in is not configured. Set SESSION_SECRET on the server.
            </p>
          ) : !customer ? (
            <AuthPanel mode={authMode} onMode={setAuthMode} onSubmit={submitAuth} busy={authBusy} error={null} />
          ) : shopId ? (
            <div
              className={`bk-counter-workspace${chatNavOpen ? " is-nav-open" : " is-nav-closed"}`}
              data-chat-nav={chatNavOpen ? "open" : "closed"}
            >
              {chatNavOpen ? (
                <button
                  type="button"
                  className="bk-chat-nav-scrim"
                  aria-label="Close chats menu"
                  onClick={() => toggleChatNav(false)}
                />
              ) : null}
              <aside
                id="bk-counter-chat-nav"
                className="bk-chat-nav"
                aria-label="Chats"
                aria-hidden={!chatNavOpen}
              >
                <div className="bk-chat-nav-head">
                  <div className="bk-chat-nav-title">
                    <p className="bk-chat-nav-kicker">Chats</p>
                    <p className="hint">{chats.length ? `${chats.length} open` : "None yet"}</p>
                  </div>
                  <button
                    type="button"
                    className="bk-chat-nav-toggle"
                    aria-expanded={chatNavOpen}
                    aria-controls="bk-counter-chat-nav"
                    onClick={() => toggleChatNav(false)}
                  >
                    Close
                  </button>
                </div>
                <button
                  type="button"
                  className="bk-btn bk-btn-primary bk-chat-nav-new"
                  disabled={sending || paying || creatingChat}
                  onClick={() => void createChat()}
                >
                  {creatingChat ? "Opening…" : "New chat"}
                </button>
                <div className="bk-chat-nav-list" role="tablist" aria-label="Your chats" aria-orientation="vertical">
                  {chats.length ? (
                    chats.map((chat) => (
                      <button
                        key={chat.id}
                        type="button"
                        role="tab"
                        aria-selected={chat.id === activeChatId}
                        disabled={sending || paying}
                        onClick={() => {
                          setActiveChatId(chat.id);
                          setProgressLines([]);
                          if (isChatNavMobileViewport()) {
                            toggleChatNav(false);
                          }
                        }}
                      >
                        <span className="bk-chat-nav-item-title">{chat.title}</span>
                      </button>
                    ))
                  ) : (
                    <p className="bk-chat-nav-empty">No chats yet.</p>
                  )}
                </div>
              </aside>
              <div className="bk-chat-stage">
                <div className="bk-chat-stage-bar">
                  <button
                    type="button"
                    className="bk-chat-nav-toggle bk-chat-nav-open"
                    aria-expanded={chatNavOpen}
                    aria-controls="bk-counter-chat-nav"
                    onClick={() => toggleChatNav(true)}
                  >
                    Chats{chats.length ? ` (${chats.length})` : ""}
                  </button>
                  {activeChatId ? (
                    <p className="bk-chat-stage-label">
                      {chats.find((chat) => chat.id === activeChatId)?.title ?? "Chat"}
                    </p>
                  ) : (
                    <p className="bk-chat-stage-label">Pick or start a chat</p>
                  )}
                </div>
                {activeChatId ? (
                  <div className="bk-chat-layout">
                    <section className="bk-chat-main" aria-label="Chat">
                      <div className="bk-chat-scroll" ref={chatScrollRef}>
                        <Thread
                          messages={toThread(messages)}
                          emptyLabel="What would you like to order today?"
                          skuOptions={sending ? [] : skuOptions}
                          hideEmpty={sending && progressLines.length > 0}
                          onPickSku={(option) => {
                            setDraft((prev) => ({
                              text: `1 ${option.name}`,
                              key: (prev?.key ?? 0) + 1,
                            }));
                          }}
                        />
                        <ChatThinking statuses={progressLines} running={sending} />
                        <PayChoice
                          status={current?.status ?? ""}
                          disabled={sending || paying}
                          totalPaise={current?.totalPaise}
                          onChoose={(method) => void choosePayment(method)}
                        />
                      </div>
                      <Composer
                        disabled={sending || paying || !shopId || !activeChatId}
                        onSend={send}
                        draftText={draft?.text}
                        draftKey={draft?.key}
                        placeholder="What would you like to order today?"
                      />
                    </section>
                    <aside className="bk-chat-side" aria-label="Order">
                      <div className="bk-plan-order">
                        <div className="bk-side-head">
                          <h2>Order</h2>
                          <p className="hint">Bill builds here as you chat.</p>
                        </div>
                        {current ? (
                          <OrderCard
                            id={current.id}
                            status={current.status}
                            payMethod={current.payMethod}
                            lines={current.lines}
                            totalPaise={current.totalPaise}
                            upiLink={current.upiLink}
                            disabled={sending || paying}
                            onCartAction={(text) => {
                              void send({ kind: "text", text });
                            }}
                          />
                        ) : (
                          <div className="bk-order-empty">
                            <p className="empty">{sending ? "Building order…" : "No order yet."}</p>
                          </div>
                        )}
                      </div>
                    </aside>
                  </div>
                ) : (
                  <div className="bk-chat-empty bk-chat-empty-shell">
                    <p className="bk-empty-title">Open a chat to start</p>
                    <p className="empty">Pick Chats, then send your list.</p>
                    <button
                      type="button"
                      className="bk-btn bk-btn-primary"
                      disabled={sending || paying || creatingChat}
                      onClick={() => void createChat()}
                    >
                      {creatingChat ? "Opening…" : "New chat"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}
