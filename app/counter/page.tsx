"use client";

import { FulfillmentChoice } from "../components/FulfillmentChoice";
import { FULFILLMENT_LABEL, fulfillmentEditable, type Fulfillment } from "../../lib/customer-orders";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Composer, type ComposerPart } from "../components/Composer";
import { OrderCard } from "../components/OrderCard";
import { PayChoice } from "../components/PayChoice";
import { ChatThinking } from "../components/ChatThinking";
import { ReceiptText, Sparkles } from "lucide-react";
import { SuggestionChips, Thread, type ThreadMessage } from "../components/Thread";
import { READING_STATUS, readInboundStream } from "../../lib/inbound-stream";
import {
  CHAT_LANGUAGE_PREFERENCE_OPTIONS,
  DEFAULT_CHAT_LANGUAGE,
  parseChatLanguagePreference,
  readBkChatLanguage,
  writeBkChatLanguage,
  type ChatLanguagePreference,
} from "../../lib/chat-language-preference";
import { applyBkFontScale, readBkFontScale } from "../../lib/font-scale";
import { orderQuickStaples } from "../../lib/quick-staples";
import { resolveInitialDark } from "../../lib/theme";
import { formatRupees } from "../components/OrderCard";
import "../glass-theme.css";
import "../counter-chat.css";
import { SparkleIcon } from "../components/icons";

const FOLLOW_UP = new Set([
  "needs_name",
  "needs_clarification",
  "confirming_done",
  "awaiting_payment_choice",
]);
const CHAT_NAV_MOBILE_MQ = "(max-width: 720px)";
const ORDER_RAIL_MOBILE_MQ = "(max-width: 900px)";
const CHAT_NAV_STORAGE_KEY = "baatkhata-counter-chat-nav";

function isChatNavMobileViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia(CHAT_NAV_MOBILE_MQ).matches;
}

function isOrderRailMobileViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia(ORDER_RAIL_MOBILE_MQ).matches;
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
  fulfillment: Fulfillment;
  deliveryNote: string | null;
};

type Customer = {
  id: string;
  shop_id: string;
  email: string;
  name: string;
  phone: string | null;
  language: ChatLanguagePreference;
};

type ChatTab = {
  id: string;
  title: string;
  updatedAt?: string;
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
    fulfillment: record.fulfillment === "delivery" ? "delivery" : "pickup",
    deliveryNote: typeof record.delivery_note === "string" && record.delivery_note ? record.delivery_note : null,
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
  return {
    id,
    shop_id: shopId,
    email,
    name,
    phone,
    language: parseChatLanguagePreference(record.language),
  };
}

function mapChat(raw: Record<string, unknown>): ChatTab | null {
  const id = stringField(raw, "id");
  const title = stringField(raw, "title") ?? "Chat";
  if (!id) return null;
  const updatedAt = stringField(raw, "updated_at") ?? undefined;
  return { id, title, updatedAt };
}

