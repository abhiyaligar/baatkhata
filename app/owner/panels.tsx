"use client";

import { whatsappUiVisibility } from "../../lib/channels";
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { splitDownloadLinks } from "../../lib/owner-ai-download-links";
import { Pager, SortTh, useTableView } from "./table-view";
import { useServerPage } from "./use-server-page";
import { OwnerCharts } from "./OwnerCharts";
import { nextSort, sortRows, type SortState } from "../../lib/table-view";
import { approvableDraftIds, draftStatusLabel, draftTone, groupDraftsBySku } from "../../lib/shelf-drafts";
import { ReorderCard } from "../components/ReorderCard";
import { formatRupees, showValue } from "../components/OrderCard";
import { htmlLang } from "../../lib/languages";
import { composerState, shouldClearComposer, textAfterSend, type LiveStatus } from "../../lib/owner-ai-composer";
import { Badge } from "@/components/ui/badge";
import { filterCatalogue, stockStatus, type StockFilter } from "./catalogue-search";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { OWNER_AI_DEFAULT_FAVORITES, THREAD_CHIP_LIMIT, visibleFavorites, type OwnerAiFavorite } from "@/lib/owner-ai-favorites";
import { UPI_SETUP_WARNING } from "../../lib/shop-profile";
import { firstImageFile, formatVoiceTimer, pickVoiceMime, VOICE_MAX_MS, voiceErrorMessage, voiceFileName } from "./voice-recorder";
import { ArrowUpIcon, ChevronDownIcon, ImageIcon, MicIcon, RefreshIcon, SparkleIcon, StarIcon, TrendIcon } from "../components/icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  formatActivityAction,
  formatActivityDetail,
  isCatalogueActivity,
  isOpsAuditActivity,
  isTrustEmailActivity,
} from "../../lib/activity-format";

export { formatActivityAction, formatActivityDetail };

function EmptyNext({ title, next }: { title: string; next: string }) {
  return (
    <div className="empty od-next-step" role="status">
      <p className="od-empty-title">{title}</p>
      <p className="od-empty-next">{next}</p>
    </div>
  );
}

/** Vendor bill the owner chose to record with a delivery. Amounts in rupees as typed. */
export type DeliveryBillInput = { amount_rupees: string; bill_no: string; due_date: string };

export type DraftView = {
  key: string;
  id: string | null;
  sku: string;
  name: string | null;
  supplierName: string | null;
  explanation: string;
  confidence: unknown;
  suggestedQty: unknown;
  costPaise: unknown;
  status: string;
};

export type VendorProduct = { sku: string; name: string; onHand: number };
export type VendorView = {
  id: string;
  name: string;
  leadTimeDays: number;
  phone: string | null;
  email: string | null;
  notes: string | null;
  preferredChannel: string;
  telegramChatId: string | null;
  active: boolean;
  productCount: number;
  openDrafts: number;
  products: VendorProduct[];
};

export type VendorFields = {
  name: string;
  leadTimeDays: number;
  phone: string;
  email: string;
  notes: string;
  preferredChannel: string;
  telegramChatId: string;
  active?: boolean;
};

export type LedgerRow = { id: string; sku: string; name: string; delta: number; reason: string; createdAt: string };
export type ActivityRow = { id: string; actor: string; action: string; detail: string; createdAt: string };
export type ChannelView = {
  channel: string;
  telegramChatId: string | null;
  ownerPhone: string;
  whatsappConfigured: boolean;
  whatsappInboundReady: boolean;
  whatsappInboundGap: string | null;
  telegramConfigured: boolean;
  telegramInboundReady: boolean;
  telegramInboundGap: string | null;
  telegramWebhookUrl: string | null;
  emailConfigured: boolean;
  emailOnboardingFrom: boolean;
  emailGap: string | null;
  gap: string | null;
};

export type StockAlertView = {
  sku: string;
  name: string;
  onHand: number;
  daysCoverDisplay: string;
  horizonDays: number;
  reason: "out_of_stock" | "low_cover" | string;
  suggestedQty: number;
};

export type AnalyticsView = {
  paidHeld: { paidDisplay: string; paidCount: number; heldDisplay: string; heldCount: number } | null;
  topCustomers: Array<{ customerId: string; name: string; orderCount: number; valueDisplay: string }>;
  hourlySales: Array<{ hour: number; orderCount: number; valuePaise: number }>;
  margin: { display: string | null; percent: number | null; coveredShare: number; placeholderCostSkus: number; expensesDisplay: string; actualDisplay: string | null } | null;
  sales: {
    startDay: string;
    endDay: string;
    windowDays: number;
    unitsSold: number;
    observedSkuDays: number;
    orderCount: number;
    orderValueDisplay: string;
  } | null;
  daily: {
    day: string;
    unitsSold: number;
    orderCount: number;
    orderValueDisplay: string;
  } | null;
  topSkus: Array<{
    sku: string;
    name: string;
    weekQty: number;
    avgDaily: number;
    daysCoverDisplay: string;
    shouldReorder: boolean;
  }>;
  cover: Array<{
    sku: string;
    name: string;
    onHand: number;
    avgDaily: number;
    weekQty: number;
    daysCoverDisplay: string;
    horizonDays: number;
    shouldReorder: boolean;
    confidence: number;
  }>;
  alertCount: number;
};

const FORM_DIALOG_CLASS =
  "od-sheet max-h-[min(90dvh,44rem)] w-full overflow-y-auto rounded-none sm:max-w-md";

function emptyVendorFields(): VendorFields {
  return {
    name: "",
    leadTimeDays: 2,
    phone: "",
    email: "",
    notes: "",
    preferredChannel: "none",
    telegramChatId: "",
  };
}

function fieldsFromVendor(vendor: VendorView): VendorFields {
  return {
    name: vendor.name,
    leadTimeDays: vendor.leadTimeDays,
    phone: vendor.phone ?? "",
    email: vendor.email ?? "",
    notes: vendor.notes ?? "",
    preferredChannel: vendor.preferredChannel || "none",
    telegramChatId: vendor.telegramChatId ?? "",
  };
}

function ConfirmActionDialog({
  open,
  title,
  description,
  confirmLabel,
  busy,
  onOpenChange,
  onConfirm,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void | Promise<void>;
  children?: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={FORM_DIALOG_CLASS} showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button className="od-btn od-btn-primary"
            type="button"
            disabled={busy}
            onClick={() => {
              void Promise.resolve(onConfirm())
                .then(() => onOpenChange(false))
                .catch(() => undefined);
            }}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type SkuFormFields = {
  sku: string;
  name: string;
  aliases: string;
  unit: string;
  priceRupees: string;
  onHand: string;
  safetyDays: string;
  supplierId: string;
};

function emptySkuFields(): SkuFormFields {
  return {
    sku: "",
    name: "",
    aliases: "",
    unit: "pcs",
    priceRupees: "",
    onHand: "0",
    safetyDays: "3",
    supplierId: "",
  };
}

function alertSortValue(alert: StockAlertView, key: string): string | number | null {
  if (key === "sku") return alert.sku;
  if (key === "name") return alert.name;
  if (key === "onHand") return alert.onHand;
  if (key === "suggest") return alert.suggestedQty;
  if (key === "cover") {
    const n = Number(alert.daysCoverDisplay);
    return Number.isFinite(n) ? n : null;
  }
  if (key === "reason") return alert.reason;
  return null;
}

function productSortValue(product: Record<string, unknown>, key: string): string | number | null {
  if (key === "name") return String(product.name ?? "");
  if (key === "sku") return String(product.sku ?? "");
  if (key === "vendor") return String(product.supplier_name ?? "");
  const n = Number(key === "onHand" ? product.on_hand : key === "price" ? product.price_paise : product.safety_days);
  return Number.isFinite(n) ? n : null;
}

export function mapActivity(raw: Record<string, unknown>): ActivityRow {
  const detail = raw.detail;
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    actor: typeof raw.actor === "string" ? raw.actor : "",
    action: typeof raw.action === "string" ? raw.action : "",
    detail: detail && typeof detail === "object" ? JSON.stringify(detail) : String(detail ?? ""),
    createdAt: typeof raw.created_at === "string" ? raw.created_at : "",
  };
}

export function mapCustomer(raw: Record<string, unknown>): CustomerRow {
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    name: typeof raw.name === "string" ? raw.name : "",
    phone: typeof raw.phone === "string" ? raw.phone : null,
    email: typeof raw.email === "string" ? raw.email : null,
    createdAt: typeof raw.created_at === "string" ? raw.created_at : "",
    archived: raw.archived === true,
    duplicatePhone: raw.duplicate_phone === true,
    mergeInto:
      raw.merge_into && typeof raw.merge_into === "object" && typeof (raw.merge_into as { id?: unknown }).id === "string"
        ? {
            id: (raw.merge_into as { id: string }).id,
            name: typeof (raw.merge_into as { name?: unknown }).name === "string" ? (raw.merge_into as { name: string }).name : "",
          }
        : null,
  };
}

function activitySortValue(row: ActivityRow, key: string): string | number | null {
  if (key === "when") return row.createdAt ? new Date(row.createdAt).getTime() : null;
  if (key === "who") return row.actor;
  return formatActivityAction(row.action);
}

function customerSortValue(customer: CustomerRow, key: string): string | number | null {
  if (key === "name") return customer.name;
  if (key === "phone") return customer.phone;
  return customer.email;
}

