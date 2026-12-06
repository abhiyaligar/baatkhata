"use client";

import { useCallback, useEffect, useRef, useState, type ComponentProps, type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import { OrdersDesk, mapOrder, type DeskOrder } from "./OrdersDesk";
import { UdhaarPanel } from "./UdhaarPanel";
import { VendorPayablesPanel } from "./VendorPayablesPanel";
import { Overview } from "./Overview";
import { UnmatchedPhrases } from "./UnmatchedPhrases";
import { OWNER_AREAS, areaIdForTab, tabBlurb, tabTitle } from "./desk-areas";
import { DailyBriefCard } from "./DailyBriefCard";
import { CloseIcon } from "../components/icons";
import { ConnectorsPanel } from "./ConnectorsPanel";
import { ChatSidebarNav, ContextPanel, ModeToggleRow, ScheduledPanel, ToolsPanel } from "./ChatMode";
import { useOwnerChats } from "./use-owner-chats";

const NAV_MIN_PX = 220;
const NAV_MAX_PX = 560;
import {
  OWNER_MODE_PARAM,
  readStoredMode,
  resolveOwnerMode,
  searchWithMode,
  storeMode,
  type OwnerChatView,
  type OwnerMode,
} from "../../lib/owner-mode";
import {
  ActivityPanel,
  AnalyticsPanel,
  AutonomyPanel,
  type AutonomySkuRule,
  CatalogueAssistantPanel,
  ChannelsPanel,
  WarmupCard,
  AiRoutingCard,
  CustomersPanel,
  MessagesPanel,
  ShelfPanel,
  StockPanel,
  VendorsPanel,
  type AnalyticsView,
  type AssistantPendingAction,
  type AssistantRecovery,
  type AssistantCard,
  type AssistantTurn,
  type ChannelView,
  type DeliveryBillInput,
  type DraftView,
  type LedgerRow,
  type SkuFormFields,
  type StockAlertView,
  type VendorFields,
  type VendorView,
} from "./panels";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CommandPalette, type CommandItem } from "../components/CommandPalette";
import { badgeLabel, navBadgesFromCounts, type NavCounts } from "../../lib/owner-nav-badges";
import { sectionsForView, type DeskSection, type DeskView } from "../../lib/owner-lazy-sections";
import { applyBkFontScale, readBkFontScale } from "../../lib/font-scale";
import { readInboundStream } from "../../lib/inbound-stream";
import type { LiveStatus } from "../../lib/owner-ai-composer";
import { clearAllOwnerChats } from "../../lib/owner-ai-chats";
import { resolveInitialDark, toggleBkTheme } from "../../lib/theme";
import {
  Activity,
  BarChart3,
  Boxes,
  LayoutDashboard,
  MessageSquare,
  PackageSearch,
  Radio,
  ShoppingBag,
  SlidersHorizontal,
  Plug,
  Sparkles,
  Truck,
  Users,
  HandCoins,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { OwnerIconKey } from "./desk-areas";
import { ShopUpiCard } from "./ShopUpiCard";
import { TelegramBotsCard } from "./TelegramBotsCard";
import { WhatsAppCard } from "./WhatsAppCard";
import { upiVpaNeedsSetup } from "../../lib/shop-profile";
import "../glass-theme.css";
import "./owner.css";

type Draft = DraftView;

type OwnerMessage = {
  id: string;
  direction: string;
  body: string;
  blocked: boolean;
  language?: string;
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

function ownerLanguageFrom(body: unknown): string | null {
  for (const source of shopParts(body)) {
    const language = stringField(source, "owner_language");
    if (language) return language;
  }
  return null;
}

function upiVpaFrom(body: unknown): string | null {
  for (const source of shopParts(body)) {
    if (!Object.prototype.hasOwnProperty.call(source, "upi_vpa")) continue;
    return stringField(source, "upi_vpa");
  }
  return null;
}

function ownerPhoneFrom(body: unknown): string | null {
  for (const source of shopParts(body)) {
    if (!Object.prototype.hasOwnProperty.call(source, "owner_phone")) continue;
    return stringField(source, "owner_phone");
  }
  return null;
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

function productsFrom(body: unknown): Record<string, unknown>[] {
  const root = asRecord(body);
  if (!root) return [];
  if (Array.isArray(root.products)) return recordsFrom(root.products);
  const nested = asRecord(root.shop);
  if (nested && Array.isArray(nested.products)) return recordsFrom(nested.products);
  return [];
}

function isBlocked(value: unknown): boolean {
  return value === true || value === "true" || value === 1;
}

function mapMessage(raw: Record<string, unknown>, index: number): OwnerMessage {
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : `message-${index}`,
    direction: typeof raw.direction === "string" ? raw.direction : "",
    body: typeof raw.body === "string" ? raw.body : "",
    blocked: isBlocked(raw.blocked),
    language: typeof raw.language === "string" ? raw.language : undefined,
  };
}

function draftId(raw: Record<string, unknown>): string | null {
  for (const key of ["id", "reorder_id"]) {
    const value = stringField(raw, key);
    if (value) return value;
  }
  return null;
}

function costPaise(raw: Record<string, unknown>): unknown {
  if ("line_cost_paise" in raw && raw.line_cost_paise != null && raw.line_cost_paise !== "") {
    return raw.line_cost_paise;
  }
  if ("cost_paise" in raw && raw.cost_paise != null && raw.cost_paise !== "") return raw.cost_paise;
  return null;
}

function mapDraft(raw: Record<string, unknown>, index: number): Draft {
  const id = draftId(raw);
  return {
    key: id ?? `draft-${index}`,
    id,
    sku: typeof raw.sku === "string" ? raw.sku : "",
    name: typeof raw.name === "string" ? raw.name : null,
    supplierName: typeof raw.supplier_name === "string" ? raw.supplier_name : null,
    explanation: typeof raw.explanation === "string" ? raw.explanation : "",
    confidence: raw.confidence,
    suggestedQty: raw.suggested_qty,
    costPaise: costPaise(raw),
    status: typeof raw.status === "string" ? raw.status : "",
  };
}

function mapVendor(raw: Record<string, unknown>): VendorView {
  const products = Array.isArray(raw.products) ? raw.products.flatMap((item) => {
    const record = asRecord(item);
    if (!record || typeof record.sku !== "string") return [];
    return [{ sku: record.sku, name: typeof record.name === "string" ? record.name : record.sku, onHand: Number(record.on_hand ?? 0) }];
  }) : [];
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    name: typeof raw.name === "string" ? raw.name : "",
    leadTimeDays: Number(raw.lead_time_days ?? 0),
    phone: typeof raw.phone === "string" ? raw.phone : null,
    email: typeof raw.email === "string" ? raw.email : null,
    notes: typeof raw.notes === "string" ? raw.notes : null,
    preferredChannel: typeof raw.preferred_channel === "string" ? raw.preferred_channel : "none",
    telegramChatId: typeof raw.telegram_chat_id === "string" ? raw.telegram_chat_id : null,
    active: raw.active !== false,
    productCount: Number(raw.product_count ?? 0),
    openDrafts: Number(raw.open_drafts ?? 0),
    products,
  };
}

function mapLedger(raw: Record<string, unknown>): LedgerRow {
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    sku: typeof raw.sku === "string" ? raw.sku : "",
    name: typeof raw.name === "string" ? raw.name : "",
    delta: Number(raw.delta ?? 0),
    reason: typeof raw.reason === "string" ? raw.reason : "",
    createdAt: typeof raw.created_at === "string" ? raw.created_at : "",
  };
}

function mapChannel(body: unknown): ChannelView | null {
  const raw = asRecord(body);
  if (!raw) return null;
  const whatsapp = asRecord(raw.whatsapp);
  const telegram = asRecord(raw.telegram);
  const email = asRecord(raw.email);
  return {
    channel: typeof raw.channel === "string" ? raw.channel : "none",
    telegramChatId: typeof raw.telegram_chat_id === "string" ? raw.telegram_chat_id : null,
    ownerPhone: typeof raw.owner_phone === "string" ? raw.owner_phone : "",
    whatsappConfigured: whatsapp?.configured === true,
    whatsappInboundReady: whatsapp?.inbound_ready === true,
    whatsappInboundGap: typeof whatsapp?.inbound_gap === "string" ? whatsapp.inbound_gap : null,
    telegramConfigured: telegram?.configured === true,
    telegramInboundReady: telegram?.inbound_ready === true,
    telegramInboundGap: typeof telegram?.inbound_gap === "string" ? telegram.inbound_gap : null,
    telegramWebhookUrl: typeof telegram?.webhook_url === "string" ? telegram.webhook_url : null,
    emailConfigured: email?.outboundReady === true,
    emailOnboardingFrom: email?.onboardingFrom === true,
    emailGap: typeof email?.gap === "string" ? email.gap : null,
    gap: typeof raw.gap === "string" ? raw.gap : null,
  };
}