function formatChatTime(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  if (diffMs < 90_000) return "Now";
  const sameDay = new Date().toDateString() === date.toDateString();
  if (sameDay) {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function mapSkuOptions(body: unknown): SkuOption[] {
  const rows = listFrom(body, ["products"]).flatMap((row) => {
    const sku = stringField(row, "sku");
    const name = stringField(row, "name");
    if (!sku || !name) return [];
    const onHand = Number(row.on_hand ?? 0);
    if (!Number.isFinite(onHand) || onHand <= 0) return [];
    const aliases = Array.isArray(row.aliases) ? row.aliases.filter((alias): alias is string => typeof alias === "string") : [];
    const option: SkuOption = { sku, name, priceDisplay: stringField(row, "price_display") ?? undefined };
    return [{ option, sku, aliases, substituteGroup: stringField(row, "substitute_group"), onHand }];
  });
  // Quick staples show the first eight: lead with one everyday staple per group, not the first SKUs A to Z.
  return orderQuickStaples(rows).map((row) => row.option);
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
  onSubmit: (fields: {
    email: string;
    password: string;
    name: string;
    phone: string;
    language: ChatLanguagePreference;
    step: "request" | "confirm";
    code: string;
  }) => Promise<boolean>;
  busy: boolean;
  error: string | null;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [language, setLanguage] = useState<ChatLanguagePreference>(DEFAULT_CHAT_LANGUAGE);
  // Reset is two steps: email a one-time code, then spend it with the new password.
  const [resetStep, setResetStep] = useState<"request" | "confirm">("request");
  const [code, setCode] = useState("");

  useEffect(() => {
    if (mode !== "reset") {
      setResetStep("request");
      setCode("");
    }
  }, [mode]);

  useEffect(() => {
    const stored = readBkChatLanguage();
    if (stored) setLanguage(stored);
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const sent = await onSubmit({ email, password, name, phone, language, step: resetStep, code });
    if (mode === "reset" && resetStep === "request" && sent) setResetStep("confirm");
  }

  const title = mode === "signup" ? "Create account" : mode === "reset" ? "Reset password" : "Welcome back";
  const hint =
    mode === "reset"
      ? resetStep === "request"
        ? "Enter your account email. We email a one-time code that works once and expires in 15 minutes."
        : "Enter the code from the email and choose a new password."
      : mode === "signup"
        ? "Pick a default chat language — Counter replies in it unless a list is clearly another language."
        : "Sign in to pick up your chats and orders.";
  const submitLabel =
    mode === "signup"
      ? "Create account"
      : mode === "reset"
        ? resetStep === "request"
          ? "Email me a code"
          : "Save new password"
        : "Log in";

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
        {mode === "signup" ? (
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
        {mode === "reset" && resetStep === "confirm" ? (
          <label>
            Reset code
            <input
              type="text"
              name="code"
              autoComplete="one-time-code"
              required
              value={code}
              disabled={busy}
              onChange={(event) => setCode(event.target.value)}
              placeholder="XXXX-XXXX-XXXX"
            />
          </label>
        ) : null}
        {mode !== "reset" || resetStep === "confirm" ? (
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
        ) : null}
        {mode === "signup" ? (
          <label>
            Default chat language
            <select
              name="language"
              value={language}
              disabled={busy}
              required
              onChange={(event) => setLanguage(parseChatLanguagePreference(event.target.value))}
            >
              {CHAT_LANGUAGE_PREFERENCE_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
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
  const [chats, setChats] = useState<ChatTab[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [order, setOrder] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [paying, setPaying] = useState(false);
  const [creatingChat, setCreatingChat] = useState(false);
  const [deletingChatId, setDeletingChatId] = useState<string | null>(null);
  const [progressLines, setProgressLines] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dark, setDark] = useState(false);
  // Default closed to avoid desktop "open" bleeding into the mobile drawer before hydrate.
  const [chatNavOpen, setChatNavOpen] = useState(false);
  /** Mobile: Order rail starts minimized so chat can fill the viewport. */
  const [orderRailOpen, setOrderRailOpen] = useState(false);
  const [skuOptions, setSkuOptions] = useState<SkuOption[]>([]);
  const [draft, setDraft] = useState<{ text: string; key: number } | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  /** The message that failed or could not be read, so the owner can tap Retry. */
  const [failedPart, setFailedPart] = useState<ComposerPart | null>(null);
  const inflight = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDark(resolveInitialDark());
    applyBkFontScale(readBkFontScale());
    // Mobile drawer is ephemeral; only desktop open/closed is restored from storage.
    setChatNavOpen(isChatNavMobileViewport() ? false : readDesktopChatNavOpen());
    setOrderRailOpen(!isOrderRailMobileViewport());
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

  useEffect(() => {
    const mq = window.matchMedia(ORDER_RAIL_MOBILE_MQ);
    function onOrderRailViewport() {
      // Desktop always shows the Order rail; mobile keeps chat fullscreen until expanded.
      setOrderRailOpen(!mq.matches);
    }
    mq.addEventListener("change", onOrderRailViewport);
    return () => mq.removeEventListener("change", onOrderRailViewport);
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
      if (signal.aborted) return;

      const sessionBody = await readBody(sessionRes);
      if (!sessionRes.ok) throw new Error(errorFrom(sessionBody, sessionRes.status));
      const session = asRecord(sessionBody);
      setAuthConfigured(session?.configured !== false);
      const nextCustomer = mapCustomer(session?.customer);
      const authenticated = Boolean(nextCustomer && session?.authenticated === true);

      const shopBody = await readBody(shopRes);
      const id = shopRes.ok ? shopIdFrom(shopBody) : null;
      if (shopRes.ok && id) {
        setShopId(id);
        setShopName(shopNameFrom(shopBody));
        setSkuOptions(mapSkuOptions(shopBody));
      } else if (authenticated) {
        throw new Error(errorFrom(shopBody, shopRes.status));
      } else {
        // Auth screen can render without shop data; avoid orphan error banners on login.
        setShopId(null);
        setShopName(null);
        setSkuOptions([]);
      }

      if (!authenticated) {
        setCustomer(null);
        setChats([]);
        setActiveChatId(null);
        setMessages([]);
        setOrder(null);
        return;
      }
      setCustomer(nextCustomer);
      if (!id) throw new Error("The shop response did not include a shop id.");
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
    if (!sending) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = setInterval(() => setElapsedSec(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [sending]);

  useEffect(() => {
    if (!sending || progressLines.length === 0) return;
    const pane = chatScrollRef.current;
    if (!pane) return;
    pane.scrollTo({ top: pane.scrollHeight, behavior: "smooth" });
  }, [sending, progressLines]);

  useEffect(() => {
    const status = orderFields(order)?.status;
    if (status !== "awaiting_payment_choice" && status !== "confirming_done") return;
    const pane = chatScrollRef.current;
    if (!pane) return;
    pane.scrollTo({ top: pane.scrollHeight, behavior: "smooth" });
  }, [order, messages.length]);

  async function submitAuth(fields: {
    email: string;
    password: string;
    name: string;
    phone: string;
    language: ChatLanguagePreference;
    step: "request" | "confirm";
    code: string;
  }): Promise<boolean> {
    setAuthBusy(true);
    setError(null);
    setNotice(null);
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
          ...(authMode === "reset" && fields.step === "request" ? {} : { password: fields.password }),
          ...(authMode === "signup"
            ? { name: fields.name.trim(), phone: fields.phone.trim(), language: fields.language }
            : authMode === "reset" && fields.step === "confirm"
              ? { token: fields.code.trim() }
              : {}),
        }),
      });
      const body = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(body, res.status));
      if (authMode === "reset" && fields.step === "request") {
        setNotice("If that email has an account, a code is on its way. Check your inbox.");
        return true;
      }
      const nextCustomer = mapCustomer(asRecord(body)?.customer);
      if (!nextCustomer) throw new Error("Account response was incomplete.");
      setCustomer(nextCustomer);
      setShopId(nextCustomer.shop_id);
      writeBkChatLanguage(nextCustomer.language);
      const nextChats = await loadChats();
      setActiveChatId(nextChats[0]?.id ?? null);
      setMessages([]);
      setOrder(null);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
      return false;
    } finally {
      setAuthBusy(false);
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

  async function deleteChat(chatId: string, title: string) {
    if (deletingChatId || creatingChat || sending || paying) return;
    const label = title.trim() || "this chat";
    if (!window.confirm(`Delete “${label}”? This clears the chat messages.`)) return;
    setDeletingChatId(chatId);
    setError(null);
    try {
      const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}`, {
        method: "DELETE",
        cache: "no-store",
      });
      const body = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(body, res.status));
      const next = listFrom(body, ["chats"]).flatMap((row) => {
        const chat = mapChat(row);
        return chat ? [chat] : [];
      });
      const chatsNext = next.length ? next : await loadChats();
      setChats(chatsNext);
      const stillActive = chatsNext.some((row) => row.id === activeChatId && row.id !== chatId);
      const nextActive = stillActive ? activeChatId : (chatsNext[0]?.id ?? null);
      setActiveChatId(nextActive);
      if (chatId === activeChatId || !stillActive) {
        setMessages([]);
        setOrder(null);
        setProgressLines([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this chat.");
    } finally {
      setDeletingChatId(null);
    }
  }

  /** Voice and photo are read to text first. The shopper corrects it, then sends it as text. */
  async function previewThenDraft(part: Extract<ComposerPart, { kind: "audio" | "image" }>): Promise<void> {
    busy.current = true;
    setSending(true);
    setProgressLines([READING_STATUS]);
    setError(null);
    setNotice(null);
    try {
      const body = new FormData();
      body.set("shop_id", shopId as string);
      body.set("chat_id", activeChatId as string);
      body.set("preview", "1");
      if (part.kind === "audio") body.set("audio", part.file);
      else body.set("image", part.file);
      const res = await fetch("/api/inbound", { method: "POST", body, cache: "no-store" });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      const record = asRecord(data);
      const text = record && typeof record.text === "string" ? record.text : "";
      if (!text.trim()) throw new Error("Nothing could be read. Try again or type the list.");
      setDraft({ text, key: Date.now() });
      setNotice(
        `${part.kind === "audio" ? "Here is what we heard" : "Here is what we read"}. Fix anything wrong, then press send to build your bill.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not read that.";
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      busy.current = false;
      setSending(false);
      setProgressLines([]);
    }
  }

  async function send(part: ComposerPart): Promise<void> {
    if (busy.current) throw new Error("Please wait.");
    if (!shopId) throw new Error("Shop is not loaded yet.");
    if (!activeChatId) throw new Error("Open a chat tab first.");
    if (part.kind !== "text") return previewThenDraft(part);
    busy.current = true;
    setSending(true);
    setProgressLines([READING_STATUS]);
    setError(null);
    setFailedPart(null);
    const controller = new AbortController();
    inflight.current = controller;
    let accepted = false;
    try {
      const body = new FormData();
      body.set("shop_id", shopId);
      body.set("chat_id", activeChatId);
      if (part.kind === "text") body.set("text", part.text);
      body.set("text", part.text);
      const orderId = followUpOrderId(order);
      if (orderId) body.set("order_id", orderId);
      body.set("stream", "1");

      const res = await fetch("/api/inbound", {
        method: "POST",
        body,
        cache: "no-store",
        headers: { Accept: "text/event-stream" },
        signal: controller.signal,
      });
      const data = res.headers.get("content-type")?.includes("text/event-stream")
        ? await readInboundStream(res, (text) => {
            setProgressLines((prev) => (prev.at(-1) === text ? prev : [...prev, text]));
          })
        : await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      accepted = true;

      const record = asRecord(data);
      if (record?.retry === true) setFailedPart(part);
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
      if (isAbort(err) || controller.signal.aborted) {
        // The owner cancelled. Nothing was saved from this attempt that they need to see.
        setError("Cancelled. You can send it again.");
        setFailedPart(part);
        try {
          await refreshThread(shopId, activeChatId);
        } catch {
          // The next load will catch up.
        }
        throw new Error("Cancelled.");
      }
      const raw = err instanceof Error ? err.message : "Send failed.";
      const message =
        /\(502\)|\(503\)|Bad Gateway|Service Unavailable/i.test(raw)
          ? "Shop is waking up — wait a moment and send again."
          : raw;
      setError(message);
      setFailedPart(part);
      if (!accepted) throw err instanceof Error ? err : new Error(message);
    } finally {
      inflight.current = null;
      busy.current = false;
      setSending(false);
      setProgressLines([]);
    }
  }

  function cancelSend() {
    inflight.current?.abort();
  }

  /** Quick staples send straight away. They never wait on the composer or the AI path. */
  function sendStaple(option: SkuOption) {
    if (busy.current || sending || paying) return;
    void send({ kind: "text", text: `1 ${option.name}` }).catch(() => undefined);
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

  async function saveFulfillment(fulfillment: Fulfillment, note: string) {
    const fields = orderFields(order);
    if (busy.current || paying || !shopId || !activeChatId || !fields?.id) return;
    busy.current = true;
    setPaying(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(fields.id)}/fulfillment`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ fulfillment, delivery_note: note }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      await refreshThread(shopId, activeChatId, fields.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save pickup or delivery.");
    } finally {
      busy.current = false;
      setPaying(false);
    }
  }

  /** Repeat the last placed order through the normal order parser, so today's prices and stock apply. */
  async function reorderLast() {
    if (busy.current || sending || paying) return;
    setError(null);
    try {
      const res = await fetch("/api/orders/last", { cache: "no-store" });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      const text = typeof asRecord(data)?.text === "string" ? (asRecord(data)!.text as string) : "";
      if (!text) throw new Error("No earlier order to repeat.");
      await send({ kind: "text", text });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not repeat the last order.");
    }
  }

  const current = orderFields(order);
  const activeChatTitle = chats.find((chat) => chat.id === activeChatId)?.title ?? "Chat";
  const canPayActions = current?.status === "awaiting_payment_choice" && !sending && !paying;
  const payState =
    current?.status === "held_for_counter"
      ? "held"
      : current?.status === "upi_draft"
        ? "upi"
        : current?.status === "awaiting_payment_choice"
          ? "ready"
          : "idle";
  const subtotalLabel = current ? formatRupees(current.totalPaise) : "₹0.00";
  const chatActive = messages.length > 0 || sending;

  return (
    <div className={`bk-app${dark ? " dark" : ""}${customer ? " is-counter-desk" : ""}`}>
      <div className="bk-shell">
        {!customer ? (
          <header className="bk-counter-auth-bar">
            <a className="bk-counter-auth-brand" href="/">
              <span className="bk-brand-mark" aria-hidden="true" />
              BaatKhata
            </a>
            <nav className="bk-counter-auth-links" aria-label="Counter links">
              <a href="/">Home</a>
              <a href="/settings">Settings</a>
            </nav>
          </header>
        ) : null}
        <main className="stack">
          {!customer ? (
            <div className="bk-hero">
              <div>
                <h1>Sign in</h1>
                <p>Log in or create an account. Forgot your password? Reset with a one-time code emailed to you.</p>
              </div>
            </div>
          ) : null}
          {notice && !customer ? <p className="hint" role="status">{notice}</p> : null}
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
                    <p className="bk-chat-nav-kicker">
                      Chats{chats.length ? ` (${chats.length})` : ""}
                    </p>
                  </div>
                  <div className="bk-chat-nav-actions">
                    <a
                      href="/settings"
                      className="bk-chat-nav-settings"
                      aria-label="Settings"
                      title="Settings"
                    >
                      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
                        <path
                          d="M6.4 1.6h3.2l.3 1.2a4.8 4.8 0 0 1 1.1.6l1.2-.4 1.6 1.6-.4 1.2c.2.3.4.7.6 1.1l1.2.3v3.2l-1.2.3a4.8 4.8 0 0 1-.6 1.1l.4 1.2-1.6 1.6-1.2-.4a4.8 4.8 0 0 1-1.1.6l-.3 1.2H6.4l-.3-1.2a4.8 4.8 0 0 1-1.1-.6l-1.2.4L2.2 11l.4-1.2a4.8 4.8 0 0 1-.6-1.1L.8 8.4V5.2l1.2-.3c.2-.4.4-.8.6-1.1L2.2 2.6 3.8 1l1.2.4c.3-.2.7-.4 1.1-.6l.3-1.2Z"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.2"
                          strokeLinejoin="round"
                        />
                        <circle cx="8" cy="8" r="2.1" fill="none" stroke="currentColor" strokeWidth="1.2" />
                      </svg>
                    </a>
                    <button
                      type="button"
                      className="bk-chat-nav-toggle"
                      aria-expanded={chatNavOpen}
                      aria-controls="bk-counter-chat-nav"
                      aria-label="Collapse chats"
                      onClick={() => toggleChatNav(false)}
                    >
                      «
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  className="bk-btn bk-btn-primary bk-chat-nav-new bk-chat-new-chat"
                  disabled={sending || paying || creatingChat || Boolean(deletingChatId)}
                  onClick={() => void createChat()}
                >
                  {creatingChat ? "Opening…" : "+ New chat"}
                </button>
                <div className="bk-chat-nav-list" role="tablist" aria-label="Your chats" aria-orientation="vertical">
                  {chats.length ? (
                    chats.map((chat) => {
                      const timeLabel = formatChatTime(chat.updatedAt);
                      const deleting = deletingChatId === chat.id;
                      return (
                        <div
                          key={chat.id}
                          className={`bk-chat-nav-item${chat.id === activeChatId ? " is-selected" : ""}`}
                        >
                          <button
                            type="button"
                            role="tab"
                            className="bk-chat-nav-item-main"
                            aria-selected={chat.id === activeChatId}
                            disabled={sending || paying || Boolean(deletingChatId)}
                            onClick={() => {
                              setActiveChatId(chat.id);
                              setProgressLines([]);
                              if (isChatNavMobileViewport()) {
                                toggleChatNav(false);
                              }
                            }}
                          >
                            <span className="bk-chat-nav-item-title">{chat.title}</span>
                            {timeLabel ? <span className="bk-chat-nav-item-time">{timeLabel}</span> : null}
                          </button>
                          <button
                            type="button"
                            className="bk-chat-nav-item-delete"
                            aria-label={deleting ? `Deleting ${chat.title}` : `Delete ${chat.title}`}
                            title="Delete chat"
                            disabled={sending || paying || creatingChat || Boolean(deletingChatId)}
                            onClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              void deleteChat(chat.id, chat.title);
                            }}
                          >
                            {deleting ? "…" : "×"}
                          </button>
                        </div>
                      );
                    })
                  ) : (
                    <p className="bk-chat-nav-empty">No chats yet.</p>
                  )}
                </div>
                <p className="bk-chat-nav-email" title={customer.email}>
                  {customer.email}
                </p>
              </aside>
              <div className="bk-chat-stage">
                <div className="bk-chat-stage-bar">
                  <button
                    type="button"
                    className="bk-chat-nav-toggle bk-chat-nav-open"
                    aria-expanded={chatNavOpen}
                    aria-controls="bk-counter-chat-nav"
                    aria-label={chats.length ? `Show chats (${chats.length})` : "Show chats"}
                    title="Show chats"
                    onClick={() => toggleChatNav(true)}
                  >
                    <span aria-hidden="true">&gt;&gt;</span>
                  </button>
                  {activeChatId ? (
                    <div className="bk-chat-stage-active">
                      <p className="bk-chat-stage-label">{activeChatTitle}</p>
                      <button
                        type="button"
                        className="bk-chat-stage-delete"
                        aria-label={
                          deletingChatId === activeChatId
                            ? `Deleting ${activeChatTitle}`
                            : `Delete ${activeChatTitle}`
                        }
                        title="Delete chat"
                        disabled={sending || paying || creatingChat || Boolean(deletingChatId)}
                        onClick={() => void deleteChat(activeChatId, activeChatTitle)}
                      >
                        {deletingChatId === activeChatId ? "Deleting…" : "Delete chat"}
                      </button>
                    </div>
                  ) : (
                    <p className="bk-chat-stage-label">Pick or start a chat</p>
                  )}
                </div>
                {activeChatId ? (
                  <div
                    className={`bk-chat-layout${orderRailOpen ? " is-order-open" : " is-order-min"}`}
                    data-order-rail={orderRailOpen ? "open" : "min"}
                  >
                    <section
                      className={`bk-chat-main${chatActive ? " is-active" : " is-empty"}`}
                      aria-label="Chat"
                    >
                      <div className="bk-chat-context">
                        <div className="bk-chat-context-pill">
                          <span className="bk-chat-context-icon" aria-hidden="true">
                            <Sparkles size={14} />
                          </span>
                          <span className="bk-chat-context-label">Counter</span>
                          <span className="bk-chat-context-meta">
                            · {shopName ? `${shopName} · ` : ""}Text, voice, or photo list
                          </span>
                        </div>
                        <p className="bk-chat-context-thread">{activeChatTitle}</p>
                      </div>
                      <div
                        className={`bk-chat-scroll${!chatActive ? " is-catalogue-empty" : ""}`}
                        ref={chatScrollRef}
                      >
                        <div className={!chatActive ? "bk-catalogue-canvas" : "bk-catalogue-column"}>
                          <Thread
                            messages={toThread(messages)}
                            emptyLabel="What would you like to order today?"
                            emptyHint="Type, speak, or snap a customer list — or tap a staple below to start the bill."
                            skuOptions={sending ? [] : skuOptions}
                            hideEmpty={sending && progressLines.length > 0}
                            hideChips
                            onPickSku={(option) => {
                              setDraft((prev) => ({
                                text: `1 ${option.name}`,
                                key: (prev?.key ?? 0) + 1,
                              }));
                            }}
                          />
                          <ChatThinking
                            statuses={progressLines}
                            running={sending}
                            elapsedSec={elapsedSec}
                            onCancel={cancelSend}
                          />
                          {failedPart && !sending ? (
                            <div className="bk-chat-thinking" role="alert">
                              <p className="bk-thinking-line bk-thinking-line-active">
                                That message did not go through.
                              </p>
                              <button
                                type="button"
                                className="bk-chip"
                                onClick={() => {
                                  const part = failedPart;
                                  void send(part).catch(() => undefined);
                                }}
                              >
                                Retry
                              </button>
                              <button type="button" className="bk-chip" onClick={() => setFailedPart(null)}>
                                Dismiss
                              </button>
                            </div>
                          ) : null}
                          <PayChoice
                            status={current?.status ?? ""}
                            disabled={sending || paying}
                            totalPaise={current?.totalPaise}
                            onChoose={(method) => void choosePayment(method)}
                          />
                          {current?.id ? (
                            <FulfillmentChoice
                              key={`${current.id}-${current.fulfillment}`}
                              status={current.status}
                              fulfillment={current.fulfillment}
                              deliveryNote={current.deliveryNote}
                              disabled={sending || paying}
                              onSave={saveFulfillment}
                            />
                          ) : null}
                          {!sending && !paying && current?.status !== "awaiting_payment_choice" ? (
                            <div className="bk-catalogue-suggestions">
                              <button type="button" className="bk-chip" onClick={() => void reorderLast()}>
                                Reorder my last order
                              </button>
                              <SuggestionChips
                                options={skuOptions.slice(0, 8)}
                                label="Quick staples"
                                showLabel
                                onPick={sendStaple}
                              />
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <div className={`bk-composer-dock${!chatActive ? " is-empty-dock" : ""}`}>
                        <Composer
                          floating
                          hideHint
                          disabled={sending || paying || !shopId || !activeChatId || Boolean(deletingChatId)}
                          onSend={send}
                          draftText={draft?.text}
                          draftKey={draft?.key}
                          placeholder={
                            chatActive
                              ? "Reply… (press / to focus)"
                              : "Ask for items, or send a voice note / photo list…"
                          }
                        />
                      </div>
                    </section>
                    <aside className="bk-chat-side" aria-label="Order">
                      <div className="bk-plan-order">
                        <div className="bk-side-head">
                          <h2>
                            <span className="bk-side-head-icon" aria-hidden="true">
                              <ReceiptText size={14} />
                            </span>
                            Order
                          </h2>
                          <button
                            type="button"
                            className="bk-order-rail-toggle"
                            aria-expanded={orderRailOpen}
                            aria-controls="bk-counter-order-panel"
                            onClick={() => setOrderRailOpen((prev) => !prev)}
                          >
                            {orderRailOpen ? "Hide bill" : "Show bill"}
                          </button>
                        </div>
                        <div className="bk-order-rail-summary" aria-hidden={orderRailOpen}>
                          <div className="bk-order-rail-summary-copy">
                            <span className="bk-order-rail-kicker">Bill</span>
                            <strong>{subtotalLabel === "—" ? "₹0.00" : subtotalLabel}</strong>
                            {current?.status === "confirming_done" ? (
                              <span className="bk-order-rail-hint">Anything else?</span>
                            ) : null}
                            {payState === "ready" ? (
                              <span className="bk-order-rail-hint">Choose payment in chat</span>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            className="bk-btn bk-order-rail-expand"
                            onClick={() => setOrderRailOpen(true)}
                          >
                            Open
                          </button>
                        </div>
                        <div id="bk-counter-order-panel" className="bk-order-panel">
                          <div className="bk-order-body">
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
                                <div className="bk-order-empty-icon" aria-hidden="true">
                                  <svg viewBox="0 0 24 24" width="28" height="28" fill="none">
                                    <path
                                      d="M6.5 8.5h11l-.7 9.2a1.6 1.6 0 0 1-1.6 1.5H8.8a1.6 1.6 0 0 1-1.6-1.5L6.5 8.5Z"
                                      stroke="currentColor"
                                      strokeWidth="1.5"
                                      strokeLinejoin="round"
                                    />
                                    <path
                                      d="M9 8.5V7a3 3 0 0 1 6 0v1.5"
                                      stroke="currentColor"
                                      strokeWidth="1.5"
                                      strokeLinecap="round"
                                    />
                                  </svg>
                                </div>
                                <p className="bk-order-empty-title">
                                  {sending ? "Building order…" : "No items added yet"}
                                </p>
                                <p className="bk-order-empty-hint">
                                  Items you type, speak, or tap from quick staples will build the bill here.
                                </p>
                              </div>
                            )}
                            {current && (fulfillmentEditable(current.status) || current.status === "paid") ? (
                              <p className="bk-order-fulfillment" data-fulfillment={current.fulfillment}>
                                <strong>{FULFILLMENT_LABEL[current.fulfillment]}</strong>
                                {current.fulfillment === "delivery" && current.deliveryNote ? `: ${current.deliveryNote}` : ""}
                              </p>
                            ) : null}
                          </div>
                          <div
                            className="bk-order-footer"
                            data-pay-state={payState}
                          >
                            <div className="bk-order-subtotal">
                              <span>Subtotal</span>
                              <strong>{subtotalLabel === "—" ? "₹0.00" : subtotalLabel}</strong>
                            </div>
                            {payState === "held" ? (
                              <p className="bk-order-state is-held" role="status">
                                Cash on delivery, bag ready
                              </p>
                            ) : null}
                            {payState === "upi" ? (
                              <p className="bk-order-state is-upi" role="status">
                                UPI draft ready — not collected
                              </p>
                            ) : null}
                            <div className="bk-order-pay-actions" role="group" aria-label="Bill actions">
                              <button
                                type="button"
                                className={`bk-btn bk-order-pay-btn${payState === "held" ? " is-done" : ""}`}
                                disabled={!canPayActions}
                                data-pay-method="counter"
                                aria-pressed={payState === "held"}
                                onClick={() => void choosePayment("counter")}
                              >
                                {paying ? "Saving…" : payState === "held" ? "Held" : "Hold bill"}
                              </button>
                              <button
                                type="button"
                                className={`bk-btn bk-order-pay-btn${payState === "upi" ? " is-done" : ""}${payState === "ready" ? " is-accent" : ""}`}
                                disabled={!canPayActions}
                                data-pay-method="upi"
                                aria-pressed={payState === "upi"}
                                onClick={() => void choosePayment("upi")}
                              >
                                {paying ? "Saving…" : payState === "upi" ? "UPI ready" : "Pay / UPI"}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </aside>
                  </div>
                ) : (
                  <div className="bk-chat-empty bk-chat-empty-shell">
                    <div className="bk-empty-orb" aria-hidden="true">
                      <SparkleIcon size={22} />
                    </div>
                    <p className="bk-empty-title">Open a chat to start</p>
                    <p className="empty">Pick Chats, then send your list — text, voice, or photo.</p>
                    <button
                      type="button"
                      className="bk-btn bk-btn-primary bk-chat-new-chat"
                      disabled={sending || paying || creatingChat || Boolean(deletingChatId)}
                      onClick={() => void createChat()}
                    >
                      {creatingChat ? "Opening…" : "+ New chat"}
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