export function StockPanel({
  products,
  alerts,
  vendors = [],
  busy,
  openSkuSignal = 0,
  onCreateSku,
  onRestock,
  onAdjustStock,
  onJump,
}: {
  products: Record<string, unknown>[];
  /** Kept for callers; ledger lives on Activity now. */
  ledger?: LedgerRow[];
  alerts: StockAlertView[];
  vendors?: VendorView[];
  busy: boolean;
  openSkuSignal?: number;
  onCreateSku: (fields: SkuFormFields) => Promise<void>;
  onRestock: (sku: string) => Promise<void>;
  onAdjustStock: (sku: string, onHand: number) => Promise<void>;
  onJump?: (tab: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<SkuFormFields>(emptySkuFields());
  const [adjustSku, setAdjustSku] = useState<string | null>(null);
  const [adjustQty, setAdjustQty] = useState("");
  const [query, setQuery] = useState("");
  const [alertFilter, setAlertFilter] = useState<"all" | "out_of_stock" | "low_cover">("all");
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");
  const lastSkuSignal = useRef(0);

  useEffect(() => {
    if (!openSkuSignal || openSkuSignal === lastSkuSignal.current) return;
    lastSkuSignal.current = openSkuSignal;
    setFields(emptySkuFields());
    setOpen(true);
  }, [openSkuSignal]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    await onCreateSku(fields);
    setFields(emptySkuFields());
    setOpen(false);
  }

  const adjustingProduct =
    products.find((row) => String(row.sku ?? "") === adjustSku) ??
    alerts.find((alert) => alert.sku === adjustSku) ??
    null;

  const filteredAlerts = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return alerts.filter((alert) => {
      if (alertFilter !== "all" && alert.reason !== alertFilter) return false;
      if (!needle) return true;
      return `${alert.sku} ${alert.name}`.toLowerCase().includes(needle);
    });
  }, [alerts, alertFilter, query]);

  const alertReasons = useMemo(() => new Map(alerts.map((alert) => [alert.sku, alert.reason as string])), [alerts]);

  const filteredProducts = useMemo(() => {
    return filterCatalogue(products, query, stockFilter, alertReasons);
  }, [products, query, stockFilter, alertReasons]);

  const alertView = useTableView(filteredAlerts, alertSortValue);
  const productView = useTableView(filteredProducts, productSortValue);

  function openAdjust(sku: string, onHand: number) {
    setAdjustSku(sku);
    setAdjustQty(String(onHand));
  }

  return (
    <div className="grid gap-4">
      <div className="od-sticky-filters od-filters-static" role="search">
        <label className="od-filter-field">
          <span>Catalogue search</span>
          <input
            type="search"
            data-owner-search
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="SKU, name, alias, or vendor, press /"
            aria-label="Search catalogue and alerts"
          />
        </label>
        <label className="od-filter-field od-filter-compact">
          <span>Stock</span>
          <select
            value={stockFilter}
            onChange={(event) => setStockFilter(event.target.value as StockFilter)}
            aria-label="Filter catalogue by stock"
          >
            <option value="all">All stock</option>
            <option value="in_stock">In stock</option>
            <option value="low">Low</option>
            <option value="out">Out of stock</option>
          </select>
        </label>
        {query || stockFilter !== "all" ? (
          <button
            type="button"
            className="od-row-btn"
            onClick={() => {
              setQuery("");
              setStockFilter("all");
            }}
          >
            Clear
          </button>
        ) : null}
        <label className="od-filter-field od-filter-compact">
          <span>Alerts</span>
          <select
            value={alertFilter}
            onChange={(event) => setAlertFilter(event.target.value as typeof alertFilter)}
            aria-label="Filter alerts"
          >
            <option value="all">All alerts</option>
            <option value="out_of_stock">Out of stock</option>
            <option value="low_cover">Low cover</option>
          </select>
        </label>
        <button
          type="button"
          className="bk-btn bk-btn-primary od-pill od-pill-primary"
          disabled={busy}
          onClick={() => {
            setFields(emptySkuFields());
            setOpen(true);
          }}
        >
          + Add SKU
        </button>
      </div>

      <section className="panel od-stock-alerts" aria-labelledby="stock-alerts-heading">
        <div className="od-section-head">
          <div>
            <h2 id="stock-alerts-heading">Stock alerts</h2>
            <p className="hint">Restock runs inline. Adjust opens a sheet — Undo appears in the notice after save.</p>
          </div>
        </div>
        {alerts.length === 0 ? (
          <EmptyNext title="No stock alerts" next="Shelf is clear — Check shelf after sales, or Add first SKU above." />
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            <Card size="sm" className="od-alert-kpi">
              <CardHeader>
                <CardDescription>Open alerts</CardDescription>
                <CardTitle>{alerts.length}</CardTitle>
              </CardHeader>
            </Card>
            <Card size="sm" className="od-alert-kpi od-alert-kpi-danger">
              <CardHeader>
                <CardDescription>Out of stock</CardDescription>
                <CardTitle>{alerts.filter((alert) => alert.reason === "out_of_stock").length}</CardTitle>
              </CardHeader>
            </Card>
            <Card size="sm" className="od-alert-kpi od-alert-kpi-warn">
              <CardHeader>
                <CardDescription>Low cover</CardDescription>
                <CardTitle>{alerts.filter((alert) => alert.reason === "low_cover").length}</CardTitle>
              </CardHeader>
            </Card>
          </div>
        )}
        {alerts.length > 0 && filteredAlerts.length === 0 ? (
          <EmptyNext title="No alerts match" next="Clear search or switch the Alerts filter." />
        ) : null}
        {filteredAlerts.length > 0 ? (
          <div className="table-wrap od-dense-table" style={{ marginTop: "0.75rem" }}>
            <table>
              <thead>
                <tr>
                  <SortTh label="SKU" sortKey="sku" sort={alertView.sort} onSort={alertView.toggleSort} />
                  <SortTh label="Name" sortKey="name" sort={alertView.sort} onSort={alertView.toggleSort} />
                  <SortTh label="On hand" sortKey="onHand" sort={alertView.sort} onSort={alertView.toggleSort} />
                  <SortTh label="Suggest" sortKey="suggest" sort={alertView.sort} onSort={alertView.toggleSort} />
                  <SortTh label="Cover" sortKey="cover" sort={alertView.sort} onSort={alertView.toggleSort} />
                  <th scope="col">Gap</th>
                  <SortTh label="Reason" sortKey="reason" sort={alertView.sort} onSort={alertView.toggleSort} />
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {alertView.page.rows.map((alert) => {
                  const coverNum = Number(alert.daysCoverDisplay);
                  const gap =
                    alert.reason === "out_of_stock"
                      ? "Empty"
                      : Number.isFinite(coverNum)
                        ? `${Math.max(0, Math.round((alert.horizonDays - coverNum) * 100) / 100)}d short`
                        : "Below horizon";
                  return (
                    <tr
                      key={alert.sku}
                      className={alert.reason === "out_of_stock" ? "od-alert-row-critical" : "od-alert-row-warn"}
                    >
                      <td data-label="SKU">{alert.sku}</td>
                      <td data-label="Name">{alert.name}</td>
                      <td data-label="On hand">{alert.onHand}</td>
                      <td data-label="Suggest">{alert.suggestedQty > 0 ? alert.suggestedQty : "—"}</td>
                      <td data-label="Cover">{alert.daysCoverDisplay}</td>
                      <td data-label="Gap">{gap}</td>
                      <td data-label="Reason">
                        <Badge variant={alert.reason === "out_of_stock" ? "destructive" : "secondary"}>
                          {alert.reason === "out_of_stock" ? "Out of stock" : "Low cover"}
                        </Badge>
                      </td>
                      <td data-label="Actions">
                        <div className="od-row-actions">
                          <button
                            type="button"
                            className="od-row-btn od-row-btn-primary"
                            disabled={busy}
                            title="Restock now (inline)"
                            onClick={() => void onRestock(alert.sku)}
                          >
                            Restock
                          </button>
                          <button
                            type="button"
                            className="od-row-btn"
                            disabled={busy}
                            onClick={() => openAdjust(alert.sku, alert.onHand)}
                          >
                            Adjust
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager page={alertView.page} onPage={alertView.setPage} pageSize={alertView.pageSize} onPageSize={alertView.setPageSize} />
          </div>
        ) : null}
        <Dialog
          open={Boolean(adjustSku)}
          onOpenChange={(next) => {
            if (!next && !busy) setAdjustSku(null);
          }}
        >
          <DialogContent className={FORM_DIALOG_CLASS} showCloseButton={!busy}>
            <DialogHeader>
              <DialogTitle>{adjustSku ? `Adjust ${adjustSku}` : "Adjust stock"}</DialogTitle>
              <DialogDescription>
                Sets on-hand and writes an owner_adjust ledger row. After save, use Undo adjust in the notice if you
                misfired.
              </DialogDescription>
            </DialogHeader>
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!adjustSku) return;
                const next = Number(adjustQty);
                if (!Number.isFinite(next) || next < 0) return;
                void onAdjustStock(adjustSku, next)
                  .then(() => setAdjustSku(null))
                  .catch(() => undefined);
              }}
            >
              <label>
                On hand
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={adjustQty}
                  disabled={busy}
                  onChange={(event) => setAdjustQty(event.target.value)}
                />
              </label>
              <p className="hint">
                Current:{" "}
                {adjustingProduct && "onHand" in adjustingProduct
                  ? String(adjustingProduct.onHand)
                  : adjustingProduct
                    ? String(showValue((adjustingProduct as Record<string, unknown>).on_hand))
                    : "—"}
              </p>
              <DialogFooter>
                <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => setAdjustSku(null)}>
                  Cancel
                </button>
                <button className="od-btn od-btn-primary" type="submit" disabled={busy}>
                  {busy ? "Saving…" : "Save stock"}
                </button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </section>
      <section className="panel" aria-labelledby="stock-heading">
        <div className="od-section-head">
          <div>
            <h2 id="stock-heading">Catalogue</h2>
            <p className="hint">
              {filteredProducts.length} of {products.length} SKUs. Press <kbd>n</kbd> for Add SKU, or switch to Chat for photos and bulk import.
            </p>
          </div>
        </div>
        {products.length === 0 ? (
          <EmptyNext title="No products yet" next="Add first SKU — or switch to Chat and send a pack photo." />
        ) : filteredProducts.length === 0 ? (
          <EmptyNext title="No SKUs match" next="Clear the catalogue search above." />
        ) : (
          <div className="table-wrap od-dense-table">
            <table>
              <thead>
                <tr>
                  <SortTh label="Name" sortKey="name" sort={productView.sort} onSort={productView.toggleSort} />
                  <SortTh label="SKU" sortKey="sku" sort={productView.sort} onSort={productView.toggleSort} />
                  <SortTh label="Vendor" sortKey="vendor" sort={productView.sort} onSort={productView.toggleSort} />
                  <SortTh label="On hand" sortKey="onHand" sort={productView.sort} onSort={productView.toggleSort} />
                  <th scope="col">Status</th>
                  <th scope="col">Unit</th>
                  <SortTh label="Price" sortKey="price" sort={productView.sort} onSort={productView.toggleSort} />
                  <SortTh label="Safety" sortKey="safety" sort={productView.sort} onSort={productView.toggleSort} />
                  <th scope="col">Aliases</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {productView.page.rows.map((product, index) => {
                  const sku = String(product.sku ?? "");
                  return (
                    <tr key={`${sku || "sku"}-${index}`}>
                      <td data-label="Name">{showValue(product.name)}</td>
                      <td data-label="SKU">{showValue(product.sku)}</td>
                      <td data-label="Vendor">{showValue(product.supplier_name)}</td>
                      <td data-label="On hand">{showValue(product.on_hand)}</td>
                      <td data-label="Status">
                        {(() => {
                          const status = stockStatus(product, alertReasons);
                          return (
                            <Badge variant={status === "out" ? "destructive" : "secondary"}>
                              {status === "out" ? "Out of stock" : status === "low" ? "Low" : "In stock"}
                            </Badge>
                          );
                        })()}
                      </td>
                      <td data-label="Unit">{showValue(product.unit)}</td>
                      <td data-label="Price">{formatRupees(product.price_paise)}</td>
                      <td data-label="Safety">{showValue(product.safety_days)}</td>
                      <td data-label="Aliases" title={Array.isArray(product.aliases) ? product.aliases.join(", ") : undefined}>
                        {Array.isArray(product.aliases) && product.aliases.length > 0
                          ? product.aliases.slice(0, 3).join(", ") + (product.aliases.length > 3 ? ` +${product.aliases.length - 3}` : "")
                          : "-"}
                      </td>
                      <td data-label="Actions">
                        <div className="od-row-actions">
                          <button
                            type="button"
                            className="od-row-btn"
                            disabled={busy || !sku}
                            onClick={() => openAdjust(sku, Number(product.on_hand ?? 0))}
                          >
                            Adjust
                          </button>
                          <button
                            type="button"
                            className="od-row-btn"
                            disabled={!onJump}
                            onClick={() => onJump?.("vendors")}
                          >
                            Vendor
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager page={productView.page} onPage={productView.setPage} pageSize={productView.pageSize} onPageSize={productView.setPageSize} />
          </div>
        )}
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className={FORM_DIALOG_CLASS}>
            <DialogHeader>
              <DialogTitle>Add SKU</DialogTitle>
              <DialogDescription>Creates a catalogue row, embeds aliases, and seeds on-hand stock.</DialogDescription>
            </DialogHeader>
            <form className="grid gap-3" onSubmit={(event) => void submit(event)}>
              <label>
                SKU code
                <input
                  required
                  value={fields.sku}
                  disabled={busy}
                  onChange={(event) => setFields((prev) => ({ ...prev, sku: event.target.value }))}
                />
              </label>
              <label>
                Name
                <input
                  required
                  value={fields.name}
                  disabled={busy}
                  onChange={(event) => setFields((prev) => ({ ...prev, name: event.target.value }))}
                />
              </label>
              <label>
                Aliases (comma-separated)
                <input
                  value={fields.aliases}
                  disabled={busy}
                  placeholder="colgate lal, लाल कोलगेट"
                  onChange={(event) => setFields((prev) => ({ ...prev, aliases: event.target.value }))}
                />
              </label>
              <label>
                Unit
                <input
                  value={fields.unit}
                  disabled={busy}
                  onChange={(event) => setFields((prev) => ({ ...prev, unit: event.target.value }))}
                />
              </label>
              <label>
                Price (₹)
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={fields.priceRupees}
                  disabled={busy}
                  onChange={(event) => setFields((prev) => ({ ...prev, priceRupees: event.target.value }))}
                />
              </label>
              <label>
                On hand
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={fields.onHand}
                  disabled={busy}
                  onChange={(event) => setFields((prev) => ({ ...prev, onHand: event.target.value }))}
                />
              </label>
              <label>
                Safety days
                <input
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  value={fields.safetyDays}
                  disabled={busy}
                  onChange={(event) => setFields((prev) => ({ ...prev, safetyDays: event.target.value }))}
                />
              </label>
              <label>
                Vendor
                <select
                  value={fields.supplierId}
                  disabled={busy}
                  onChange={(event) => setFields((prev) => ({ ...prev, supplierId: event.target.value }))}
                >
                  <option value="">Default vendor</option>
                  {vendors.map((vendor) => (
                    <option key={vendor.id} value={vendor.id}>
                      {vendor.name}
                    </option>
                  ))}
                </select>
              </label>
              <DialogFooter>
                <button type="button" className="bk-btn" disabled={busy} onClick={() => setOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="bk-btn bk-btn-primary" disabled={busy}>
                  {busy ? "Saving…" : "Create SKU"}
                </button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </section>
    </div>
  );
}

export function ShelfPanel({
  drafts,
  busy,
  onCheck,
  onYes,
  onBulkApprove,
  onNo,
  onReceive,
  onSendVendor,
}: {
  drafts: DraftView[];
  busy: boolean;
  onCheck: () => void;
  onYes: (id: string) => Promise<void> | void;
  onBulkApprove: (ids: string[]) => Promise<void> | void;
  onNo: (id: string) => Promise<void> | void;
  onReceive: (id: string, bill?: DeliveryBillInput) => Promise<void> | void;
  onSendVendor: (id: string) => Promise<void> | void;
}) {
  const [confirm, setConfirm] = useState<null | {
    id: string;
    kind: "yes" | "no" | "receive" | "send" | "bulk";
  }>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Optional vendor bill step of the Mark delivered dialog. Off by default: a bill is never created on its own.
  const [recordBill, setRecordBill] = useState(false);
  const [billAmount, setBillAmount] = useState("");
  const [billNo, setBillNo] = useState("");
  const [billDue, setBillDue] = useState("");
  const groups = useMemo(() => groupDraftsBySku(drafts), [drafts]);
  const pendingIds = useMemo(() => approvableDraftIds(drafts), [drafts]);
  // Drop selections that are no longer pending (approved, rejected or reloaded away).
  const activeSelected = useMemo(() => new Set(approvableDraftIds(drafts, selected)), [drafts, selected]);

  const confirmCopy: Record<"yes" | "no" | "receive" | "send" | "bulk", { title: string; description: string; label: string }> = {
    yes: {
      title: "Confirm this reorder?",
      description: "Yes confirms the purchase and, when the vendor has Telegram or email set, drafts a PO there (soft-fail if secrets are unset).",
      label: "Yes, confirm",
    },
    no: {
      title: "Reject this reorder?",
      description: "No discards this draft. You can run Check shelf again later.",
      label: "Reject draft",
    },
    receive: {
      title: "Mark delivered?",
      description: "This records stock from the delivery. It does not invent a supplier API.",
      label: "Mark delivered",
    },
    bulk: {
      title: `Approve ${activeSelected.size} draft${activeSelected.size === 1 ? "" : "s"}?`,
      description: "Confirms each selected draft the same way as Yes, confirm, and drafts a PO to each vendor when a channel is set.",
      label: "Approve selected",
    },
    send: {
      title: "Send PO to vendor?",
      description: "Retries the Telegram or email purchase-order draft for this confirmed purchase.",
      label: "Send to vendor",
    },
  };

  return (
    <section className="od-shelf-section" aria-labelledby="drafts-heading" aria-busy={busy}>
      <div className="od-section-head">
        <div>
          <h2 id="drafts-heading">Reorder drafts ({drafts.length})</h2>
          <p className="hint">Send confirmed drafts to your vendor or mark delivered to update stock on hand.</p>
        </div>
      </div>
      {drafts.length === 0 ? (
        <div className="panel">
          <EmptyNext title="No reorder drafts" next="Run Check shelf after low-cover sales, or Restock from Alerts & SKUs." />
          <div className="row-actions" style={{ marginTop: "0.75rem" }}>
            <button type="button" className="bk-btn bk-btn-primary" disabled={busy} onClick={onCheck}>
              Check shelf
            </button>
          </div>
        </div>
      ) : (
        <>
          {pendingIds.length > 0 ? (
            <div className="od-bulk-bar" role="group" aria-label="Bulk approve">
              <span>
                {activeSelected.size > 0 ? `${activeSelected.size} selected` : `${pendingIds.length} waiting for you`}
              </span>
              <button
                type="button"
                className="bk-btn od-pill"
                disabled={busy}
                onClick={() => setSelected(new Set(pendingIds))}
              >
                Select all pending
              </button>
              {activeSelected.size > 0 ? (
                <button type="button" className="bk-btn od-pill" disabled={busy} onClick={() => setSelected(new Set())}>
                  Clear
                </button>
              ) : null}
              <button
                type="button"
                className="bk-btn bk-btn-primary"
                disabled={busy || activeSelected.size === 0}
                onClick={() => setConfirm({ id: "", kind: "bulk" })}
              >
                Approve selected
              </button>
            </div>
          ) : null}
          <div className="od-draft-groups">
            {groups.map((group) => (
              <section key={group.sku} className="od-draft-group" aria-label={`Drafts for ${group.sku}`}>
                <header className="od-draft-group-head">
                  <h3>{group.sku}</h3>
                  <span className="od-draft-count">
                    {group.drafts.length} draft{group.drafts.length === 1 ? "" : "s"}
                  </span>
                  {group.drafts.map((draft, index) => (
                    <span
                      key={`${draft.key}-chip-${index}`}
                      className="od-status-chip"
                      data-tone={draftTone(draft.status)}
                    >
                      {draftStatusLabel(draft.status)}
                    </span>
                  ))}
                </header>
                <div className="reorder-list">
                  {group.drafts.map((draft, index) => (
                    <div key={`${draft.key}-${index}`} className="od-draft-row">
                      {draft.id && draftTone(draft.status) === "pending" ? (
                        <label className="od-draft-select">
                          <input
                            type="checkbox"
                            checked={activeSelected.has(draft.id)}
                            disabled={busy}
                            onChange={(event) => {
                              const id = draft.id as string;
                              setSelected((prev) => {
                                const next = new Set(prev);
                                if (event.target.checked) next.add(id);
                                else next.delete(id);
                                return next;
                              });
                            }}
                          />
                          <span>Select for bulk approve</span>
                        </label>
                      ) : null}
                      <ReorderCard
                        id={draft.id}
                        sku={draft.sku}
                        name={draft.name}
                        supplierName={draft.supplierName}
                        explanation={draft.explanation}
                        confidence={draft.confidence}
                        suggestedQty={draft.suggestedQty}
                        costPaise={draft.costPaise}
                        status={draft.status}
                        disabled={busy}
                        onYes={(id) => setConfirm({ id, kind: "yes" })}
                        onNo={(id) => setConfirm({ id, kind: "no" })}
                        onReceive={(id) => {
                          setRecordBill(false);
                          setBillAmount("");
                          setBillNo("");
                          setBillDue("");
                          setConfirm({ id, kind: "receive" });
                        }}
                        onSendVendor={(id) => setConfirm({ id, kind: "send" })}
                      />
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
      {confirm ? (
        <ConfirmActionDialog
          open
          title={confirmCopy[confirm.kind].title}
          description={confirmCopy[confirm.kind].description}
          confirmLabel={confirmCopy[confirm.kind].label}
          busy={busy}
          onOpenChange={(open) => {
            if (!open && !busy) setConfirm(null);
          }}
          onConfirm={async () => {
            if (confirm.kind === "receive") {
              await onReceive(confirm.id, recordBill ? { amount_rupees: billAmount, bill_no: billNo, due_date: billDue } : undefined);
              setRecordBill(false);
            } else if (confirm.kind === "bulk") {
              await onBulkApprove([...activeSelected]);
              setSelected(new Set());
            } else if (confirm.kind === "yes") await onYes(confirm.id);
            else if (confirm.kind === "no") await onNo(confirm.id);
            else await onSendVendor(confirm.id);
          }}
        >
          {confirm.kind === "receive" ? (
            <div className="od-bill-step">
              <label>
                <input
                  type="checkbox"
                  checked={recordBill}
                  disabled={busy}
                  onChange={(event) => {
                    setRecordBill(event.target.checked);
                    if (event.target.checked && !billAmount) {
                      const cost = Number(drafts.find((draft) => draft.id === confirm.id)?.costPaise);
                      if (Number.isFinite(cost) && cost > 0) setBillAmount(String(cost / 100));
                    }
                  }}
                />{" "}
                Record vendor bill
              </label>
              {recordBill ? (
                <>
                  <label>
                    Amount (Rs)
                    <input type="text" inputMode="decimal" value={billAmount} disabled={busy} onChange={(event) => setBillAmount(event.target.value)} />
                  </label>
                  <label>
                    Bill no. (optional)
                    <input type="text" maxLength={60} value={billNo} disabled={busy} onChange={(event) => setBillNo(event.target.value)} />
                  </label>
                  <label>
                    Due date (optional)
                    <input type="date" value={billDue} disabled={busy} onChange={(event) => setBillDue(event.target.value)} />
                  </label>
                  <p className="hint">Leave the due date blank to use this vendor&apos;s credit days, if set. The amount is cost x quantity until you change it.</p>
                </>
              ) : null}
            </div>
          ) : null}
        </ConfirmActionDialog>
      ) : null}
    </section>
  );
}

function VendorFormFields({
  name,
  lead,
  phone,
  email,
  notes,
  preferredChannel,
  telegramChatId,
  busy,
  onName,
  onLead,
  onPhone,
  onEmail,
  onNotes,
  onPreferredChannel,
  onTelegramChatId,
}: {
  name: string;
  lead: string;
  phone: string;
  email: string;
  notes: string;
  preferredChannel: string;
  telegramChatId: string;
  busy: boolean;
  onName: (value: string) => void;
  onLead: (value: string) => void;
  onPhone: (value: string) => void;
  onEmail: (value: string) => void;
  onNotes: (value: string) => void;
  onPreferredChannel: (value: string) => void;
  onTelegramChatId: (value: string) => void;
}) {
  return (
    <>
      <label>
        Name
        <input type="text" value={name} onChange={(event) => onName(event.target.value)} required disabled={busy} />
      </label>
      <label>
        Lead time days
        <input type="number" min="0" max="365" step="1" value={lead} onChange={(event) => onLead(event.target.value)} required disabled={busy} />
        <small className="hint">Reorder drafts cover this lead time plus each product&apos;s safety days.</small>
      </label>
      <label>
        Phone
        <input type="text" value={phone} onChange={(event) => onPhone(event.target.value)} disabled={busy} />
      </label>
      <label>
        Email
        <input type="email" value={email} onChange={(event) => onEmail(event.target.value)} disabled={busy} />
      </label>
      <label>
        Preferred channel
        <select value={preferredChannel} disabled={busy} onChange={(event) => onPreferredChannel(event.target.value)}>
          <option value="none">None</option>
          <option value="telegram">Telegram</option>
          <option value="email">Email</option>
          <option value="whatsapp">WhatsApp (legacy)</option>
        </select>
      </label>
      <label>
        Telegram chat id
        <input type="text" value={telegramChatId} onChange={(event) => onTelegramChatId(event.target.value)} disabled={busy} />
      </label>
      <label>
        Notes
        <input type="text" value={notes} onChange={(event) => onNotes(event.target.value)} disabled={busy} />
      </label>
    </>
  );
}

const VENDOR_LAYOUT_KEY = "baatkhata-owner-vendor-layout";

export function VendorsPanel({
  shopId,
  refreshKey = 0,
  mapVendor,
  products,
  busy,
  onCreate,
  onSave,
  onAssign,
}: {
  shopId: string | null;
  refreshKey?: number;
  mapVendor: (raw: Record<string, unknown>) => VendorView;
  products: Record<string, unknown>[];
  busy: boolean;
  onCreate: (fields: VendorFields) => Promise<void>;
  onSave: (id: string, fields: VendorFields & { active: boolean }) => Promise<void>;
  onAssign: (id: string, sku: string) => Promise<void>;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [assignId, setAssignId] = useState<string | null>(null);
  const [fields, setFields] = useState<VendorFields>(emptyVendorFields);
  const [sku, setSku] = useState("");
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState<"list" | "grid">("list");
  useEffect(() => {
    try {
      if (window.localStorage.getItem(VENDOR_LAYOUT_KEY) === "grid") setLayout("grid");
    } catch {
      /* storage unavailable */
    }
  }, []);
  function chooseLayout(next: "list" | "grid") {
    setLayout(next);
    try {
      window.localStorage.setItem(VENDOR_LAYOUT_KEY, next);
    } catch {
      /* ignore */
    }
  }
  const list = useServerPage({ url: "/api/suppliers", shopId, listKey: "vendors", map: mapVendor, query, refreshKey });
  const vendors = list.rows.filter((vendor) => vendor.id);
  const editing = vendors.find((vendor) => vendor.id === editId) ?? null;
  const assigning = vendors.find((vendor) => vendor.id === assignId) ?? null;

  function openCreate() {
    setFields(emptyVendorFields());
    setCreateOpen(true);
  }

  function openEdit(vendor: VendorView) {
    setFields(fieldsFromVendor(vendor));
    setEditId(vendor.id);
  }

  function openAssign(vendor: VendorView) {
    setSku("");
    setAssignId(vendor.id);
  }

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Vendors</CardTitle>
          <CardDescription>
            Lead time drives the shelf check. Preferred channel and contact draft a confirmed PO on Telegram or email (not SMS).
          </CardDescription>
          <CardAction>
            <button className="od-btn od-btn-primary" type="button" disabled={busy} onClick={openCreate}>
              Add vendor
            </button>
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="od-vendor-toolbar">
            <label className="od-filter-field">
              <span>Search</span>
              <input
                type="search"
                data-owner-search
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Vendor name or phone"
                aria-label="Search vendors"
              />
            </label>
            <div className="od-layout-toggle" role="group" aria-label="Vendor layout">
              {(["list", "grid"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className="od-row-btn"
                  aria-pressed={layout === value}
                  onClick={() => chooseLayout(value)}
                >
                  {value === "list" ? "List" : "Grid"}
                </button>
              ))}
            </div>
          </div>
          {list.error ? (
            <p className="error" role="alert">
              {list.error}
            </p>
          ) : null}
          {vendors.length === 0 && !list.loading ? (
            query.trim() ? (
              <EmptyNext title="No vendors match" next="Clear search to see every vendor." />
            ) : (
              <EmptyNext title="No vendors" next="Add a vendor so Restock can draft Telegram/email POs." />
            )
          ) : null}
          <div className={`od-vendor-items od-vendor-${layout}`} data-layout={layout}>
          {vendors.map((vendor) => (
            <article key={vendor.id} className="reorder-card">
              <header className="section-head">
                <h3>{vendor.name}</h3>
                <Badge variant={vendor.active ? "secondary" : "outline"}>{vendor.active ? "Active" : "Inactive"}</Badge>
              </header>
              <dl className="facts">
                <dt>Lead time</dt>
                <dd>{vendor.leadTimeDays} days</dd>
                <dt>Phone</dt>
                <dd>{vendor.phone || "—"}</dd>
                <dt>Email</dt>
                <dd>{vendor.email || "—"}</dd>
                <dt>Channel</dt>
                <dd>{vendor.preferredChannel}</dd>
                <dt>Telegram chat</dt>
                <dd>{vendor.telegramChatId || "—"}</dd>
                <dt>Products</dt>
                <dd>{vendor.productCount}</dd>
                <dt>Open purchases</dt>
                <dd>{vendor.openDrafts}</dd>
              </dl>
              {vendor.notes ? <p>{vendor.notes}</p> : null}
              {vendor.products.length > 0 ? (
                <p className="hint">{vendor.products.map((product) => product.sku).join(", ")}</p>
              ) : null}
              <div className="row-actions">
                <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => openEdit(vendor)}>
                  Edit
                </button>
                <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => openAssign(vendor)}>
                  Assign SKU
                </button>
              </div>
            </article>
          ))}
          </div>
          <Pager page={list.page} onPage={list.setPage} pageSize={list.pageSize} onPageSize={list.setPageSize} label="Vendor pages" />
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={(open) => !busy && setCreateOpen(open)}>
        <DialogContent className={FORM_DIALOG_CLASS} showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>Add a vendor</DialogTitle>
            <DialogDescription>New vendors start active. You can assign SKUs after saving.</DialogDescription>
          </DialogHeader>
          <form
            className="autonomy"
            onSubmit={(event) => {
              event.preventDefault();
              void onCreate({
                name: fields.name,
                leadTimeDays: Number(fields.leadTimeDays),
                phone: fields.phone,
                email: fields.email,
                notes: fields.notes,
                preferredChannel: fields.preferredChannel,
                telegramChatId: fields.telegramChatId,
              })
                .then(() => {
                  setCreateOpen(false);
                  setFields(emptyVendorFields());
                })
                .catch(() => undefined);
            }}
          >
            <VendorFormFields
              name={fields.name}
              lead={String(fields.leadTimeDays)}
              phone={fields.phone}
              email={fields.email}
              notes={fields.notes}
              preferredChannel={fields.preferredChannel}
              telegramChatId={fields.telegramChatId}
              busy={busy}
              onName={(value) => setFields((prev) => ({ ...prev, name: value }))}
              onLead={(value) => setFields((prev) => ({ ...prev, leadTimeDays: Number(value) }))}
              onPhone={(value) => setFields((prev) => ({ ...prev, phone: value }))}
              onEmail={(value) => setFields((prev) => ({ ...prev, email: value }))}
              onNotes={(value) => setFields((prev) => ({ ...prev, notes: value }))}
              onPreferredChannel={(value) => setFields((prev) => ({ ...prev, preferredChannel: value }))}
              onTelegramChatId={(value) => setFields((prev) => ({ ...prev, telegramChatId: value }))}
            />
            <DialogFooter>
              <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => setCreateOpen(false)}>
                Cancel
              </button>
              <button className="od-btn od-btn-primary" type="submit" disabled={busy}>
                {busy ? "Saving…" : "Add vendor"}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open && !busy) setEditId(null);
        }}
      >
        <DialogContent className={FORM_DIALOG_CLASS} showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : "Edit vendor"}</DialogTitle>
            <DialogDescription>Lead time and preferred channel apply the next time you confirm a PO.</DialogDescription>
          </DialogHeader>
          {editing ? (
            <form
              className="autonomy"
              onSubmit={(event) => {
                event.preventDefault();
                void onSave(editing.id, {
                  name: fields.name,
                  leadTimeDays: Number(fields.leadTimeDays),
                  phone: fields.phone,
                  email: fields.email,
                  notes: fields.notes,
                  preferredChannel: fields.preferredChannel,
                  telegramChatId: fields.telegramChatId,
                  active: editing.active,
                })
                  .then(() => setEditId(null))
                  .catch(() => undefined);
              }}
            >
              <VendorFormFields
                name={fields.name}
                lead={String(fields.leadTimeDays)}
                phone={fields.phone}
                email={fields.email}
                notes={fields.notes}
                preferredChannel={fields.preferredChannel}
                telegramChatId={fields.telegramChatId}
                busy={busy}
                onName={(value) => setFields((prev) => ({ ...prev, name: value }))}
                onLead={(value) => setFields((prev) => ({ ...prev, leadTimeDays: Number(value) }))}
                onPhone={(value) => setFields((prev) => ({ ...prev, phone: value }))}
                onEmail={(value) => setFields((prev) => ({ ...prev, email: value }))}
                onNotes={(value) => setFields((prev) => ({ ...prev, notes: value }))}
                onPreferredChannel={(value) => setFields((prev) => ({ ...prev, preferredChannel: value }))}
                onTelegramChatId={(value) => setFields((prev) => ({ ...prev, telegramChatId: value }))}
              />
              <DialogFooter className="sm:flex-wrap">
                <button
                  type="button"
                  className="od-btn od-btn-secondary secondary"
                  disabled={busy}
                  onClick={() =>
                    void onSave(editing.id, {
                      name: fields.name,
                      leadTimeDays: Number(fields.leadTimeDays),
                      phone: fields.phone,
                      email: fields.email,
                      notes: fields.notes,
                      preferredChannel: fields.preferredChannel,
                      telegramChatId: fields.telegramChatId,
                      active: !editing.active,
                    })
                      .then(() => setEditId(null))
                      .catch(() => undefined)
                  }
                >
                  {editing.active ? "Mark inactive" : "Mark active"}
                </button>
                <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => setEditId(null)}>
                  Cancel
                </button>
                <button className="od-btn od-btn-primary" type="submit" disabled={busy}>
                  {busy ? "Saving…" : "Save vendor"}
                </button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(assigning)}
        onOpenChange={(open) => {
          if (!open && !busy) setAssignId(null);
        }}
      >
        <DialogContent className={FORM_DIALOG_CLASS} showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{assigning ? `Assign SKU to ${assigning.name}` : "Assign SKU"}</DialogTitle>
            <DialogDescription>Moves the product so shelf checks and POs use this vendor.</DialogDescription>
          </DialogHeader>
          {assigning ? (
            <form
              className="autonomy"
              onSubmit={(event) => {
                event.preventDefault();
                void onAssign(assigning.id, sku)
                  .then(() => {
                    setAssignId(null);
                    setSku("");
                  })
                  .catch(() => undefined);
              }}
            >
              <label>
                Move a SKU to this vendor
                <select value={sku} onChange={(event) => setSku(event.target.value)} disabled={busy}>
                  <option value="">Choose a SKU</option>
                  {products.map((product) => (
                    <option key={String(product.sku)} value={String(product.sku)}>
                      {String(product.sku)} · {String(product.name ?? "")}
                    </option>
                  ))}
                </select>
              </label>
              <DialogFooter>
                <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => setAssignId(null)}>
                  Cancel
                </button>
                <button className="od-btn od-btn-primary" type="submit" disabled={busy || !sku}>
                  {busy ? "Saving…" : "Assign SKU"}
                </button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

type OwnerMessageView = { id: string; direction: string; body: string; blocked: boolean; language?: string };

function mapOwnerMessage(raw: Record<string, unknown>): OwnerMessageView {
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    direction: typeof raw.direction === "string" ? raw.direction : "",
    body: typeof raw.body === "string" ? raw.body : "",
    blocked: raw.blocked === true || raw.blocked === "true" || raw.blocked === 1,
    language: typeof raw.language === "string" ? raw.language : undefined,
  };
}

export function MessagesPanel({
  shopId,
  refreshKey = 0,
  ownerPhone,
  hrefFor,
}: {
  shopId: string | null;
  refreshKey?: number;
  ownerPhone: string | null;
  hrefFor: (phone: string, body: string) => string | null;
}) {
  const list = useServerPage({
    url: "/api/messages",
    shopId,
    listKey: "messages",
    map: mapOwnerMessage,
    params: { audience: "owner" },
    refreshKey,
  });
  const messages = list.rows;
  return (
    <section className="panel" aria-labelledby="messages-heading">
      <h2 id="messages-heading">Owner messages</h2>
      {list.error ? (
        <p className="error" role="alert">
          {list.error}
        </p>
      ) : null}
      {messages.length === 0 && !list.loading ? (
        <EmptyNext title="No owner messages" next="Notes appear when the messaging loop writes to the owner thread." />
      ) : (
        <ul className="owner-messages">
          {messages.map((message, index) => {
            const outbound = message.direction === "out" || message.direction === "outbound";
            const href = ownerPhone && outbound && !message.blocked ? hrefFor(ownerPhone, message.body) : null;
            const who = outbound ? "Out" : message.direction === "in" || message.direction === "inbound" ? "In" : message.direction || "Msg";
            const lang = htmlLang(message.language);
            return (
              <li key={`${message.id}-${index}`} className={message.blocked ? "owner-message blocked" : "owner-message"}>
                <header className="bubble-head">
                  <span className="od-msg-badge">{who}</span>
                  {message.blocked ? (
                    <span className="od-msg-badge" data-tone="blocked">
                      Blocked
                    </span>
                  ) : null}
                  {href ? (
                    <span className="od-msg-badge" data-tone="ready">
                      Ready
                    </span>
                  ) : null}
                </header>
                <p className="body" lang={lang ?? undefined}>
                  {message.body}
                </p>
                {href ? (
                  <a className="od-wa-link" href={href} target="_blank" rel="noreferrer">
                    Open in WhatsApp
                    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                      <path
                        fill="currentColor"
                        d="M6.5 2.5a.75.75 0 0 1 .75-.75h6a.75.75 0 0 1 .75.75v6a.75.75 0 0 1-1.5 0V4.56L3.28 13.03a.75.75 0 1 1-1.06-1.06L11.44 3.5H7.25a.75.75 0 0 1-.75-.75Z"
                      />
                    </svg>
                  </a>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <Pager page={list.page} onPage={list.setPage} pageSize={list.pageSize} onPageSize={list.setPageSize} label="Message pages" />
    </section>
  );
}

function coverTone(display: string): "critical" | "warn" | null {
  const value = Number(display);
  if (!Number.isFinite(value)) return null;
  if (value <= 0) return "critical";
  if (value < 5) return "warn";
  return null;
}

export function AnalyticsPanel({
  analytics,
  shopId = null,
  refreshKey = 0,
}: {
  analytics: AnalyticsView | null;
  shopId?: string | null;
  refreshKey?: number;
}) {
  if (!analytics || !analytics.sales) {
    return (
      <div className="grid gap-4">
        <section className="panel" aria-labelledby="analytics-heading">
          <h2 id="analytics-heading">Analytics</h2>
          <EmptyNext title="No analytics yet" next="Complete a held or UPI sale today — then refresh for the daily snapshot." />
        </section>
        <OwnerCharts shopId={shopId} refreshKey={refreshKey} />
      </div>
    );
  }
  const { sales, daily, topSkus, alertCount } = analytics;
  return (
    <div className="grid gap-4">
      {daily ? (
        <section className="panel" aria-labelledby="daily-sales-heading">
          <h2 id="daily-sales-heading">Daily sales snapshot</h2>
          <p className="hint">
            Shop day {daily.day} (Asia/Kolkata). Paid units and held or UPI draft order value.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card size="sm">
              <CardHeader>
                <CardDescription>Units sold</CardDescription>
                <CardTitle>{daily.unitsSold}</CardTitle>
              </CardHeader>
            </Card>
            <Card size="sm">
              <CardHeader>
                <CardDescription>Order value</CardDescription>
                <CardTitle>{daily.orderValueDisplay}</CardTitle>
              </CardHeader>
            </Card>
            <Card size="sm">
              <CardHeader>
                <CardDescription>Held / UPI orders</CardDescription>
                <CardTitle>{daily.orderCount}</CardTitle>
              </CardHeader>
            </Card>
          </div>
        </section>
      ) : null}
      <section className="panel" aria-labelledby="analytics-heading">
        <h2 id="analytics-heading">Sales (7d)</h2>
        <p className="hint">
          Last {sales.windowDays} days ({sales.startDay} → {sales.endDay}). Units sold come from sales history. Order value is the total of recorded orders (including held and UPI orders that may not be paid yet), so it can be lower than units x price when history has no orders; see Paid and held for the split.
        </p>
        <div className="grid gap-3 sm:grid-cols-4">
          <Card size="sm">
            <CardHeader>
              <CardDescription>Units sold</CardDescription>
              <CardTitle>{sales.unitsSold}</CardTitle>
            </CardHeader>
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardDescription>Order value</CardDescription>
              <CardTitle>{sales.orderValueDisplay}</CardTitle>
            </CardHeader>
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardDescription>Held / UPI orders</CardDescription>
              <CardTitle>{sales.orderCount}</CardTitle>
            </CardHeader>
          </Card>
          <Card size="sm" className={alertCount > 0 ? "od-alert-kpi-danger" : undefined}>
            <CardHeader>
              <CardDescription>Stock alerts</CardDescription>
              <CardTitle className={alertCount > 0 ? "od-kpi-value-danger" : undefined}>{alertCount}</CardTitle>
            </CardHeader>
          </Card>
        </div>
      </section>

      <section className="panel" aria-labelledby="paid-held-heading">
        <h2 id="paid-held-heading">Paid and held (7d)</h2>
        <p className="hint">Paid is money received. Held is counter or UPI orders not yet marked paid.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card size="sm">
            <CardHeader>
              <CardDescription>Paid ({analytics.paidHeld?.paidCount ?? 0} orders)</CardDescription>
              <CardTitle>{analytics.paidHeld?.paidDisplay ?? "₹0.00"}</CardTitle>
            </CardHeader>
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardDescription>Held ({analytics.paidHeld?.heldCount ?? 0} orders)</CardDescription>
              <CardTitle>{analytics.paidHeld?.heldDisplay ?? "₹0.00"}</CardTitle>
            </CardHeader>
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardDescription>Counter profit (7d)</CardDescription>
              <CardTitle>{analytics.margin?.display ?? "Not set"}</CardTitle>
            </CardHeader>
            {analytics.margin?.display ? (
              <p className="hint">
                Sales minus cost of goods. {analytics.margin.percent}% on {Math.round(analytics.margin.coveredShare * 100)}% of sales that have a cost price.
                {analytics.margin.placeholderCostSkus > 0
                  ? ` ${analytics.margin.placeholderCostSkus} item${analytics.margin.placeholderCostSkus === 1 ? " uses" : "s use"} an estimated cost (85% of price), so those margins are estimates.`
                  : ""}
              </p>
            ) : (
              <p className="hint">Set a cost price on items to see Counter profit.</p>
            )}
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardDescription>Actual profit (7d)</CardDescription>
              <CardTitle>{analytics.margin?.actualDisplay ?? "Not set"}</CardTitle>
            </CardHeader>
            <p className="hint">
              Counter profit minus {analytics.margin?.expensesDisplay ?? "₹0.00"} of expenses in the same 7 days.
            </p>
          </Card>
        </div>
      </section>

      <section className="panel" aria-labelledby="top-customers-heading">
        <h2 id="top-customers-heading">Top customers (7d)</h2>
        {analytics.topCustomers.length === 0 ? (
          <p className="hint">No customer orders in the last 7 days.</p>
        ) : (
          <div className="table-wrap od-dense-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">Customer</th>
                  <th scope="col">Orders</th>
                  <th scope="col">Value</th>
                </tr>
              </thead>
              <tbody>
                {analytics.topCustomers.map((row) => (
                  <tr key={row.customerId}>
                    <td>{row.name}</td>
                    <td>{row.orderCount}</td>
                    <td>{row.valueDisplay}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="hourly-sales-heading">
        <h2 id="hourly-sales-heading">Sales by hour (7d)</h2>
        {analytics.hourlySales.every((row) => row.orderCount === 0) ? (
          <p className="hint">No orders to chart yet.</p>
        ) : (
          <div className="table-wrap od-dense-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">Hour</th>
                  <th scope="col">Orders</th>
                  <th scope="col">Value</th>
                </tr>
              </thead>
              <tbody>
                {analytics.hourlySales
                  .filter((row) => row.orderCount > 0)
                  .map((row) => (
                    <tr key={row.hour}>
                      <td>{String(row.hour).padStart(2, "0")}:00</td>
                      <td>{row.orderCount}</td>
                      <td>₹{(row.valuePaise / 100).toFixed(2)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="top-skus-heading">
        <h2 id="top-skus-heading">Top SKUs</h2>
        {topSkus.length === 0 ? (
          <EmptyNext title="No sales today" next="Held/UPI payments write the daily snapshot used here." />
        ) : (
          <div className="table-wrap od-dense-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Name</th>
                  <th scope="col">Week qty</th>
                  <th scope="col">Avg daily</th>
                  <th scope="col">Days of cover</th>
                  <th scope="col">Shelf</th>
                </tr>
              </thead>
              <tbody>
                {topSkus.map((row) => {
                  const tone = coverTone(row.daysCoverDisplay);
                  return (
                    <tr key={row.sku}>
                      <td>{row.sku}</td>
                      <td>{row.name}</td>
                      <td>{row.weekQty}</td>
                      <td>{Math.round(row.avgDaily * 100) / 100}</td>
                      <td className={tone === "critical" ? "od-cover-critical" : tone === "warn" ? "od-cover-warn" : undefined}>
                        {row.daysCoverDisplay}
                      </td>
                      <td>
                        {row.shouldReorder ? (
                          <button type="button" className="od-row-btn od-row-btn-primary" disabled>
                            Reorder
                          </button>
                        ) : (
                          <button type="button" className="od-row-btn" disabled>
                            OK
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <OwnerCharts shopId={shopId} refreshKey={refreshKey} />
    </div>
  );
}

export type AutonomySkuRule = { sku: string; blocked: boolean; maxRupees: string };

export function AutonomyPanel({
  vendors,
  enabled,
  supplierId,
  maxRupees,
  minConfidence,
  dailyCapRupees,
  skuRules,
  skuOptions,
  busy,
  onEnabled,
  onSupplier,
  onMax,
  onMin,
  onDailyCap,
  onSkuRules,
  onSubmit,
}: {
  dailyCapRupees: string;
  skuRules: AutonomySkuRule[];
  skuOptions: Array<{ sku: string; name: string }>;
  onDailyCap: (value: string) => void;
  onSkuRules: (rules: AutonomySkuRule[]) => void;
  vendors: VendorView[];
  enabled: boolean;
  supplierId: string;
  maxRupees: string;
  minConfidence: string;
  busy: boolean;
  onEnabled: (value: boolean) => void;
  onSupplier: (value: string) => void;
  onMax: (value: string) => void;
  onMin: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const supplierName = vendors.find((vendor) => vendor.id === supplierId)?.name;

  return (
    <section className="panel" aria-labelledby="autonomy-heading">
      <div className="section-head">
        <h2 id="autonomy-heading">Autonomy</h2>
        <button className="od-btn od-btn-secondary" type="button" disabled={busy} onClick={() => setOpen(true)}>
          Edit autonomy
        </button>
      </div>
      <p className="hint">Auto-create stays inside your max amount and minimum confidence. Below 0.70 confidence never auto-creates.</p>
      <dl className="facts">
        <dt>Status</dt>
        <dd>{enabled ? "Enabled" : "Off"}</dd>
        <dt>Vendor</dt>
        <dd>{supplierName || "Any supplier"}</dd>
        <dt>Max rupees</dt>
        <dd>{maxRupees.trim() ? maxRupees : "—"}</dd>
        <dt>Min confidence</dt>
        <dd>{minConfidence.trim() ? minConfidence : "—"}</dd>
        <dt>Daily cap</dt>
        <dd>{dailyCapRupees.trim() ? `₹${dailyCapRupees}` : "No cap"}</dd>
        <dt>Per-item rules</dt>
        <dd>
          {skuRules.length === 0
            ? "None"
            : skuRules
                .map((rule) => `${rule.sku}: ${rule.blocked ? "always ask" : rule.maxRupees ? `up to ₹${rule.maxRupees}` : "default"}`)
                .join(", ")}
        </dd>
      </dl>

      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className={FORM_DIALOG_CLASS} showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>Edit autonomy</DialogTitle>
            <DialogDescription>Max amount is in rupees. Changes apply on the next shelf check.</DialogDescription>
          </DialogHeader>
          <form
            className="autonomy"
            onSubmit={(event) => {
              event.preventDefault();
              void Promise.resolve(onSubmit(event))
                .then(() => setOpen(false))
                .catch(() => undefined);
            }}
          >
            <label className="check">
              <input type="checkbox" checked={enabled} disabled={busy} onChange={(event) => onEnabled(event.target.checked)} />
              Enabled
            </label>
            <label>
              Vendor
              <select value={supplierId} disabled={busy} onChange={(event) => onSupplier(event.target.value)}>
                <option value="">Any supplier</option>
                {vendors.filter((vendor) => vendor.active).map((vendor) => (
                  <option key={vendor.id} value={vendor.id}>{vendor.name}</option>
                ))}
              </select>
            </label>
            <label>
              Max rupees
              <input type="number" min="0" step="0.01" inputMode="decimal" value={maxRupees} placeholder="200" disabled={busy} onChange={(event) => onMax(event.target.value)} />
            </label>
            <label>
              Min confidence
              <input type="number" min="0" max="1" step="any" inputMode="decimal" value={minConfidence} placeholder="0.9" disabled={busy} onChange={(event) => onMin(event.target.value)} />
            </label>
            <label>
              Daily cap in rupees (blank for no cap)
              <input type="number" min="0" step="0.01" inputMode="decimal" value={dailyCapRupees} placeholder="1000" disabled={busy} onChange={(event) => onDailyCap(event.target.value)} />
            </label>
            <fieldset>
              <legend>Per-item rules</legend>
              {skuRules.map((rule, index) => (
                <div key={`${rule.sku}-${index}`} className="row">
                  <select
                    aria-label="Item"
                    value={rule.sku}
                    disabled={busy}
                    onChange={(event) => onSkuRules(skuRules.map((r, i) => (i === index ? { ...r, sku: event.target.value } : r)))}
                  >
                    {skuOptions.map((option) => (
                      <option key={option.sku} value={option.sku}>{option.name} ({option.sku})</option>
                    ))}
                  </select>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={rule.blocked}
                      disabled={busy}
                      onChange={(event) => onSkuRules(skuRules.map((r, i) => (i === index ? { ...r, blocked: event.target.checked } : r)))}
                    />
                    Always ask me
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    aria-label="Max rupees for this item"
                    placeholder="Max ₹"
                    value={rule.maxRupees}
                    disabled={busy || rule.blocked}
                    onChange={(event) => onSkuRules(skuRules.map((r, i) => (i === index ? { ...r, maxRupees: event.target.value } : r)))}
                  />
                  <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => onSkuRules(skuRules.filter((_, i) => i !== index))}>
                    Remove
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="od-btn od-btn-secondary secondary"
                disabled={busy || skuOptions.length === 0}
                onClick={() => onSkuRules([...skuRules, { sku: skuOptions[0]?.sku ?? "", blocked: true, maxRupees: "" }])}
              >
                Add item rule
              </button>
            </fieldset>
            <DialogFooter>
              <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button className="od-btn od-btn-primary" type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export function ActivityPanel({ shopId, refreshKey = 0 }: { shopId: string | null; refreshKey?: number }) {
  const list = useServerPage({
    url: "/api/activity",
    shopId,
    listKey: "activity",
    map: mapActivity,
    initialPageSize: 25,
    refreshKey,
  });
  const [sort, setSort] = useState<SortState>(null);
  const rows = useMemo(
    () => sortRows(list.rows.filter((row) => row.id), sort, activitySortValue),
    [list.rows, sort],
  );
  const catalogueCount = rows.filter((row) => isCatalogueActivity(row.action)).length;
  const trustCount = rows.filter((row) => isTrustEmailActivity(row.action)).length;
  const auditCount = rows.filter((row) => isOpsAuditActivity(row.action)).length;
  const view = { sort, toggleSort: (key: string) => setSort((current) => nextSort(current, key)) };
  return (
    <section className="panel" aria-labelledby="activity-heading">
      <h2 id="activity-heading">Audit log</h2>
      <p className="hint">
        {list.total} entries, newest first. Sorting and the counts below cover this page only
        {catalogueCount > 0 ? ` · ${catalogueCount} catalogue/stock` : ""}
        {trustCount > 0 ? ` · ${trustCount} mail` : ""}
        {auditCount > 0 ? ` · ${auditCount} highlighted` : ""}
        .
      </p>
      {list.error ? (
        <p className="error" role="alert">
          {list.error}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <EmptyNext title="No activity yet" next="Catalogue writes, stock adjusts, and mail soft-fails land here." />
      ) : (
        <div className="table-wrap od-dense-table od-audit-table">
          <table>
            <thead>
              <tr>
                <SortTh label="When" sortKey="when" sort={view.sort} onSort={view.toggleSort} />
                <SortTh label="Who" sortKey="who" sort={view.sort} onSort={view.toggleSort} />
                <SortTh label="Action" sortKey="action" sort={view.sort} onSort={view.toggleSort} />
                <th scope="col">Detail</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isCatalogue = isCatalogueActivity(row.action);
                const isTrust = isTrustEmailActivity(row.action);
                const tone = isCatalogue ? "catalogue" : isTrust ? "trust" : undefined;
                return (
                  <tr
                    key={row.id}
                    className={isCatalogue ? "activity-catalogue" : isTrust ? "activity-trust" : undefined}
                  >
                    <td data-label="When">{row.createdAt ? new Date(row.createdAt).toLocaleString() : "—"}</td>
                    <td data-label="Who">{row.actor}</td>
                    <td data-label="Action">
                      <span className="od-action-pill" data-tone={tone} title={row.action}>
                        {formatActivityAction(row.action)}
                      </span>
                    </td>
                    <td data-label="Detail">{formatActivityDetail(row.detail)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pager
        page={list.page}
        onPage={list.setPage}
        pageSize={list.pageSize}
        onPageSize={list.setPageSize}
        label="Audit log pages"
      />
    </section>
  );
}

export type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  createdAt: string;
  archived: boolean;
  duplicatePhone: boolean;
  mergeInto: { id: string; name: string } | null;
};

export function CustomersPanel({
  shopId,
  onJump,
  onChanged,
  refreshKey = 0,
}: {
  shopId?: string | null;
  onJump?: (tab: string) => void;
  onChanged?: () => void;
  refreshKey?: number;
}) {
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [sort, setSort] = useState<SortState>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const params = useMemo(
    () => ({
      include_archived: String(showArchived),
      ...(sort ? { sort: sort.key, dir: sort.dir } : {}),
    }),
    [showArchived, sort],
  );
  const list = useServerPage({
    url: "/api/customers",
    shopId,
    listKey: "customers",
    map: mapCustomer,
    query,
    params,
    refreshKey,
  });
  const visible = useMemo(() => list.rows.filter((customer) => customer.id), [list.rows]);
  const view = { sort, toggleSort: (key: string) => setSort((current) => nextSort(current, key)) };

  async function post(body: Record<string, unknown>, done: string) {
    if (!shopId) return;
    setWorking(true);
    setNotice(null);
    try {
      const res = await fetch("/api/customers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shop_id: shopId, ...body }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      setNotice(done);
      list.reload();
      onChanged?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Request failed");
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="customers-heading">
      <h2 id="customers-heading">Customers</h2>
      <p className="hint">
        Name, contact number, and email from Counter sign-up and chat peers. {list.total} in total.
      </p>
      {list.error ? (
        <p className="error" role="alert">
          {list.error}
        </p>
      ) : null}
      {notice ? (
        <p className="hint" role="status">
          {notice}
        </p>
      ) : null}
      <div className="od-sticky-filters" role="search">
        <label className="od-filter-field">
          <span>Search</span>
          <input
            type="search"
            data-owner-search
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Name, phone, or email"
            aria-label="Search customers"
          />
        </label>
        <label className="od-filter-field od-filter-compact">
          <span>Archived</span>
          <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
        </label>
        {onJump ? (
          <button type="button" className="bk-btn od-pill" onClick={() => onJump("orders")}>
            Open Orders
          </button>
        ) : null}
      </div>
      {list.total === 0 && !query.trim() && !showArchived && !list.loading ? (
        <EmptyNext title="No customers yet" next="They appear after Counter sign-up or a chat peer places a list." />
      ) : visible.length === 0 && !list.loading ? (
        <EmptyNext title="No customers match" next="Clear search to see the full directory." />
      ) : (
        <div className="table-wrap od-dense-table">
          <table>
            <thead>
              <tr>
                <SortTh label="Name" sortKey="name" sort={view.sort} onSort={view.toggleSort} />
                <SortTh label="Contact number" sortKey="phone" sort={view.sort} onSort={view.toggleSort} />
                <SortTh label="Email" sortKey="email" sort={view.sort} onSort={view.toggleSort} />
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((customer) => {
                const target = !customer.archived ? customer.mergeInto : null;
                return (
                <tr key={customer.id}>
                  <td data-label="Name">{customer.name || "—"}{customer.archived ? " (archived)" : ""}</td>
                  <td data-label="Contact number">
                    {customer.phone || "—"}
                    {customer.duplicatePhone ? " (duplicate number)" : ""}
                  </td>
                  <td data-label="Email">{customer.email || "—"}</td>
                  <td data-label="Actions">
                    <button
                      type="button"
                      className="bk-btn od-pill"
                      disabled={working || !shopId}
                      onClick={() =>
                        void post(
                          { action: customer.archived ? "unarchive" : "archive", id: customer.id },
                          customer.archived ? "Customer restored." : "Customer hidden from the directory.",
                        )
                      }
                    >
                      {customer.archived ? "Restore" : "Archive"}
                    </button>
                    {target ? (
                      <button
                        type="button"
                        className="bk-btn od-pill"
                        disabled={working || !shopId}
                        onClick={() => {
                          if (window.confirm(`Merge ${customer.name || "this customer"} into ${target.name || "the older record"}?`)) {
                            void post({ action: "merge", id: customer.id, into: target.id }, "Customers merged.");
                          }
                        }}
                      >
                        Merge into older
                      </button>
                    ) : null}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pager
        page={list.page}
        onPage={list.setPage}
        pageSize={list.pageSize}
        onPageSize={list.setPageSize}
        label="Customer pages"
      />
    </section>
  );
}

export type AssistantTurn = {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Full reply (with the internal draft marker) sent back as history; `content` is what the owner sees. */
  historyContent?: string;
  tools?: string[];
  activity?: string[];
  cards?: AssistantCard[];
  /** Answered by the instant tier-1 path (no model call). Absent on older stored chats. */
  instant?: boolean;
  /** Follow-up chips from the server. `text` is sent as a normal message when clicked. */
  suggestions?: Array<{ label: string; text: string }>;
};

export type AssistantCardAction = {
  kind: string;
  label: string;
  action: AssistantPendingAction | null;
  prompt: string | null;
};

export type AssistantCard = {
  kind: "reorder_priorities";
  title: string;
  rows: Array<{
    sku: string;
    name: string;
    on_hand: number;
    reason: string;
    suggested_qty: number;
    state: string;
    state_label: string;
    confidence_percent: number | null;
    confidence_reason: string | null;
    actions: AssistantCardAction[];
  }>;
};

export type AssistantPendingStep = {
  tool: string;
  summary: string;
  args: Record<string, unknown>;
};

export type AssistantPendingAction = {
  id: string;
  tool: string;
  summary: string;
  args: Record<string, unknown>;
  steps: AssistantPendingStep[];
};

export type AssistantRecovery = {
  kind: "tool_failure";
  tool: string;
  message: string;
  can_retry: boolean;
  draft?: { to: string | null; subject: string; body: string };
  retry_action?: AssistantPendingAction | null;
};

export { OWNER_AI_DEFAULT_FAVORITES, type OwnerAiFavorite };

const FAVORITES_STORAGE_KEY = "baatkhata.owner-ai.favorites";

function loadPinnedFavoriteIds(): string[] {
  if (typeof window === "undefined") return OWNER_AI_DEFAULT_FAVORITES.map((row) => row.id);
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return OWNER_AI_DEFAULT_FAVORITES.map((row) => row.id);
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return OWNER_AI_DEFAULT_FAVORITES.map((row) => row.id);
    const ids = parsed.map((item) => String(item)).filter(Boolean);
    return ids.length > 0 ? ids : OWNER_AI_DEFAULT_FAVORITES.map((row) => row.id);
  } catch {
    return OWNER_AI_DEFAULT_FAVORITES.map((row) => row.id);
  }
}

export function CatalogueAssistantPanel({
  busy,
  liveStatus,
  deskLoading = false,
  canCheckShelf = true,
  turns,
  pendingAction,
  recovery,
  sessionHint,
  onSend,
  onRefresh,
  onCheckShelf,
  onConfirm,
  onCancelPending,
  onRetryRecovery,
  onRunAction,
  onNewChat,
}: {
  busy: boolean;
  /** Latest progress event from the owner stream, shown in the busy status line. */
  liveStatus?: LiveStatus | null;
  deskLoading?: boolean;
  canCheckShelf?: boolean;
  turns: AssistantTurn[];
  pendingAction?: AssistantPendingAction | null;
  recovery?: AssistantRecovery | null;
  sessionHint?: string | null;
  /** Resolves true when the message was sent. False (busy or failed) keeps the composer as it is. */
  onSend: (text: string, image: File | null, audio?: File | null) => Promise<boolean>;
  onRefresh?: () => void;
  onCheckShelf?: () => void;
  onConfirm?: () => Promise<void>;
  onCancelPending?: () => Promise<void>;
  onRetryRecovery?: () => Promise<void>;
  /** One-tap action from a reply card. Runs the confirmed plan straight away. */
  onRunAction?: (action: AssistantPendingAction, label: string) => Promise<void>;
  onNewChat?: () => void;
}) {
  const [text, setText] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [audio, setAudio] = useState<File | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [chipsExpanded, setChipsExpanded] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => OWNER_AI_DEFAULT_FAVORITES.map((row) => row.id));
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLInputElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [recording, setRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const discardRef = useRef(false);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!image) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(image);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  function releaseMic() {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  // Stop the mic if the panel unmounts mid-recording.
  useEffect(
    () => () => {
      discardRef.current = true;
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      releaseMic();
    },
    [],
  );

  async function startRecording() {
    setVoiceError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceError("This browser cannot record audio. Use a recent Chrome, Edge, Safari or Firefox over HTTPS.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = pickVoiceMime((type) => MediaRecorder.isTypeSupported(type));
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      const type = recorder.mimeType || mime || "audio/webm";
      chunksRef.current = [];
      discardRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        releaseMic();
        setRecording(false);
        const chunks = chunksRef.current;
        chunksRef.current = [];
        if (discardRef.current || chunks.length === 0) return;
        setAudio(new File(chunks, voiceFileName(type), { type: type.split(";")[0] }));
        setImage(null);
        setText("");
      };
      recorderRef.current = recorder;
      recorder.start();
      const startedAt = Date.now();
      setRecordMs(0);
      setRecording(true);
      tickRef.current = setInterval(() => {
        const elapsed = Date.now() - startedAt;
        setRecordMs(elapsed);
        if (elapsed >= VOICE_MAX_MS) stopRecording(false);
      }, 250);
    } catch (error) {
      releaseMic();
      setRecording(false);
      setVoiceError(voiceErrorMessage(error));
    }
  }

  function stopRecording(discard: boolean) {
    discardRef.current = discard;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    else {
      releaseMic();
      setRecording(false);
    }
  }

  function attachImage(file: File) {
    setImage(file);
    setAudio(null);
    setVoiceError(null);
    if (audioRef.current) audioRef.current.value = "";
    setToolsOpen(false);
  }

  function onComposerPaste(event: ClipboardEvent<HTMLElement>) {
    const file = firstImageFile(event.clipboardData);
    if (!file || busy || recording) return; // text paste falls through untouched
    event.preventDefault();
    attachImage(file);
  }

  function onComposerDrop(event: DragEvent<HTMLElement>) {
    setDragOver(false);
    const file = firstImageFile(event.dataTransfer);
    if (!file) return;
    event.preventDefault();
    if (!busy && !recording) attachImage(file);
  }

  useEffect(() => {
    setPinnedIds(loadPinnedFavoriteIds());
  }, []);

  const [busyForMs, setBusyForMs] = useState(0);
  useEffect(() => {
    if (!busy) {
      setBusyForMs(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => setBusyForMs(Date.now() - started), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, busy, pendingAction, recovery]);

  useEffect(() => {
    if (!toolsOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (!toolsRef.current?.contains(event.target as Node)) {
        setToolsOpen(false);
      }
    }
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setToolsOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [toolsOpen]);

  function persistPins(next: string[]) {
    setPinnedIds(next);
    try {
      window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore quota */
    }
  }

  function togglePin(id: string) {
    persistPins(pinnedIds.includes(id) ? pinnedIds.filter((row) => row !== id) : [...pinnedIds, id]);
  }

  async function runFavorite(fav: OwnerAiFavorite) {
    if (fav.kind === "photo") {
      imageRef.current?.click();
      setText(fav.prompt);
      return;
    }
    await onSend(fav.prompt, null);
  }

  async function copyDraft() {
    const draft = recovery?.draft;
    if (!draft) return;
    const blob = [`To: ${draft.to || "(no email)"}`, `Subject: ${draft.subject}`, "", draft.body].join("\n");
    try {
      await navigator.clipboard.writeText(blob);
      setCopyNotice("Draft copied");
    } catch {
      setCopyNotice("Could not copy — select the draft text instead");
    }
  }

  function clearAttachments() {
    setImage(null);
    setAudio(null);
    if (imageRef.current) imageRef.current.value = "";
    if (audioRef.current) audioRef.current.value = "";
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const next = text.trim();
    if (!next && !image && !audio) return;
    if (busy || recording) return;
    const sentImage = image;
    const sentAudio = audio;
    let sent = false;
    try {
      sent = await onSend(next, image, audio);
    } catch {
      sent = false;
    }
    if (!shouldClearComposer(sent)) return;
    setText((current) => textAfterSend({ sent, submitted: next, current }));
    // Attachments picked while the request ran are newer; only drop the ones that were sent.
    setImage((current) => (current === sentImage ? null : current));
    setAudio((current) => (current === sentAudio ? null : current));
    if (imageRef.current && !imageRef.current.files?.length) imageRef.current.value = "";
    setCopyNotice(null);
    setToolsOpen(false);
  }

  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  }

  const attachment = audio?.name ?? image?.name ?? null;
  const planSteps =
    pendingAction?.steps && pendingAction.steps.length > 0
      ? pendingAction.steps
      : pendingAction
        ? [{ tool: pendingAction.tool, summary: pendingAction.summary, args: pendingAction.args }]
        : [];

  const empty = turns.length === 0 && !busy && !pendingAction && !recovery;

  const composer$ = composerState({ busy, busyForMs, hasContent: Boolean(text.trim() || image || audio), live: liveStatus });

  const composer = (
    <form
      className={`od-assistant-form${dragOver ? " is-dragover" : ""}`}
      onSubmit={(event) => void submit(event)}
      onPaste={onComposerPaste}
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) {
          event.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onComposerDrop}
    >
      {recording ? (
        <div className="od-voice-recording" role="status" aria-live="polite">
          <span className="od-voice-dot" aria-hidden="true" />
          <span>
            Recording {formatVoiceTimer(recordMs)} / {formatVoiceTimer(VOICE_MAX_MS)}
          </span>
          <button type="button" className="bk-btn bk-btn-primary" onClick={() => stopRecording(false)}>
            Stop
          </button>
          <button type="button" className="bk-btn" onClick={() => stopRecording(true)}>
            Cancel
          </button>
        </div>
      ) : null}
      {voiceError ? (
        <p className="od-voice-error" role="alert">
          {voiceError}
        </p>
      ) : null}
      {composer$.status ? (
        <p className="od-composer-status" role="status" aria-live="polite">
          {composer$.status}
        </p>
      ) : null}
      {attachment ? (
        <div className="bk-composer-attach">
          {image && imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="od-attach-preview" src={imageUrl} alt="Pasted or attached image preview" />
          ) : null}
          <span className="bk-chip">
            {audio ? "Voice" : "Image"} · {attachment}
          </span>
          <button type="button" className="bk-btn" disabled={busy} onClick={() => clearAttachments()}>
            Remove
          </button>
        </div>
      ) : null}
      <div className="od-assistant-composer">
        <textarea
          rows={1}
          data-owner-search
          value={text}
          disabled={Boolean(audio) || recording}
          placeholder={
            empty
              ? "Ask about stock, sales, or catalogue… (press / to focus)"
              : "Reply to Owner AI… (press / to focus)"
          }
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onComposerKeyDown}
        />
        <div className="od-assistant-actions">
          <input
            ref={audioRef}
            type="file"
            accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm"
            disabled={busy || recording || Boolean(text.trim() || image)}
            className="bk-file-hidden"
            aria-label="Attach voice note"
            onChange={(event) => {
              setAudio(event.target.files?.[0] ?? null);
              setImage(null);
              if (imageRef.current) imageRef.current.value = "";
              setToolsOpen(false);
            }}
          />
          <input
            ref={imageRef}
            type="file"
            accept="image/*,.jpg,.jpeg,.png,.webp,.heic"
            disabled={busy || Boolean(audio)}
            className="bk-file-hidden"
            aria-label="Attach SKU photo"
            onChange={(event) => {
              const picked = event.target.files?.[0];
              if (picked) attachImage(picked);
              else setImage(null);
            }}
          />
          <div
            ref={toolsRef}
            className={`od-composer-more${toolsOpen ? " is-open" : ""}`}
            onMouseEnter={() => setToolsOpen(true)}
            onMouseLeave={() => setToolsOpen(false)}
          >
            <button
              type="button"
              className="od-composer-more-trigger"
              disabled={busy}
              aria-label="More composer tools"
              aria-expanded={toolsOpen}
              aria-haspopup="menu"
              title="More"
              onClick={() => setToolsOpen((open) => !open)}
            >
              <span aria-hidden="true">+</span>
            </button>
            <div className="od-composer-more-menu" role="menu" aria-label="Composer tools">
              <button
                type="button"
                className="od-composer-tool od-composer-icon"
                role="menuitem"
                disabled={busy || recording || Boolean(text.trim() || image)}
                aria-label="Record voice note"
                title="Record voice note"
                onClick={() => {
                  setToolsOpen(false);
                  void startRecording();
                }}
              >
                <MicIcon />
              </button>
              <button
                type="button"
                className="od-composer-tool od-composer-icon"
                role="menuitem"
                disabled={busy || Boolean(audio)}
                aria-label="Photo"
                title="Photo"
                onClick={() => {
                  imageRef.current?.click();
                  setToolsOpen(false);
                }}
              >
                <ImageIcon />
              </button>
              {onRefresh ? (
                <button
                  type="button"
                  className="od-composer-tool od-composer-icon"
                  role="menuitem"
                  disabled={busy || deskLoading}
                  aria-label="Refresh"
                  title="Refresh"
                  onClick={() => {
                    onRefresh();
                    setToolsOpen(false);
                  }}
                >
                  <RefreshIcon />
                </button>
              ) : null}
              {onCheckShelf ? (
                <button
                  type="button"
                  className="bk-btn bk-btn-primary od-composer-shelf"
                  role="menuitem"
                  disabled={busy || !canCheckShelf}
                  title="Check shelf"
                  onClick={() => {
                    onCheckShelf();
                    setToolsOpen(false);
                  }}
                >
                  {busy ? "…" : "Shelf"}
                </button>
              ) : null}
            </div>
          </div>
          <button
            type="submit"
            className="bk-btn bk-btn-primary od-composer-send"
            disabled={!composer$.canSend}
            aria-label={busy ? "Sending" : "Send"}
            title={busy ? "Sending…" : "Send"}
          >
            <span aria-hidden="true">{busy ? "…" : <ArrowUpIcon size={16} />}</span>
          </button>
        </div>
      </div>
    </form>
  );

  const suggestionChips = (mode: "hero" | "thread") => {
    const { chips, hiddenCount } = visibleFavorites(
      OWNER_AI_DEFAULT_FAVORITES,
      pinnedIds,
      mode === "hero" && chipsExpanded,
      mode === "thread" ? THREAD_CHIP_LIMIT : undefined,
    );
    const showExtras = mode === "thread" || chipsExpanded;
    return (
      <div
        className={`od-assistant-favorites${mode === "thread" ? " is-thread" : ""}`}
        aria-label={mode === "thread" ? "Suggested follow-ups" : "Suggested Owner AI prompts"}
      >
        <div className="od-assistant-favorite-row">
          {chips.map((fav) => {
            const pinned = pinnedIds.includes(fav.id);
            if (mode === "thread") {
              return (
                <button
                  key={fav.id}
                  type="button"
                  className="od-assistant-suggest od-assistant-suggest-chip"
                  disabled={busy}
                  onClick={() => void runFavorite(fav)}
                >
                  <span className="od-favorite-star" aria-hidden="true">
                    <SparkleIcon size={13} />
                  </span>
                  {fav.label}
                </button>
              );
            }
            return (
              <div key={fav.id} className={`od-assistant-favorite${pinned ? " is-pinned" : ""}`}>
                <button
                  type="button"
                  className="od-assistant-favorite-run"
                  disabled={busy}
                  onClick={() => void runFavorite(fav)}
                >
                  {fav.label}
                </button>
                <button
                  type="button"
                  className="od-assistant-favorite-pin"
                  aria-pressed={pinned}
                  aria-label={pinned ? `Unpin ${fav.label}` : `Pin ${fav.label}`}
                  title={pinned ? "Unpin" : "Pin"}
                  onClick={() => togglePin(fav.id)}
                >
                  <StarIcon size={14} filled={pinned} />
                </button>
              </div>
            );
          })}
          {showExtras ? (
            <button
              type="button"
              className="od-assistant-suggest od-assistant-suggest-chip"
              disabled={busy}
              onClick={() => void onSend("compare today and yesterday", null)}
            >
              <span className="od-suggest-icon" aria-hidden="true">
                <TrendIcon size={14} />
              </span>
              Compare today & yesterday
            </button>
          ) : null}
          {mode === "hero" && chipsExpanded ? (
            <button
              type="button"
              className="od-assistant-suggest"
              disabled={busy}
              onClick={() => void onSend("restock all low Maggi and draft vendor email", null)}
            >
              Restock low Maggi & email vendor
            </button>
          ) : null}
          {mode === "hero" && (hiddenCount > 0 || chipsExpanded) ? (
            <button
              type="button"
              className="od-assistant-more"
              aria-expanded={chipsExpanded}
              onClick={() => setChipsExpanded((open) => !open)}
            >
              {chipsExpanded ? "Fewer" : "More"}
              <span className="od-assistant-more-icon" aria-hidden="true">
                <ChevronDownIcon size={14} />
              </span>
            </button>
          ) : null}
        </div>
        {mode === "hero" && chipsExpanded ? <p className="hint od-assistant-chip-hint">Pin the prompts you use most, using the star on each chip.</p> : null}
      </div>
    );
  };

  const lastAssistantIndex = (() => {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i]?.role === "assistant") return i;
    }
    return -1;
  })();

  return (
    <section
      className={`panel od-assistant${empty ? " is-empty" : " is-active"}`}
      aria-label="Owner chat"
    >
      {onNewChat ? (
        <div className="od-assistant-context">
          <button
            type="button"
            className="od-assistant-new-chat"
            disabled={busy || empty}
            onClick={() => onNewChat()}
          >
            <span aria-hidden="true">+</span> New chat
          </button>
        </div>
      ) : null}
      {sessionHint ? <p className="hint od-assistant-session">{sessionHint}</p> : null}

      <div className={`od-assistant-stage${empty ? " is-empty" : " is-active"}`}>
        {empty ? (
          <div className="od-assistant-canvas">
            <div className="od-assistant-home">
              <div className="od-assistant-home-orb" aria-hidden="true">
                <SparkleIcon size={22} />
              </div>
              <h2 className="od-assistant-home-title">What can I help with on the shelf?</h2>
              <p className="hint od-assistant-home-hint">
                Update SKUs, draft vendor POs, compare daily sales, or add items from a pack photo.
              </p>
            </div>
            {suggestionChips("hero")}
          </div>
        ) : (
          <div className="od-assistant-column">
            <div className="od-assistant-thread" role="log" aria-live="polite">
              {turns.map((turn, index) => {
                const bubble = (
                  <article className={`od-assistant-bubble ${turn.role}`}>
                    <header className="od-assistant-bubble-head">
                      {turn.role === "user" ? "You" : "Assistant"}
                    </header>
                    <p>
                      {splitDownloadLinks(turn.content).map((part, i) =>
                        part.href ? (
                          <a key={i} className="od-assistant-download" href={part.href} download>
                            {part.text}
                          </a>
                        ) : (
                          part.text
                        ),
                      )}
                    </p>
                    {turn.role === "assistant" && turn.instant === true ? (
                      <p className="hint od-assistant-instant">Instant answer</p>
                    ) : null}
                    {turn.activity && turn.activity.length > 0 ? (
                      <ul className="od-assistant-activity">
                        {turn.activity.map((line) => (
                          <li key={`${turn.id}-${line}`}>{line}</li>
                        ))}
                      </ul>
                    ) : null}
                    {turn.cards?.map((card, cardIndex) => (
                      <div key={`${turn.id}-card-${cardIndex}`} className="od-assistant-card" role="group" aria-label={card.title}>
                        <p className="od-assistant-card-title">{card.title}</p>
                        <ul className="od-assistant-card-rows">
                          {card.rows.map((row) => (
                            <li key={row.sku} className="od-assistant-card-row">
                              <div>
                                <strong>{row.name}</strong> <span className="hint">{row.sku}</span>
                                <span className={`bk-chip od-state-${row.state}`}>{row.state_label}</span>
                              </div>
                              <p className="hint">
                                On hand {row.on_hand} · {row.reason === "out_of_stock" ? "out of stock" : "low cover"} · suggest {row.suggested_qty}
                                {row.confidence_percent != null
                                  ? ` · confidence ${row.confidence_percent}%${row.confidence_reason ? ` (${row.confidence_reason})` : ""}`
                                  : ""}
                              </p>
                              <div className="od-assistant-card-actions">
                                {row.actions.map((act) => (
                                  <button
                                    key={`${row.sku}-${act.kind}`}
                                    type="button"
                                    className="bk-btn"
                                    disabled={busy}
                                    onClick={() => {
                                      if (act.action && onRunAction) void onRunAction(act.action, act.label).catch(() => undefined);
                                      else if (act.prompt) setText(act.prompt);
                                    }}
                                  >
                                    {act.label}
                                  </button>
                                ))}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                    {turn.role === "assistant" && index === turns.length - 1 && Array.isArray(turn.suggestions) && turn.suggestions.length > 0 ? (
                      <div className="od-assistant-favorite-row" aria-label="Instant answer follow-ups">
                        {turn.suggestions.map((chip) => (
                          <button
                            key={`${turn.id}-${chip.label}`}
                            type="button"
                            className="od-assistant-suggest od-assistant-suggest-chip"
                            disabled={busy}
                            onClick={() => void onSend(chip.text, null)}
                          >
                            {chip.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {turn.tools && turn.tools.length > 0 ? (
                      <p className="hint od-assistant-tools">{turn.tools.join(" · ")}</p>
                    ) : null}
                  </article>
                );
                if (turn.role === "user") {
                  return (
                    <div key={turn.id} className="od-assistant-user-row">
                      {bubble}
                    </div>
                  );
                }
                return (
                  <div key={turn.id} className="od-assistant-reply-row">
                    <div className="od-assistant-avatar" aria-hidden="true">
                      <SparkleIcon size={14} />
                    </div>
                    <div className="od-assistant-reply-stack">
                      {bubble}
                      {index === lastAssistantIndex && !pendingAction && !recovery && !busy
                        ? suggestionChips("thread")
                        : null}
                    </div>
                  </div>
                );
              })}
              {pendingAction && !recovery ? (
                <div className="od-assistant-confirm" role="group" aria-label="Confirm pending plan">
                  <p>{pendingAction.summary}</p>
                  {planSteps.length > 1 ? (
                    <ol className="od-assistant-plan-steps">
                      {planSteps.map((step, index) => (
                        <li key={`${pendingAction.id}-${index}`}>{step.summary}</li>
                      ))}
                    </ol>
                  ) : null}
                  <div className="od-assistant-actions">
                    <button
                      type="button"
                      className="bk-btn bk-btn-primary"
                      disabled={busy || !onConfirm}
                      onClick={() => void onConfirm?.()}
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      className="bk-btn"
                      disabled={busy || !onCancelPending}
                      onClick={() => void onCancelPending?.()}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
              {recovery ? (
                <div className="od-assistant-recovery" role="group" aria-label="Tool failure recovery">
                  <p>
                    {recovery.tool === "send_vendor_email" ? "Email failed" : "Step failed"} — {recovery.message}
                  </p>
                  {recovery.draft ? (
                    <pre className="od-assistant-draft">
                      {`To: ${recovery.draft.to || "(no email)"}\nSubject: ${recovery.draft.subject}\n\n${recovery.draft.body}`}
                    </pre>
                  ) : null}
                  <div className="od-assistant-actions">
                    {recovery.can_retry ? (
                      <button
                        type="button"
                        className="bk-btn bk-btn-primary"
                        disabled={busy || !onRetryRecovery}
                        onClick={() => void onRetryRecovery?.()}
                      >
                        Retry
                      </button>
                    ) : null}
                    {recovery.draft ? (
                      <button type="button" className="bk-btn" disabled={busy} onClick={() => void copyDraft()}>
                        Copy draft
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="bk-btn"
                      disabled={busy || !onCancelPending}
                      onClick={() => void onCancelPending?.()}
                    >
                      Dismiss
                    </button>
                  </div>
                  {copyNotice ? <p className="hint">{copyNotice}</p> : null}
                </div>
              ) : null}
              {lastAssistantIndex < 0 && !busy ? suggestionChips("thread") : null}
              <div ref={bottomRef} />
            </div>
          </div>
        )}
        <div className={`od-assistant-composer-dock${empty ? " is-empty-dock" : ""}`}>
          {composer}
        </div>
      </div>
    </section>
  );
}

function channelLabel(value: string | null | undefined): string {
  if (value === "whatsapp") return "WhatsApp";
  if (value === "telegram") return "Telegram";
  return "In the app only";
}

function healthTone(ok: boolean, warn = false): "ok" | "warn" | "off" {
  if (ok && !warn) return "ok";
  if (warn) return "warn";
  return "off";
}

type WarmupRunView = { at: string; models: { model: string; ok: boolean; ms: number }[]; error: boolean };
type WarmupStatusView = {
  enabled: boolean;
  disabled_reason: "no_api_key" | "disabled_by_env" | "test" | null;
  keep_warm: string;
  boot: WarmupRunView | null;
  last_keep_warm: WarmupRunView | null;
  next_keep_warm_at: string | null;
};

function warmupRunText(run: WarmupRunView | null): string {
  if (!run) return "Not run yet";
  const when = new Date(run.at).toLocaleString();
  if (run.error) return `${when}, failed`;
  return `${when}: ${run.models.map((m) => `${m.model} ${m.ok ? "ok" : "fail"} ${m.ms}ms`).join(", ") || "no models"}`;
}

/** Read-only view of SIE boot and keep-warm status. */
export function WarmupCard() {
  const [status, setStatus] = useState<WarmupStatusView | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/owner/warmup-status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("status"))))
      .then((body: WarmupStatusView) => live && setStatus(body))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const reasons = { no_api_key: "no AI key set on the host", disabled_by_env: "turned off with SIE_WARM_UP=0", test: "test mode" };
  const keepOff = status?.keep_warm === "off";
  return (
    <section className="panel od-warmup-card" aria-labelledby="warmup-heading">
      <div className="section-head od-section-head">
        <div>
          <h2 id="warmup-heading">AI warm-up</h2>
          <p className="hint">Keeps the AI models ready so the first reply is not slow. Read-only.</p>
        </div>
      </div>
      {failed ? <p className="hint">Could not load warm-up status.</p> : null}
      {!status && !failed ? <p className="hint">Loading...</p> : null}
      {status ? (
        <ul className="od-health-board">
          <li className={`od-health-row tone-${status.enabled ? "ok" : "off"}`}>
            <div className="od-health-main">
              <span className="od-health-label">Boot warm-up</span>
              <span className={`od-badge ${status.enabled ? "ok" : "off"}`}>{status.enabled ? "On" : "Off"}</span>
            </div>
            <p className="hint od-health-detail">
              {status.enabled ? warmupRunText(status.boot) : `Off: ${status.disabled_reason ? reasons[status.disabled_reason] : "unknown"}`}
            </p>
          </li>
          <li className={`od-health-row tone-${keepOff ? "off" : "ok"}`}>
            <div className="od-health-main">
              <span className="od-health-label">Keep-warm</span>
              <span className={`od-badge ${keepOff ? "off" : "ok"}`}>{keepOff ? "Off" : `Every ${status.keep_warm}`}</span>
            </div>
            <p className="hint od-health-detail">
              {keepOff
                ? "Set SIE_KEEP_WARM_MINUTES on the host to keep models warm."
                : `Last run: ${warmupRunText(status.last_keep_warm)}${status.next_keep_warm_at ? `. Next: ${new Date(status.next_keep_warm_at).toLocaleString()}` : ""}`}
            </p>
          </li>
        </ul>
      ) : null}
    </section>
  );
}

type RoutingTierView = { count: number; p50_ms: number | null; p95_ms: number | null };
type RoutingStatsView = {
  tier1: RoutingTierView;
  gemma: RoutingTierView;
  would_be_tier2: RoutingTierView;
  total: number;
  model_calls: number;
  server_time: string;
};

function latencyText(tier: RoutingTierView): string {
  if (tier.p50_ms == null || tier.p95_ms == null) return "no data yet";
  return `p50 ${tier.p50_ms} ms, p95 ${tier.p95_ms} ms`;
}

/** Read-only view of how Owner AI questions were routed since the server started. */
export function AiRoutingCard() {
  const [stats, setStats] = useState<RoutingStatsView | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/owner/ai-routing-stats", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("stats"))))
      .then((body: RoutingStatsView) => live && setStats(body))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const rows: Array<[string, RoutingTierView | undefined]> = [
    ["Instant (tier 1)", stats?.tier1],
    ["Gemma", stats?.gemma],
    ["Would be tier 2", stats?.would_be_tier2],
  ];
  return (
    <section className="panel od-routing-card" aria-labelledby="routing-heading">
      <div className="section-head od-section-head">
        <div>
          <h2 id="routing-heading">AI routing</h2>
          <p className="hint">Counts are kept in memory and reset when the server restarts. Read-only.</p>
        </div>
      </div>
      {failed ? <p className="hint">Could not load routing stats.</p> : null}
      {!stats && !failed ? <p className="hint">Loading...</p> : null}
      {stats ? (
        <ul className="od-health-board">
          {rows.map(([label, tier]) => (
            <li key={label} className="od-health-row tone-ok">
              <div className="od-health-main">
                <span className="od-health-label">{label}</span>
                <span className="od-badge ok">{tier?.count ?? 0}</span>
              </div>
              <p className="hint od-health-detail">{tier ? latencyText(tier) : "no data yet"}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function ChannelsPanel({
  channel,
  upiMissing = false,
  busy,
  onSave,
  onProbe,
  onNotify,
}: {
  channel: ChannelView | null;
  upiMissing?: boolean;
  busy: boolean;
  onSave: (channel: string, telegramChatId: string) => Promise<void>;
  onProbe: () => Promise<void>;
  onNotify: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState(channel?.channel ?? "none");
  const [chatId, setChatId] = useState(channel?.telegramChatId ?? "");
  const seeded = useRef(false);

  useEffect(() => {
    if (!channel || seeded.current) return;
    seeded.current = true;
    setChoice(channel.channel);
    setChatId(channel.telegramChatId ?? "");
  }, [channel]);

  function openEditor() {
    setChoice(channel?.channel ?? "none");
    setChatId(channel?.telegramChatId ?? "");
    setOpen(true);
  }

  const shownChoice = choice || "none";
  const waUi = whatsappUiVisibility({
    outboundConfigured: channel?.whatsappConfigured === true,
    inboundReady: channel?.whatsappInboundReady === true,
    selectedChannel: channel?.channel,
  });
  const emailReady = channel?.emailConfigured === true;
  const emailWarn = Boolean(channel?.emailOnboardingFrom || channel?.emailGap);
  const emailBadge = !emailReady
    ? "not set"
    : channel?.emailOnboardingFrom
      ? "limited (Resend onboarding From)"
      : channel?.emailGap
        ? "gap"
        : "ready";

  const rows: Array<{ label: string; value: string; tone: "ok" | "warn" | "off"; detail?: string | null }> = [
    {
      label: "Owner notes",
      value: channelLabel(channel?.channel),
      tone: channel?.channel && channel.channel !== "none" ? "ok" : "off",
    },
    ...(waUi.inbound
      ? [
          {
            label: "WhatsApp outbound",
            value: channel?.whatsappConfigured ? "ready" : "optional",
            tone: healthTone(Boolean(channel?.whatsappConfigured)),
          },
          {
            label: "WhatsApp inbound",
            value: channel?.whatsappInboundReady ? "ready" : "not ready",
            tone: healthTone(Boolean(channel?.whatsappInboundReady)),
            detail: channel?.whatsappInboundGap,
          },
        ]
      : []),
    {
      label: "Telegram",
      value: channel?.telegramConfigured
        ? channel.telegramInboundReady
          ? "ready"
          : "token set"
        : "not set",
      tone: healthTone(Boolean(channel?.telegramConfigured), Boolean(channel?.telegramConfigured && !channel.telegramInboundReady)),
      detail: channel?.telegramInboundGap,
    },
    {
      label: "Telegram chat",
      value: channel?.telegramChatId || "—",
      tone: channel?.telegramChatId ? "ok" : "off",
    },
    {
      label: "Telegram webhook",
      value: channel?.telegramWebhookUrl || "/api/webhooks/telegram",
      tone: "ok",
    },
    {
      label: "Email (receipts / vendor PO)",
      value: emailBadge,
      tone: healthTone(emailReady, emailWarn),
      detail: channel?.emailGap ?? null,
    },
    {
      label: "Shop UPI ID",
      value: upiMissing ? "not set" : "set",
      tone: upiMissing ? "warn" : "ok",
      detail: upiMissing ? UPI_SETUP_WARNING : null,
    },
  ];

  return (
    <section className="panel od-channel-health" aria-labelledby="channels-heading">
      <div className="section-head od-section-head">
        <div>
          <h2 id="channels-heading">Channel health</h2>
          <p className="hint">
            Customer lists hit Counter plus live Telegram/WhatsApp webhooks. Owner notes use the route below. Receipts and
            vendor PO drafts use email (not SMS) and soft-fail when unset
            {channel?.emailOnboardingFrom ? " or still on Resend’s onboarding From" : ""}. Tokens stay in server env —
            never in the shop.
          </p>
        </div>
        <button type="button" className="bk-btn od-pill" disabled={busy} onClick={openEditor}>
          Edit channel
        </button>
      </div>
      <ul className="od-health-board">
        {rows.map((row) => (
          <li key={row.label} className={`od-health-row tone-${row.tone}`}>
            <div className="od-health-main">
              <span className="od-health-label">{row.label}</span>
              <span className={`od-badge ${row.tone}`}>{row.value}</span>
            </div>
            {row.detail ? <p className="hint od-health-detail">{row.detail}</p> : null}
          </li>
        ))}
      </ul>

      {channel?.gap ? <p className="hint">{channel.gap}</p> : null}

      <div className="row-actions">
        <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => void onProbe()}>
          Check connection
        </button>
        <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => void onNotify()}>
          Send latest note
        </button>
      </div>

      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className={FORM_DIALOG_CLASS} showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>Edit channel</DialogTitle>
            <DialogDescription>Choose how owner notes leave the desk. Tokens stay in the server environment.</DialogDescription>
          </DialogHeader>
          <form
            className="autonomy"
            onSubmit={(event) => {
              event.preventDefault();
              void onSave(shownChoice, chatId)
                .then(() => setOpen(false))
                .catch(() => undefined);
            }}
          >
            <label>
              Channel
              <select value={shownChoice} disabled={busy} onChange={(event) => setChoice(event.target.value)}>
                <option value="none">In the app only</option>
                {waUi.inbound ? <option value="whatsapp">WhatsApp</option> : null}
                <option value="telegram">Telegram</option>
              </select>
            </label>
            <label>
              Telegram chat id
              <input type="text" value={chatId} onChange={(event) => setChatId(event.target.value)} placeholder="123456789" disabled={busy} />
            </label>
            <p className="hint">
              {waUi.inbound ? (
                <>
                  WhatsApp outbound: {channel?.whatsappConfigured ? "ready" : "not set"}. WhatsApp inbound:{" "}
                  {channel?.whatsappInboundReady ? "ready" : "not ready"}.{" "}
                </>
              ) : null}
              Telegram:{" "}
              {channel?.telegramConfigured ? "ready" : "not set"}. Email: {emailBadge}.
              {channel?.emailGap ? ` ${channel.emailGap}` : ""}
              {waUi.inbound && channel?.whatsappInboundGap ? ` ${channel.whatsappInboundGap}` : ""}
              {channel?.gap ? ` ${channel.gap}` : ""}
            </p>
            <DialogFooter>
              <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button className="od-btn od-btn-primary" type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save channel"}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