function mapAlert(raw: Record<string, unknown>): StockAlertView {
  return {
    sku: typeof raw.sku === "string" ? raw.sku : "",
    name: typeof raw.name === "string" ? raw.name : "",
    onHand: Number(raw.on_hand ?? 0),
    daysCoverDisplay: typeof raw.days_cover_display === "string" ? raw.days_cover_display : "—",
    horizonDays: Number(raw.horizon_days ?? 0),
    reason: typeof raw.reason === "string" ? raw.reason : "low_cover",
    suggestedQty: Number(raw.suggested_qty ?? 0),
  };
}

function mapAnalytics(body: unknown): AnalyticsView | null {
  const raw = asRecord(body);
  if (!raw) return null;
  const salesRaw = asRecord(raw.sales);
  const sales = salesRaw
    ? {
        startDay: typeof salesRaw.start_day === "string" ? salesRaw.start_day : "",
        endDay: typeof salesRaw.end_day === "string" ? salesRaw.end_day : "",
        windowDays: Number(salesRaw.window_days ?? 7),
        unitsSold: Number(salesRaw.units_sold ?? 0),
        observedSkuDays: Number(salesRaw.observed_sku_days ?? 0),
        orderCount: Number(salesRaw.order_count ?? 0),
        orderValueDisplay: typeof salesRaw.order_value_display === "string" ? salesRaw.order_value_display : "₹0.00",
      }
    : null;
  const dailyRaw = asRecord(raw.daily);
  const daily = dailyRaw
    ? {
        day: typeof dailyRaw.day === "string" ? dailyRaw.day : "",
        unitsSold: Number(dailyRaw.units_sold ?? 0),
        orderCount: Number(dailyRaw.order_count ?? 0),
        orderValueDisplay: typeof dailyRaw.order_value_display === "string" ? dailyRaw.order_value_display : "₹0.00",
      }
    : null;
  const paidHeldRaw = asRecord(raw.paid_held);
  const marginRaw = asRecord(raw.margin);
  return {
    paidHeld: paidHeldRaw
      ? {
          paidDisplay: typeof paidHeldRaw.paid_display === "string" ? paidHeldRaw.paid_display : "₹0.00",
          paidCount: Number(paidHeldRaw.paid_count ?? 0),
          heldDisplay: typeof paidHeldRaw.held_display === "string" ? paidHeldRaw.held_display : "₹0.00",
          heldCount: Number(paidHeldRaw.held_count ?? 0),
        }
      : null,
    topCustomers: listFrom(raw, ["top_customers"]).map((row) => ({
      customerId: typeof row.customer_id === "string" ? row.customer_id : "",
      name: typeof row.name === "string" ? row.name : "Customer",
      orderCount: Number(row.order_count ?? 0),
      valueDisplay: typeof row.value_display === "string" ? row.value_display : "₹0.00",
    })),
    hourlySales: listFrom(raw, ["hourly_sales"]).map((row) => ({
      hour: Number(row.hour ?? 0),
      orderCount: Number(row.order_count ?? 0),
      valuePaise: Number(row.value_paise ?? 0),
    })),
    margin: marginRaw
      ? {
          display: typeof marginRaw.margin_display === "string" ? marginRaw.margin_display : null,
          percent: typeof marginRaw.margin_percent === "number" ? marginRaw.margin_percent : null,
          coveredShare: Number(marginRaw.covered_share ?? 0),
          placeholderCostSkus: Number(marginRaw.placeholder_cost_skus ?? 0),
        }
      : null,
    sales,
    daily,
    topSkus: listFrom(raw, ["top_skus"]).map((row) => ({
      sku: typeof row.sku === "string" ? row.sku : "",
      name: typeof row.name === "string" ? row.name : "",
      weekQty: Number(row.week_qty ?? 0),
      avgDaily: Number(row.avg_daily ?? 0),
      daysCoverDisplay: typeof row.days_cover_display === "string" ? row.days_cover_display : "—",
      shouldReorder: row.should_reorder === true,
    })),
    cover: listFrom(raw, ["cover"]).map((row) => ({
      sku: typeof row.sku === "string" ? row.sku : "",
      name: typeof row.name === "string" ? row.name : "",
      onHand: Number(row.on_hand ?? 0),
      avgDaily: Number(row.avg_daily ?? 0),
      weekQty: Number(row.week_qty ?? 0),
      daysCoverDisplay: typeof row.days_cover_display === "string" ? row.days_cover_display : "—",
      horizonDays: Number(row.horizon_days ?? 0),
      shouldReorder: row.should_reorder === true,
      confidence: Number(row.confidence ?? 0),
    })),
    alertCount: Number(raw.stock_alert_count ?? 0),
  };
}

function whatsAppHref(phone: string, body: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(body)}`;
}

type AuthState = "checking" | "locked" | "open" | "missing_pin";

const OWNER_NAV_ICONS: Record<OwnerIconKey, LucideIcon> = {
  overview: LayoutDashboard,
  stock: Boxes,
  shelf: PackageSearch,
  catalogue: Sparkles,
  vendors: Truck,
  analytics: BarChart3,
  orders: ShoppingBag,
  messages: MessageSquare,
  activity: Activity,
  customers: Users,
  udhaar: HandCoins,
  payables: Wallet,
  channels: Radio,
  autonomy: SlidersHorizontal,
  connectors: Plug,
};

function OwnerNavIcon({ name }: { name: OwnerIconKey }) {
  const Icon = OWNER_NAV_ICONS[name];
  return <Icon size={16} strokeWidth={1.8} aria-hidden="true" focusable="false" />;
}

export default function OwnerPage() {
  const [auth, setAuth] = useState<AuthState>("checking");
  const [pin, setPin] = useState("");
  const [shopId, setShopId] = useState<string | null>(null);
  const [shopName, setShopName] = useState<string | null>(null);
  const [ownerPhone, setOwnerPhone] = useState<string | null>(null);
  const [upiVpa, setUpiVpa] = useState<string | null>(null);
  // Unknown (not loaded) is not a warning; an empty or placeholder UPI ID is.
  const upiMissing = upiVpa !== null && upiVpaNeedsSetup(upiVpa);
  const [products, setProducts] = useState<Record<string, unknown>[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [messages, setMessages] = useState<OwnerMessage[]>([]);
  const [orders, setOrders] = useState<DeskOrder[]>([]);
  const [vendors, setVendors] = useState<VendorView[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [counts, setCounts] = useState<NavCounts | null>(null);
  // Bumped after every desk reload so the self-paging Orders, Customers and Audit tabs refetch their page.
  const [refreshKey, setRefreshKey] = useState(0);
  const [alerts, setAlerts] = useState<StockAlertView[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsView | null>(null);
  const [channel, setChannel] = useState<ChannelView | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [liveStatus, setLiveStatus] = useState<LiveStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The switch starts off. Rupees stay in the form; paise go out on save.
  const [enabled, setEnabled] = useState(false);
  const [maxRupees, setMaxRupees] = useState("");
  const [minConfidence, setMinConfidence] = useState("");
  const [dailyCapRupees, setDailyCapRupees] = useState("");
  const [skuRules, setSkuRules] = useState<AutonomySkuRule[]>([]);
  const [tab, setTab] = useState("overview");
  const [mode, setMode] = useState<OwnerMode>("normal");
  const [chatView, setChatView] = useState<OwnerChatView>("chat");
  const [ownerLanguage, setOwnerLanguage] = useState<string | null>(null);
  const [startPrompt, setStartPrompt] = useState<string | null>(null);
  const [dark, setDark] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [navMobileOpen, setNavMobileOpen] = useState(false);
  // One sidebar width for Normal and Chat mode. null = default (25vw, max 480px). Desktop only; the owner can drag or use arrow keys.
  const [navWidth, setNavWidth] = useState<number | null>(null);
  const [skuFormSignal, setSkuFormSignal] = useState(0);
  const [undoAdjust, setUndoAdjust] = useState<{ sku: string; previous: number } | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const lock = useRef(false);
  const clampNav = (value: number) => Math.min(NAV_MAX_PX, Math.max(NAV_MIN_PX, Math.round(value)));
  const saveNavWidth = (value: number | null) => {
    setNavWidth(value);
    try {
      if (value == null) window.localStorage.removeItem("baatkhata-owner-nav-width");
      else window.localStorage.setItem("baatkhata-owner-nav-width", String(value));
    } catch {
      /* storage blocked: width still applies for this visit */
    }
  };
  const startNavResize = (event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault();
    const layout = event.currentTarget.closest(".od-desk-layout") as HTMLElement | null;
    const left = layout?.getBoundingClientRect().left ?? 0;
    navDragCleanup.current?.();
    const move = (e: PointerEvent) => setNavWidth(clampNav(e.clientX - left));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      navDragCleanup.current = null;
    };
    const up = (e: PointerEvent) => {
      stop();
      saveNavWidth(clampNav(e.clientX - left));
    };
    const cancel = () => stop();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    navDragCleanup.current = stop;
  };
  const navDragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => navDragCleanup.current?.(), []);
  const autonomyReady = useRef(false);

  useEffect(() => {
    try {
      // Shared bk-theme (Clean Desk light-first when unset).
      setDark(resolveInitialDark());
      applyBkFontScale(readBkFontScale());
      if (window.localStorage.getItem("baatkhata-owner-nav") === "collapsed") setNavCollapsed(true);
      const savedWidth = Number(window.localStorage.getItem("baatkhata-owner-nav-width"));
      if (Number.isFinite(savedWidth) && savedWidth >= NAV_MIN_PX && savedWidth <= NAV_MAX_PX) setNavWidth(savedWidth);
    } catch {
      /* ignore */
    }
    // URL param wins (shared links), then the stored choice, then Normal.
    setMode(
      resolveOwnerMode({
        param: new URLSearchParams(window.location.search).get(OWNER_MODE_PARAM),
        stored: readStoredMode(window.localStorage),
      }),
    );
  }, []);

  function changeMode(next: OwnerMode) {
    setMode(next);
    setNavMobileOpen(false);
    storeMode(window.localStorage, next);
    try {
      const search = searchWithMode(window.location.search, next);
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${search}${window.location.hash}`);
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (event.key === "Escape") {
        setNavMobileOpen(false);
        return;
      }

      if (auth !== "open" || loading || !shopId || typing || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      // "/" and "n" drive Normal-mode panels; Chat mode has its own composer.
      if (mode === "chat") return;

      if (event.key === "/") {
        event.preventDefault();
        const preferred = tab === "catalogue" ? "catalogue" : tab === "orders" ? "orders" : "stock";
        if (tab !== preferred) {
          setTab(preferred);
          setNavMobileOpen(false);
        }
        window.requestAnimationFrame(() => {
          const nodes = document.querySelectorAll<HTMLElement>(
            `[data-owner-panel="${preferred}"] [data-owner-search]`,
          );
          const visible = Array.from(nodes).find((node) => {
            const panel = node.closest("[data-owner-panel]");
            return panel instanceof HTMLElement && panel.getAttribute("hidden") == null;
          });
          (visible ?? nodes[0])?.focus();
        });
        return;
      }

      if (event.key === "n" || event.key === "N") {
        event.preventDefault();
        setTab("stock");
        setNavMobileOpen(false);
        setSkuFormSignal((n) => n + 1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [auth, loading, shopId, tab, mode]);

  function toggleNavCollapsed() {
    setNavCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("baatkhata-owner-nav", next ? "collapsed" : "expanded");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  function jumpTab(next: string) {
    // Desk tabs live in Normal mode; picking one from search or a link leaves Chat.
    if (mode === "chat") changeMode("normal");
    setTab(next);
    setNavMobileOpen(false);
    // Catalogue / Owner chat is whole-screen — hide the desk rail until Desk is tapped.
    if (next === "catalogue") {
      setNavCollapsed(true);
      try {
        window.localStorage.setItem("baatkhata-owner-nav", "collapsed");
      } catch {
        /* ignore */
      }
    }
  }

  // Sections already fetched this visit. Refresh and mutations refetch only these.
  const loadedSections = useRef<Set<DeskSection>>(new Set());
  const viewRef = useRef<DeskView>({ mode: "normal", tab: "overview", chatView: "chat", searchOpen: false });
  const shopIdRef = useRef<string | null>(null);

  const fetchSection = useCallback(async (section: DeskSection, id: string, signal?: AbortSignal) => {
    const params = new URLSearchParams({ shop_id: id });
    const get = async (path: string, extra = "") => {
      const res = await fetch(`${path}?${params.toString()}${extra}`, { cache: "no-store", signal });
      const body = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(body, res.status));
      return body;
    };
    switch (section) {
      case "drafts": {
        const body = await get("/api/reorders");
        if (!signal?.aborted) setDrafts(listFrom(body, ["drafts", "reorders"]).map(mapDraft));
        break;
      }
      case "messages": {
        const body = await get("/api/messages", "&audience=owner");
        if (!signal?.aborted) setMessages(listFrom(body, ["messages"]).map(mapMessage));
        break;
      }
      case "orders": {
        // Newest page only: feeds the overview checklist. The Orders tab pages its own list, the badge uses the counts.
        const body = await get("/api/orders", "&limit=25&offset=0");
        if (!signal?.aborted) setOrders(listFrom(body, ["orders"]).map(mapOrder));
        break;
      }
      case "vendors": {
        const body = await get("/api/suppliers");
        if (!signal?.aborted) setVendors(listFrom(body, ["vendors"]).map(mapVendor));
        break;
      }
      case "ledger": {
        const body = await get("/api/ledger");
        if (!signal?.aborted) setLedger(listFrom(body, ["ledger"]).map(mapLedger));
        break;
      }
      case "channels": {
        const body = await get("/api/channels");
        if (!signal?.aborted) setChannel(mapChannel(body));
        break;
      }
      case "analytics": {
        const body = await get("/api/analytics");
        if (signal?.aborted) break;
        setAlerts(listFrom(body, ["stock_alerts"]).map(mapAlert).filter((alert) => alert.sku));
        setAnalytics(mapAnalytics(body));
        break;
      }
      case "autonomy": {
        // The form is filled once. Later refreshes must not overwrite what the owner is typing.
        if (autonomyReady.current) break;
        const body = await get("/api/autonomy");
        if (signal?.aborted) break;
        const rule = asRecord(body);
        if (rule) {
          autonomyReady.current = true;
          setEnabled(rule.enabled === true);
          setSupplierId(typeof rule.supplier_id === "string" ? rule.supplier_id : "");
          if (typeof rule.max_paise === "number") setMaxRupees(String(rule.max_paise / 100));
          if (typeof rule.min_confidence === "number") setMinConfidence(String(rule.min_confidence));
          setDailyCapRupees(typeof rule.daily_cap_paise === "number" ? String(rule.daily_cap_paise / 100) : "");
          setSkuRules(
            Array.isArray(rule.sku_rules)
              ? rule.sku_rules.flatMap((item) => {
                  const entry = asRecord(item);
                  if (!entry || typeof entry.sku !== "string") return [];
                  return [{
                    sku: entry.sku,
                    blocked: entry.blocked === true,
                    maxRupees: typeof entry.max_paise === "number" ? String(entry.max_paise / 100) : "",
                  }];
                })
              : [],
          );
        }
        break;
      }
    }
    if (!signal?.aborted) loadedSections.current.add(section);
  }, []);

  const fetchCounts = useCallback(async (id: string, signal?: AbortSignal) => {
    // Badge only: a failed count must not block the desk.
    try {
      const res = await fetch(`/api/owner/counts?shop_id=${encodeURIComponent(id)}`, { cache: "no-store", signal });
      const body = res.ok ? ((await res.json()) as Partial<NavCounts> | null) : null;
      if (signal?.aborted || !body || typeof body.orders !== "number") return;
      setCounts({
        shelf: Number(body.shelf ?? 0),
        orders: body.orders,
        stock: Number(body.stock ?? 0),
        udhaar: Number(body.udhaar ?? 0),
        payables: Number(body.payables ?? 0),
        payables_overdue: Number(body.payables_overdue ?? 0),
      });
    } catch {
      /* keep the last counts */
    }
  }, []);

  /** Fetch the sections this view needs that have not been loaded yet. */
  const ensureSections = useCallback(
    async (view: DeskView, signal?: AbortSignal) => {
      const id = shopIdRef.current;
      if (!id) return;
      const missing = sectionsForView(view).filter((section) => !loadedSections.current.has(section));
      await Promise.all(missing.map((section) => fetchSection(section, id, signal)));
    },
    [fetchSection],
  );

  /** Shop profile and badge counts, plus the sections already loaded and the ones the open view needs. */
  const load = useCallback(async (signal?: AbortSignal) => {
    const shopRes = await fetch("/api/shop", { cache: "no-store", signal });
    const shopBody = await readBody(shopRes);
    if (!shopRes.ok) throw new Error(errorFrom(shopBody, shopRes.status));
    const id = shopIdFrom(shopBody);
    if (!id) throw new Error("The shop response did not include a shop id.");
    shopIdRef.current = id;

    const wanted = new Set<DeskSection>([...loadedSections.current, ...sectionsForView(viewRef.current)]);
    await Promise.all([
      fetchCounts(id, signal),
      ...[...wanted].map((section) => fetchSection(section, id, signal)),
    ]);
    if (signal?.aborted) return;

    setShopId(id);
    setShopName(shopNameFrom(shopBody));
    setOwnerLanguage(ownerLanguageFrom(shopBody));
    setOwnerPhone(ownerPhoneFrom(shopBody));
    setUpiVpa(upiVpaFrom(shopBody));
    setProducts(productsFrom(shopBody));
    setRefreshKey((n) => n + 1);
  }, [fetchCounts, fetchSection]);

  // Lazy loading: when the open view changes, fetch only the sections it needs that are not cached yet.
  useEffect(() => {
    const view: DeskView = { mode, tab, chatView, searchOpen: commandOpen };
    viewRef.current = view;
    if (auth !== "open" || !shopId) return;
    const controller = new AbortController();
    ensureSections(view, controller.signal).catch((err) => {
      if (isAbort(err) || controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not load this section.");
    });
    return () => controller.abort();
  }, [mode, tab, chatView, commandOpen, auth, shopId, ensureSections]);

  const unlockDesk = useCallback(
    async (signal?: AbortSignal) => {
      setAuth("open");
      setLoading(true);
      setError(null);
      try {
        await load(signal);
      } catch (err) {
        if (isAbort(err) || signal?.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load the owner page.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [load],
  );

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/owner/session", { cache: "no-store", signal: controller.signal });
        const body = await readBody(res);
        if (controller.signal.aborted) return;
        if (res.status === 503) {
          setAuth("missing_pin");
          setError(errorFrom(body, res.status));
          return;
        }
        if (!res.ok) {
          // No valid PIN session (expired or never signed in): drop saved Owner AI chats from this browser.
          clearAllOwnerChats(window.localStorage);
          setAuth("locked");
          return;
        }
        await unlockDesk(controller.signal);
      } catch (err) {
        if (isAbort(err) || controller.signal.aborted) return;
        setAuth("locked");
        setError(err instanceof Error ? err.message : "Could not check the owner session.");
      }
    })();
    return () => controller.abort();
  }, [unlockDesk]);

  useEffect(() => {
    if (auth !== "open" || !shopId) return;
    const timer = window.setInterval(() => {
      load().catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [auth, load, shopId]);

  async function submitPin(event: FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/owner/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      setPin("");
      await unlockDesk();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not unlock the owner desk.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function checkShelf() {
    if (lock.current || !shopId) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/reorders/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ shop_id: shopId }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not check the shelf.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function decide(id: string, action: "confirm" | "reject") {
    if (lock.current || !shopId) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/reorders/${encodeURIComponent(id)}/${action}`, {
        method: "POST",
        cache: "no-store",
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      if (action === "confirm") {
        const root = asRecord(data);
        const vendorNotify = root ? asRecord(root.vendor_notify) : null;
        if (vendorNotify?.sent === true) {
          setNotice(`Confirmed. PO sent on ${String(vendorNotify.channel ?? "channel")}.`);
        } else if (typeof vendorNotify?.error === "string" && vendorNotify.error) {
          setNotice(`Confirmed. Vendor message skipped: ${vendorNotify.error}`);
        } else {
          setNotice("Confirmed. Set a vendor channel to message the PO.");
        }
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the draft.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function bulkApprove(ids: string[]) {
    if (lock.current || !shopId || ids.length === 0) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    let approved = 0;
    const failed: string[] = [];
    try {
      // Same route as a single approve, so vendor PO notify behaves identically.
      for (const id of ids) {
        try {
          const res = await fetch(`/api/reorders/${encodeURIComponent(id)}/confirm`, {
            method: "POST",
            cache: "no-store",
          });
          const data = await readBody(res);
          if (!res.ok) throw new Error(errorFrom(data, res.status));
          approved += 1;
        } catch (err) {
          failed.push(err instanceof Error ? err.message : "failed");
        }
      }
      if (failed.length > 0) {
        setError(`Approved ${approved} of ${ids.length}. ${failed.length} failed: ${failed[0]}`);
      } else {
        setNotice(`Approved ${approved} draft${approved === 1 ? "" : "s"}.`);
      }
      await load();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function saveAutonomy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !shopId) throw new Error("Owner desk is busy.");
    const rupees = Number(maxRupees);
    const confidence = Number(minConfidence);
    if (maxRupees.trim() === "" || !Number.isFinite(rupees) || rupees < 0) {
      setNotice(null);
      setError("Enter a max amount in rupees.");
      throw new Error("Enter a max amount in rupees.");
    }
    if (minConfidence.trim() === "" || !Number.isFinite(confidence) || confidence < 0) {
      setNotice(null);
      setError("Enter a minimum confidence.");
      throw new Error("Enter a minimum confidence.");
    }

    const capText = dailyCapRupees.trim();
    const capRupees = Number(capText);
    if (capText !== "" && (!Number.isFinite(capRupees) || capRupees < 0)) {
      setNotice(null);
      setError("Enter the daily cap in rupees, or leave it blank.");
      throw new Error("Enter the daily cap in rupees, or leave it blank.");
    }
    const skuPayload: Array<{ sku: string; blocked: boolean; max_paise: number | null }> = [];
    for (const item of skuRules) {
      const text = item.maxRupees.trim();
      const value = Number(text);
      if (!item.sku || (!item.blocked && text !== "" && (!Number.isFinite(value) || value < 0))) {
        setNotice(null);
        setError("Check the per-item rules.");
        throw new Error("Check the per-item rules.");
      }
      skuPayload.push({ sku: item.sku, blocked: item.blocked, max_paise: item.blocked || text === "" ? null : Math.round(value * 100) });
    }

    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/autonomy", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          shop_id: shopId,
          enabled,
          supplier_id: supplierId || null,
          max_paise: Math.round(rupees * 100),
          min_confidence: confidence,
          daily_cap_paise: capText === "" ? null : Math.round(capRupees * 100),
          sku_rules: skuPayload,
        }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      setNotice("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save autonomy.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function createVendor(fields: VendorFields) {
    if (lock.current || !shopId) throw new Error("Owner desk is busy.");
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shop_id: shopId,
          name: fields.name,
          lead_time_days: fields.leadTimeDays,
          phone: fields.phone || null,
          email: fields.email || null,
          notes: fields.notes || null,
          preferred_channel: fields.preferredChannel || "none",
          telegram_chat_id: fields.telegramChatId || null,
        }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      setNotice("Vendor added.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the vendor.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function saveVendor(id: string, fields: VendorFields & { active: boolean }) {
    if (lock.current || !shopId) throw new Error("Owner desk is busy.");
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/suppliers/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fields.name,
          lead_time_days: fields.leadTimeDays,
          phone: fields.phone || null,
          email: fields.email || null,
          notes: fields.notes || null,
          preferred_channel: fields.preferredChannel || "none",
          telegram_chat_id: fields.telegramChatId || null,
          active: fields.active,
        }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      setNotice("Vendor saved.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the vendor.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function assignSku(id: string, sku: string) {
    if (lock.current || !shopId) throw new Error("Owner desk is busy.");
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/suppliers/${encodeURIComponent(id)}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      setNotice(`${sku} now uses this vendor.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not assign the SKU.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function createSku(fields: SkuFormFields) {
    if (lock.current || !shopId) throw new Error("Owner desk is busy.");
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const aliases = fields.aliases
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shop_id: shopId,
          sku: fields.sku.trim(),
          name: fields.name.trim(),
          aliases,
          unit: fields.unit.trim() || "pcs",
          price_rupees: Number(fields.priceRupees),
          on_hand: Number(fields.onHand || 0),
          safety_days: Number(fields.safetyDays || 3),
          supplier_id: fields.supplierId || undefined,
        }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      const product = asRecord(asRecord(data)?.product);
      setNotice(`Created ${stringField(product ?? {}, "sku") ?? fields.sku}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the SKU.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function restockAlert(sku: string) {
    if (lock.current || !shopId) throw new Error("Owner desk is busy.");
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/reorders/restock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ shop_id: shopId, sku }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      const root = asRecord(data);
      const vendorNotify = root ? asRecord(root.vendor_notify) : null;
      if (vendorNotify?.sent === true) {
        setNotice(`Restocked ${sku}. PO drafted on ${String(vendorNotify.channel ?? "channel")}. Open Shelf or Activity for the trail.`);
      } else if (typeof vendorNotify?.error === "string" && vendorNotify.error) {
        setNotice(`Restocked ${sku}. Vendor message skipped: ${vendorNotify.error}`);
      } else {
        setNotice(`Restocked ${sku}. Open Shelf for the draft, or set vendor Telegram/email to send the PO.`);
      }
      setUndoAdjust(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not restock.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function adjustStock(sku: string, onHand: number, opts?: { silentUndo?: boolean }) {
    if (lock.current || !shopId) throw new Error("Owner desk is busy.");
    if (!Number.isFinite(onHand) || onHand < 0) {
      setError("On hand must be zero or more.");
      throw new Error("On hand must be zero or more.");
    }
    const previousProduct = products.find((row) => String(row.sku ?? "") === sku);
    const previous = Number(previousProduct?.on_hand ?? 0);
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(sku)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop_id: shopId, on_hand: onHand }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      if (opts?.silentUndo) {
        setUndoAdjust(null);
        setNotice(`Undid adjust — ${sku} back to ${onHand} on hand.`);
      } else {
        setUndoAdjust({ sku, previous });
        setNotice(`Adjusted ${sku} to ${onHand} on hand.`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not adjust stock.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function mapPendingAction(raw: unknown): AssistantPendingAction | null {
    const item = asRecord(raw);
    if (!item) return null;
    const tool = typeof item.tool === "string" ? item.tool : "";
    const id = typeof item.id === "string" ? item.id : "";
    const summary = typeof item.summary === "string" ? item.summary : "";
    if (!tool || !id || !summary) return null;
    const args =
      item.args && typeof item.args === "object" && !Array.isArray(item.args)
        ? (item.args as Record<string, unknown>)
        : {};
    const steps = Array.isArray(item.steps)
      ? item.steps.flatMap((row) => {
          const step = asRecord(row);
          if (!step || typeof step.tool !== "string" || typeof step.summary !== "string") return [];
          const stepArgs =
            step.args && typeof step.args === "object" && !Array.isArray(step.args)
              ? (step.args as Record<string, unknown>)
              : {};
          return [{ tool: step.tool, summary: step.summary, args: stepArgs }];
        })
      : [{ tool, summary, args }];
    return { id, tool, summary, args, steps };
  }

  function mapSuggestions(raw: unknown): Array<{ label: string; text: string }> | undefined {
    if (!Array.isArray(raw)) return undefined;
    const chips = raw.flatMap((row) => {
      const item = asRecord(row);
      if (!item || typeof item.label !== "string" || typeof item.text !== "string") return [];
      const label = item.label.trim();
      const text = item.text.trim();
      return label && text ? [{ label, text }] : [];
    });
    return chips.length > 0 ? chips.slice(0, 4) : undefined;
  }

  function mapCards(raw: unknown): AssistantCard[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const cards = raw.flatMap((entry): AssistantCard[] => {
      const card = asRecord(entry);
      if (!card || card.kind !== "reorder_priorities" || !Array.isArray(card.rows)) return [];
      const rows = card.rows.flatMap((rowRaw) => {
        const row = asRecord(rowRaw);
        if (!row || typeof row.sku !== "string") return [];
        const actions = Array.isArray(row.actions)
          ? row.actions.flatMap((actRaw) => {
              const act = asRecord(actRaw);
              if (!act || typeof act.label !== "string") return [];
              return [
                {
                  kind: String(act.kind ?? ""),
                  label: act.label,
                  action: mapPendingAction(act.action),
                  prompt: typeof act.prompt === "string" ? act.prompt : null,
                },
              ];
            })
          : [];
        return [
          {
            sku: row.sku,
            name: String(row.name ?? row.sku),
            on_hand: Number(row.on_hand ?? 0),
            reason: String(row.reason ?? ""),
            suggested_qty: Number(row.suggested_qty ?? 0),
            state: String(row.state ?? ""),
            state_label: String(row.state_label ?? ""),
            confidence_percent: typeof row.confidence_percent === "number" ? row.confidence_percent : null,
            confidence_reason: typeof row.confidence_reason === "string" ? row.confidence_reason : null,
            actions,
          },
        ];
      });
      return [{ kind: "reorder_priorities", title: String(card.title ?? ""), rows }];
    });
    return cards.length > 0 ? cards : undefined;
  }

  function mapRecovery(raw: unknown): AssistantRecovery | null {
    const item = asRecord(raw);
    if (!item || item.kind !== "tool_failure") return null;
    const tool = typeof item.tool === "string" ? item.tool : "tool";
    const message = typeof item.message === "string" ? item.message : "Something failed";
    const draftRaw = asRecord(item.draft);
    const draft = draftRaw
      ? {
          to: typeof draftRaw.to === "string" ? draftRaw.to : null,
          subject: typeof draftRaw.subject === "string" ? draftRaw.subject : "",
          body: typeof draftRaw.body === "string" ? draftRaw.body : "",
        }
      : undefined;
    return {
      kind: "tool_failure",
      tool,
      message,
      can_retry: item.can_retry !== false,
      draft: draft && (draft.subject || draft.body) ? draft : undefined,
      retry_action: mapPendingAction(item.retry_action),
    };
  }

  function applyAssistantSession(raw: unknown) {
    const item = asRecord(raw);
    if (!item) return;
    setAssistantSession({
      last_sku: typeof item.last_sku === "string" && item.last_sku.trim() ? item.last_sku.trim() : null,
      last_vendor_id:
        typeof item.last_vendor_id === "string" && item.last_vendor_id.trim()
          ? item.last_vendor_id.trim()
          : null,
      last_vendor_name:
        typeof item.last_vendor_name === "string" && item.last_vendor_name.trim()
          ? item.last_vendor_name.trim()
          : null,
    });
  }

  async function postAssistant(opts: {
    text?: string;
    image?: File | null;
    audio?: File | null;
    confirmAction?: AssistantPendingAction | null;
    cancelPending?: boolean;
    historyText?: string;
  }): Promise<boolean> {
    // Busy is a handled state: the composer keeps the owner's text and shows a status line.
    if (lock.current || !shopId) return false;
    const text = opts.text ?? "";
    const image = opts.image ?? null;
    const audio = opts.audio ?? null;
    const history = assistantTurns.map((turn) => ({ role: turn.role, content: turn.historyContent ?? turn.content }));
    const userId = `u-${Date.now()}`;
    const userBubble =
      opts.historyText ??
      (opts.cancelPending
        ? "Cancel"
        : opts.confirmAction
          ? "Confirm"
          : text ||
            (audio ? `(voice note: ${audio.name})` : "") ||
            (image ? `(sent photo: ${image.name})` : ""));
    if (userBubble) {
      setAssistantTurns((prev) => [...prev, { id: userId, role: "user", content: userBubble }]);
    }
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.set("shop_id", shopId);
      body.set("text", text);
      body.set("history", JSON.stringify(history));
      body.set("session", JSON.stringify(assistantSession));
      if (opts.confirmAction) body.set("confirm_action", JSON.stringify(opts.confirmAction));
      if (opts.cancelPending) body.set("cancel_pending", "true");
      if (image) body.set("image", image);
      if (audio) body.set("audio", audio);
      body.set("stream", "1");
      const res = await fetch("/api/owner/assistant", {
        method: "POST",
        body,
        cache: "no-store",
        headers: { Accept: "text/event-stream" },
      });
      let data: unknown;
      if (res.ok && res.headers.get("content-type")?.includes("text/event-stream")) {
        data = await readInboundStream(res, (text, info) => setLiveStatus({ text, ...info }));
      } else {
        data = await readBody(res);
        if (!res.ok) throw new Error(errorFrom(data, res.status));
      }
      const root = asRecord(data);
      const transcript =
        typeof root?.transcript === "string" && root.transcript.trim() ? root.transcript.trim() : null;
      if (transcript) {
        setAssistantTurns((prev) =>
          prev.map((turn) => (turn.id === userId ? { ...turn, content: transcript } : turn)),
        );
      }
      const message = typeof root?.message === "string" ? String(root.message) : "Done.";
      const trace = root?.tool_trace;
      const toolHints = Array.isArray(trace)
        ? trace.flatMap((row) => {
            const item = asRecord(row);
            if (!item || typeof item.summary !== "string" || !item.summary.trim()) return [];
            const mark = item.ok === true ? "ok" : "failed";
            const name = typeof item.name === "string" ? item.name : "tool";
            return [`${name} ${mark}: ${item.summary.trim()}`];
          })
        : [];
      const activity = Array.isArray(root?.activity_lines)
        ? root.activity_lines.map((line) => String(line)).filter((line) => line.trim())
        : [];
      setAssistantTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: message,
          ...(typeof root?.history_message === "string" ? { historyContent: root.history_message } : {}),
          tools: toolHints,
          activity: activity.length > 0 ? activity : undefined,
          cards: mapCards(root?.cards),
          instant: root?.instant === true ? true : undefined,
          suggestions: mapSuggestions(root?.suggestions),
        },
      ]);
      setAssistantPending(mapPendingAction(root?.pending_action));
      setAssistantRecovery(mapRecovery(root?.recovery));
      applyAssistantSession(root?.session);
      const touched =
        Array.isArray(trace) &&
        trace.some((row) => {
          const item = asRecord(row);
          if (item?.ok !== true) return false;
          return (
            item.name === "create_sku" ||
            item.name === "update_sku" ||
            item.name === "bulk_import_skus" ||
            item.name === "bulk_retire_skus" ||
            item.name === "bulk_update_aliases" ||
            item.name === "bulk_set_substitute_groups" ||
            item.name === "link_vendor_sku" ||
            item.name === "undo_last_change" ||
            item.name === "confirm_pending_action"
          );
        });
      if (touched || activity.length > 0) {
        if (activity[0]) setNotice(activity[0]);
        else setNotice("Owner desk updated.");
        await load();
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Assistant request failed.");
      return false;
    } finally {
      lock.current = false;
      setLiveStatus(null);
      setBusy(false);
    }
  }

  async function sendAssistant(text: string, image: File | null, audio: File | null = null): Promise<boolean> {
    const confirmWords = /^(yes|y|ok|okay|confirm|confirmed|do it|go ahead|send it|haan|ha|han|हाँ|हां|ठीक|sahi)$/i;
    if (assistantPending && confirmWords.test(text.trim()) && !image && !audio) {
      return postAssistant({
        text,
        confirmAction: assistantPending,
        historyText: text.trim() || "Confirm",
      });
    }
    if (assistantPending && /^(no|n|cancel|stop|nah|mat|नहीं)$/i.test(text.trim()) && !image && !audio) {
      return postAssistant({ text, cancelPending: true, historyText: text.trim() || "Cancel" });
    }
    return postAssistant({ text, image, audio });
  }

  async function confirmAssistantPending() {
    if (!assistantPending) return;
    await postAssistant({
      text: "yes",
      confirmAction: assistantPending,
      historyText: "Confirm",
    });
  }

  async function retryAssistantRecovery() {
    const retry = assistantRecovery?.retry_action ?? assistantPending;
    if (!retry) return;
    await postAssistant({
      text: "retry",
      confirmAction: retry,
      historyText: "Retry",
    });
  }

  async function cancelAssistantPending() {
    setAssistantRecovery(null);
    await postAssistant({ text: "cancel", cancelPending: true, historyText: "Cancel" });
  }

  async function receive(id: string, bill?: DeliveryBillInput) {
    if (lock.current || !shopId) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/reorders/${encodeURIComponent(id)}/receive`, {
        method: "POST",
        ...(bill ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ bill }) } : {}),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      setNotice(bill ? "Delivery and vendor bill recorded." : "Delivery recorded.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record the delivery.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function sendVendor(id: string) {
    if (lock.current || !shopId) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/reorders/${encodeURIComponent(id)}/notify-vendor`, { method: "POST" });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      const root = asRecord(data);
      const vendorNotify = root ? asRecord(root.vendor_notify) : null;
      setNotice(`PO sent on ${String(vendorNotify?.channel ?? "channel")}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not message the vendor.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function saveChannel(next: string, telegramChatId: string) {
    if (lock.current || !shopId) throw new Error("Owner desk is busy.");
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/channels", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop_id: shopId, channel: next, telegram_chat_id: telegramChatId }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      setChannel(mapChannel(data));
      setNotice("Channel saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the channel.");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function probeChannel() {
    if (lock.current || !shopId) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/channels/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop_id: shopId }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      setNotice("Connection check succeeded.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection check failed.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function notifyChannel() {
    if (lock.current || !shopId) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/channels/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop_id: shopId }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      setNotice("Latest owner note sent.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the note.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const unlocked = auth === "open";
  const [assistantTurns, setAssistantTurns] = useState<AssistantTurn[]>([]);
  const [assistantPending, setAssistantPending] = useState<AssistantPendingAction | null>(null);
  const [assistantRecovery, setAssistantRecovery] = useState<AssistantRecovery | null>(null);
  const [assistantSession, setAssistantSession] = useState<{
    last_sku: string | null;
    last_vendor_id: string | null;
    last_vendor_name: string | null;
  }>({ last_sku: null, last_vendor_id: null, last_vendor_name: null });

  const assistantSessionHint = [
    assistantSession.last_sku ? `Last SKU ${assistantSession.last_sku}` : null,
    assistantSession.last_vendor_name ? `Last vendor ${assistantSession.last_vendor_name}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const deskReady = auth === "open" && !loading && Boolean(shopId);
  const ownerChats = useOwnerChats(shopId, assistantTurns);

  function resetAssistantThread() {
    setAssistantTurns([]);
    setAssistantPending(null);
    setAssistantRecovery(null);
    setAssistantSession({ last_sku: null, last_vendor_id: null, last_vendor_name: null });
  }

  function newOwnerChat() {
    ownerChats.startNew();
    resetAssistantThread();
    setChatView("chat");
    setNavMobileOpen(false);
  }

  function openOwnerChat(id: string) {
    const restored = ownerChats.open(id);
    if (!restored) return;
    setAssistantTurns(restored as AssistantTurn[]);
    setAssistantPending(null);
    setAssistantRecovery(null);
    setAssistantSession({ last_sku: null, last_vendor_id: null, last_vendor_name: null });
    setChatView("chat");
    setNavMobileOpen(false);
  }

  function deleteOwnerChat(id: string) {
    if (ownerChats.remove(id)) resetAssistantThread();
  }

  function startChatWith(prompt: string) {
    newOwnerChat();
    setStartPrompt(prompt);
  }

  // Runs once the reset above has rendered, so the new chat carries no old history.
  useEffect(() => {
    if (!startPrompt || assistantTurns.length > 0 || assistantPending || busy || !shopId) return;
    const prompt = startPrompt;
    setStartPrompt(null);
    void sendAssistant(prompt, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startPrompt, assistantTurns.length, assistantPending, busy, shopId]);
  const activeArea = areaIdForTab(tab);

  const commandItems: CommandItem[] = [];
  if (deskReady) {
    for (const area of OWNER_AREAS) {
      for (const item of area.tabs) {
        commandItems.push({
          id: `tab-${item.value}`,
          label: item.value === "catalogue" ? "Catalogue AI" : item.label,
          hint: item.value === tab ? "Current" : area.label,
          group: "Desk",
          keywords: [item.value, item.icon, area.id, area.label, "tab", "section"],
          disabled: item.value === tab,
          action: () => jumpTab(item.value),
        });
      }
    }

    commandItems.push(
      {
        id: "action-check-shelf",
        label: "Check shelf",
        hint: "Run alerts",
        group: "Actions",
        keywords: ["restock", "reorder", "scan"],
        disabled: busy,
        action: () => void checkShelf(),
      },
      {
        id: "action-open-ai",
        label: "Open Catalogue AI",
        hint: "Assistant",
        group: "Actions",
        keywords: ["ai", "vision", "catalogue", "assistant"],
        action: () => jumpTab("catalogue"),
      },
      {
        id: "action-unmatched-phrases",
        label: "Phrases we could not match",
        hint: "Customer words with no product",
        group: "Desk",
        keywords: ["phrases", "unmatched", "could not match", "not matched", "aliases", "alias", "save alias", "no match"],
        disabled: tab === "phrases",
        action: () => jumpTab("phrases"),
      },
      {
        id: "action-refresh",
        label: "Refresh desk",
        hint: "Reload",
        group: "Actions",
        keywords: ["reload", "sync"],
        disabled: busy || loading,
        action: () => void load(),
      },
    );

    for (const alert of alerts) {
      commandItems.push({
        id: `restock-${alert.sku}`,
        label: `Restock ${alert.name}`,
        hint: alert.sku,
        group: "Restock",
        keywords: [alert.sku, alert.reason, "stock", "alert", "low"],
        disabled: busy,
        action: () => {
          jumpTab("stock");
          void restockAlert(alert.sku);
        },
      });
    }

    for (const product of products) {
      const sku = typeof product.sku === "string" ? product.sku : "";
      const name = typeof product.name === "string" ? product.name : sku;
      if (!sku) continue;
      commandItems.push({
        id: `sku-${sku}`,
        label: name,
        hint: sku,
        group: "SKUs",
        keywords: [sku, "product", "stock", "catalogue"],
        action: () => jumpTab("stock"),
      });
    }
  }

  const assistantPanelProps: ComponentProps<typeof CatalogueAssistantPanel> = {
    busy,
    liveStatus,
    deskLoading: loading,
    canCheckShelf: Boolean(shopId),
    turns: assistantTurns,
    pendingAction: assistantPending,
    recovery: assistantRecovery,
    sessionHint: assistantSessionHint || null,
    onSend: sendAssistant,
    onRefresh: () => void load(),
    onCheckShelf: () => void checkShelf(),
    onConfirm: confirmAssistantPending,
    onCancelPending: cancelAssistantPending,
    onRetryRecovery: retryAssistantRecovery,
    onRunAction: async (action, label) => {
      await postAssistant({ confirmAction: action, historyText: label });
    },
    onNewChat: newOwnerChat,
  };
  const chatMode = mode === "chat";
  const chatFocus = chatMode ? chatView === "chat" : tab === "catalogue";
  const navBadges = navBadgesFromCounts(counts);

  return (
    <div className={`bk-app owner-desk${dark ? " dark" : ""}`}>
      <div className={`bk-shell od-shell${deskReady ? "" : " od-shell-gated"}`}>
        <CommandPalette
          open={commandOpen}
          onOpenChange={setCommandOpen}
          items={commandItems}
          enabled={deskReady}
          placeholder="Search desk, SKUs, restock…"
          title="Search"
          variant="overlay"
        />
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="notice od-notice-row" role="status">
            <span>{notice}</span>
            {undoAdjust ? (
              <button
                type="button"
                className="od-undo-btn"
                disabled={busy}
                onClick={() => void adjustStock(undoAdjust.sku, undoAdjust.previous, { silentUndo: true })}
              >
                Undo adjust
              </button>
            ) : null}
          </p>
        ) : null}
        {auth === "checking" ? (
          <p className="empty od-next-step">Checking access… Unlock with your Owner PIN next.</p>
        ) : null}
        {auth === "missing_pin" ? (
          <p className="empty od-next-step">
            Set OWNER_PIN on the server, then refresh to unlock this desk.
          </p>
        ) : null}
        {auth === "locked" ? (
          <main className="stack">
            <header className="bk-counter-auth-bar">
              <a className="bk-counter-auth-brand" href="/">
                <span className="bk-brand-mark" aria-hidden="true" />
                BaatKhata
              </a>
              <nav className="bk-counter-auth-links" aria-label="Owner links">
                <a href="/">Home</a>
                <a href="/counter">Counter</a>
                <a href="/settings">Settings</a>
              </nav>
            </header>
            <div className="bk-hero od-hero od-lock-hero">
              <div>
                <h1>Owner desk</h1>
                <p>Calm daylight workspace for stockouts, shelf drafts, vendors, and live counter orders.</p>
              </div>
            </div>
            <form className="bk-card bk-auth od-card od-lock" onSubmit={(event) => void submitPin(event)}>
              <h2>Owner PIN</h2>
              <p className="hint">Unlock the desk. The counter stays on customer login.</p>
              <input
                type="text"
                name="username"
                autoComplete="username"
                defaultValue="owner"
                tabIndex={-1}
                aria-hidden="true"
                readOnly
                hidden
              />
              <label>
                PIN
                <input
                  type="password"
                  name="pin"
                  autoComplete="current-password"
                  inputMode="numeric"
                  value={pin}
                  onChange={(event) => setPin(event.target.value)}
                  disabled={busy}
                  required
                />
              </label>
              <button type="submit" className="bk-btn bk-btn-primary od-pill od-pill-primary" disabled={busy || !pin.trim()}>
                {busy ? "Unlocking…" : "Unlock desk"}
              </button>
            </form>
          </main>
        ) : null}
        {auth === "open" && loading ? (
          <p className="empty od-next-step">Loading the desk… Stock, orders, and channels appear next.</p>
        ) : null}
        {deskReady ? (
          <Tabs
            className={`od-tabs od-desk-layout${navCollapsed ? " od-nav-hidden" : ""}${navMobileOpen ? " od-nav-open" : ""}${chatFocus ? " od-catalogue-focus" : ""}${chatMode ? " od-chat-mode" : ""}`}
            style={navWidth != null ? ({ "--od-nav-user": `${navWidth}px` } as CSSProperties) : undefined}
            orientation="vertical"
            value={tab}
            onValueChange={jumpTab}
            data-area={activeArea}
            data-catalogue-open={chatFocus ? "true" : "false"}
            data-mode={mode}
          >
            {navMobileOpen ? (
              <button
                type="button"
                className="od-nav-backdrop"
                aria-label="Close desk menu"
                onClick={() => setNavMobileOpen(false)}
              />
            ) : null}
            <aside
              id="owner-desk-nav"
              className="od-sidenav"
              data-collapsed="false"
              data-hidden={navCollapsed ? "true" : "false"}
              data-open={navMobileOpen ? "true" : "false"}
              data-catalogue-focus={chatFocus ? "true" : "false"}
              data-mode={mode}
              aria-label={chatMode ? "Owner AI chat" : "Owner desk areas"}
            >
              <div className="od-sidenav-head">
                <div className="od-sidenav-brand">
                  <span className="od-sidenav-mark" aria-hidden="true" />
                  <p className="od-sidenav-title">{shopName ?? "Desk"}</p>
                </div>
                <div className="od-sidenav-controls">
                  <button
                    type="button"
                    className="od-nav-collapse"
                    aria-label="Hide side nav"
                    title="Hide desk"
                    onClick={toggleNavCollapsed}
                  >
                    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
                      <rect x="2.25" y="3" width="11.5" height="10" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.35" />
                      <path d="M10.25 3v10" fill="none" stroke="currentColor" strokeWidth="1.35" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="od-nav-close"
                    aria-label="Close desk menu"
                    onClick={() => setNavMobileOpen(false)}
                  >
                    <span aria-hidden="true">
                      <CloseIcon size={14} />
                    </span>
                  </button>
                </div>
              </div>
              <button
                type="button"
                className="od-nav-search-tab"
                aria-label="Search desk"
                onClick={() => setCommandOpen(true)}
              >
                <span className="od-nav-search-label">Search</span>
                <kbd className="bk-cmdk-kbd">Ctrl K</kbd>
              </button>
              <ModeToggleRow mode={mode} onChange={changeMode} dark={dark} onToggleTheme={() => setDark((prev) => toggleBkTheme(prev))} />
              {chatMode ? (
                <ChatSidebarNav
                  view={chatView}
                  busy={busy}
                  chats={ownerChats.chats}
                  chatsLoaded={ownerChats.loaded}
                  activeChatId={ownerChats.activeId}
                  canNewChat={!busy}
                  onView={(view) => {
                    setChatView(view);
                    setNavMobileOpen(false);
                  }}
                  onNewChat={newOwnerChat}
                  onOpenChat={openOwnerChat}
                  onDeleteChat={deleteOwnerChat}
                />
              ) : null}
              {!chatMode ? (
              <TabsList className="od-sidenav-list" variant="line">
                {OWNER_AREAS.map((area) => (
                  <div key={area.id} className="od-nav-area" data-area={area.id} data-active={activeArea === area.id ? "true" : "false"}>
                    {area.id !== "overview" ? (
                      <p className="od-nav-area-label" title={area.label}>
                        <span className="od-nav-label">{area.label}</span>
                      </p>
                    ) : null}
                    {area.tabs.map((item) => (
                      <TabsTrigger key={item.value} value={item.value} title={`${area.label}: ${item.label}`}>
                        <span className="od-nav-mark" aria-hidden="true">
                          <OwnerNavIcon name={item.icon} />
                        </span>
                        <span className="od-nav-label">{item.label}</span>
                        {badgeLabel(navBadges[item.value] ?? 0) ? (
                          <span
                            className="od-nav-badge"
                            aria-label={
                              item.value === "udhaar"
                                ? `${navBadges[item.value]} customers owe money`
                                : item.value === "payables"
                                  ? `${navBadges[item.value]} vendors to pay`
                                  : `${navBadges[item.value]} need attention`
                            }
                          >
                            {badgeLabel(navBadges[item.value] ?? 0)}
                          </span>
                        ) : null}
                      </TabsTrigger>
                    ))}
                  </div>
                ))}
              </TabsList>
              ) : null}
              <div className="od-sidenav-foot">
                <a href="/settings" className="od-nav-settings od-nav-settings-rail" aria-label="Settings" title="Settings">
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
                  <span className="od-nav-label">Settings</span>
                </a>
                {!chatMode ? (
                  <p className="od-nav-hint od-nav-label">
                    <kbd>/</kbd> search · <kbd>n</kbd> new SKU · <kbd>Esc</kbd> close
                  </p>
                ) : null}
              </div>
              {!navCollapsed ? (
                <div
                  className="od-nav-resizer"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize sidebar. Arrow keys adjust, Home resets."
                  aria-valuemin={NAV_MIN_PX}
                  aria-valuemax={NAV_MAX_PX}
                  aria-valuenow={navWidth ?? undefined}
                  tabIndex={0}
                  onPointerDown={startNavResize}
                  onDoubleClick={() => saveNavWidth(null)}
                  onKeyDown={(event) => {
                    const base = navWidth ?? Math.min(Math.round(window.innerWidth * 0.25), 480);
                    if (event.key === "ArrowLeft") saveNavWidth(clampNav(base - 16));
                    else if (event.key === "ArrowRight") saveNavWidth(clampNav(base + 16));
                    else if (event.key === "Home") saveNavWidth(null);
                    else return;
                    event.preventDefault();
                  }}
                />
              ) : null}
            </aside>
            <main className="od-main stack">
              <div className="od-nav-reopen-row" data-nav-collapsed={navCollapsed ? "true" : "false"}>
                <button
                  type="button"
                  className="od-nav-reopen"
                  aria-label="Show desk menu"
                  title="Show desk"
                  onClick={() => {
                    const mobile = window.matchMedia("(max-width: 900px)").matches;
                    if (mobile) {
                      setNavMobileOpen(true);
                      return;
                    }
                    setNavCollapsed(false);
                    try {
                      window.localStorage.setItem("baatkhata-owner-nav", "expanded");
                    } catch {
                      /* ignore */
                    }
                  }}
                >
                  <span aria-hidden="true">&gt;&gt;</span>
                </button>
                {navCollapsed && !navMobileOpen ? <ModeToggleRow mode={mode} onChange={changeMode} dark={dark} onToggleTheme={() => setDark((prev) => toggleBkTheme(prev))} compact /> : null}
              </div>
              {chatMode ? (
                chatView === "chat" ? (
                  // Chat mode has New chat in the sidebar. Normal mode's Catalogue AI tab (below) has no sidebar entry.
                  <CatalogueAssistantPanel {...assistantPanelProps} onNewChat={undefined} />
                ) : (
                  <div className="od-chat-panel-wrap">
                    {chatView === "tools" ? <ToolsPanel busy={busy} onStart={startChatWith} /> : null}
                    {chatView === "context" ? (
                      <ContextPanel
                        info={{
                          shopId,
                          shopName,
                          language: ownerLanguage,
                          skuCount: products.length,
                          vendorCount: vendors.filter((vendor) => vendor.id).length,
                          stockAlerts: alerts.length,
                          upiMissing,
                          channelLabel:
                            channel?.channel === "whatsapp" ? "WhatsApp" : channel?.channel === "telegram" ? "Telegram" : "In the app only",
                          channelReady: channel
                            ? channel.channel === "whatsapp"
                              ? channel.whatsappConfigured
                              : channel.channel === "telegram"
                                ? channel.telegramConfigured
                                : true
                            : false,
                        }}
                      />
                    ) : null}
                    {chatView === "connectors" ? <ConnectorsPanel shopId={shopId} onOpenHealth={() => jumpTab("channels")} /> : null}
                    {chatView === "scheduled" ? (
                      <ScheduledPanel
                        shopId={shopId}
                        onEditInNormal={() => {
                          jumpTab("channels");
                        }}
                      />
                    ) : null}
                  </div>
                )
              ) : null}
              {!chatMode && tab !== "catalogue" ? (
                <div className="bk-hero od-hero">
                  <div>
                    <p className="od-area-eyebrow">{OWNER_AREAS.find((area) => area.id === activeArea)?.label ?? "Desk"}</p>
                    <h1>{tabTitle(tab)}</h1>
                    <p>{tabBlurb(tab)}</p>
                  </div>
                  <div className="bk-hero-actions od-hero-actions">
                    <button type="button" className="bk-btn od-pill" disabled={busy || loading} onClick={() => void load()}>
                      Refresh
                    </button>
                    <button
                      type="button"
                      className="bk-btn bk-btn-primary od-pill od-pill-primary"
                      disabled={busy || !shopId}
                      onClick={() => void checkShelf()}
                    >
                      {busy ? "Working…" : "Check shelf"}
                    </button>
                  </div>
                </div>
              ) : null}
              {!chatMode ? (
              <>
              <TabsContent value="overview" data-owner-panel="overview">
                <Overview
                  shopName={shopName}
                  orders={orders.filter((order) => order.id)}
                  alerts={alerts}
                  analytics={analytics}
                  vendors={vendors}
                  channel={channel}
                  productCount={products.length}
                  onJump={jumpTab}
                />
              </TabsContent>
              <TabsContent value="phrases" data-owner-panel="phrases">
                <UnmatchedPhrases shopId={shopId} />
              </TabsContent>
              <TabsContent value="orders" data-owner-panel="orders">
                <OrdersDesk shopId={shopId} upiMissing={upiMissing} loading={loading} onChanged={() => void load()} refreshKey={refreshKey} />
              </TabsContent>
              <TabsContent value="customers" data-owner-panel="customers">
                <CustomersPanel shopId={shopId} onJump={jumpTab} refreshKey={refreshKey} />
              </TabsContent>
              <TabsContent value="udhaar" data-owner-panel="udhaar">
                <UdhaarPanel shopId={shopId} refreshKey={refreshKey} onChanged={() => void load()} />
              </TabsContent>
              <TabsContent value="payables" data-owner-panel="payables">
                <VendorPayablesPanel shopId={shopId} refreshKey={refreshKey} onChanged={() => void load()} />
              </TabsContent>
              <TabsContent value="stock" data-owner-panel="stock">
                <StockPanel
                  products={products}
                  ledger={ledger.filter((row) => row.id)}
                  alerts={alerts}
                  vendors={vendors.filter((vendor) => vendor.id)}
                  busy={busy}
                  openSkuSignal={skuFormSignal}
                  onCreateSku={createSku}
                  onRestock={restockAlert}
                  onAdjustStock={adjustStock}
                  onJump={jumpTab}
                />
              </TabsContent>
              <TabsContent value="catalogue" data-owner-panel="catalogue">
                <CatalogueAssistantPanel {...assistantPanelProps} />
              </TabsContent>
              <TabsContent value="analytics" data-owner-panel="analytics">
                <AnalyticsPanel analytics={analytics} />
              </TabsContent>
              <TabsContent value="shelf" data-owner-panel="shelf">
                <ShelfPanel
                  drafts={drafts}
                  busy={busy}
                  onCheck={() => void checkShelf()}
                  onYes={(id) => decide(id, "confirm")}
                  onBulkApprove={(ids) => bulkApprove(ids)}
                  onNo={(id) => decide(id, "reject")}
                  onReceive={(id, bill) => receive(id, bill)}
                  onSendVendor={(id) => sendVendor(id)}
                />
              </TabsContent>
              <TabsContent value="vendors" data-owner-panel="vendors">
                <VendorsPanel
                  shopId={shopId}
                  refreshKey={refreshKey}
                  mapVendor={mapVendor}
                  products={products}
                  busy={busy}
                  onCreate={createVendor}
                  onSave={saveVendor}
                  onAssign={assignSku}
                />
              </TabsContent>
              <TabsContent value="messages" data-owner-panel="messages">
                <MessagesPanel messages={messages} ownerPhone={ownerPhone} hrefFor={channel?.whatsappConfigured ? whatsAppHref : () => null} />
              </TabsContent>
              <TabsContent value="autonomy" data-owner-panel="autonomy">
                <AutonomyPanel
                  vendors={vendors}
                  enabled={enabled}
                  supplierId={supplierId}
                  maxRupees={maxRupees}
                  minConfidence={minConfidence}
                  dailyCapRupees={dailyCapRupees}
                  skuRules={skuRules}
                  skuOptions={products.flatMap((row) =>
                    typeof row.sku === "string" ? [{ sku: row.sku, name: String(row.name ?? row.sku) }] : [],
                  )}
                  onDailyCap={setDailyCapRupees}
                  onSkuRules={setSkuRules}
                  busy={busy}
                  onEnabled={setEnabled}
                  onSupplier={setSupplierId}
                  onMax={setMaxRupees}
                  onMin={setMinConfidence}
                  onSubmit={(event) => saveAutonomy(event)}
                />
              </TabsContent>
              <TabsContent value="activity" data-owner-panel="activity">
                <ActivityPanel shopId={shopId} refreshKey={refreshKey} />
              </TabsContent>
              <TabsContent value="connectors" data-owner-panel="connectors">
                <ConnectorsPanel shopId={shopId} onOpenHealth={() => jumpTab("channels")} />
              </TabsContent>
              <TabsContent value="channels" data-owner-panel="channels">
                <ChannelsPanel channel={channel} upiMissing={upiMissing} busy={busy} onSave={saveChannel} onProbe={probeChannel} onNotify={notifyChannel} />
                <ShopUpiCard upiVpa={upiVpa} onSaved={() => void load()} />
                <TelegramBotsCard />
                <WhatsAppCard />
                <DailyBriefCard shopId={shopId} />
                <WarmupCard />
                <AiRoutingCard />
              </TabsContent>
              </>
              ) : null}
            </main>
          </Tabs>
        ) : null}
      </div>
    </div>
  );
}
