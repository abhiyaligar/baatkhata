"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ReorderCard } from "../components/ReorderCard";
import { formatRupees, showValue } from "../components/OrderCard";
import { htmlLang } from "../../lib/languages";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

export type DraftView = {
  key: string;
  id: string | null;
  sku: string;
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
  "max-h-[min(90dvh,44rem)] w-full overflow-y-auto sm:max-w-md";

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
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void | Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={FORM_DIALOG_CLASS} showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button type="button" className="secondary" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button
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

export function StockPanel({
  products,
  ledger,
  alerts,
  vendors,
  busy,
  onCreateSku,
  onRestock,
  onAdjustStock,
}: {
  products: Record<string, unknown>[];
  ledger: LedgerRow[];
  alerts: StockAlertView[];
  vendors: VendorView[];
  busy: boolean;
  onCreateSku: (fields: SkuFormFields) => Promise<void>;
  onRestock: (sku: string) => Promise<void>;
  onAdjustStock: (sku: string, onHand: number) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<SkuFormFields>(emptySkuFields());
  const [adjustSku, setAdjustSku] = useState<string | null>(null);
  const [adjustQty, setAdjustQty] = useState("");
  const [restockSku, setRestockSku] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    await onCreateSku(fields);
    setFields(emptySkuFields());
    setOpen(false);
  }

  const adjusting = alerts.find((alert) => alert.sku === adjustSku) ?? null;
  const restocking = alerts.find((alert) => alert.sku === restockSku) ?? null;

  return (
    <div className="grid gap-4">
      <section className="panel od-stock-alerts" aria-labelledby="stock-alerts-heading">
        <div className="od-section-head">
          <div>
            <h2 id="stock-alerts-heading">Stock alerts</h2>
            <p className="hint">
              Out of stock first, then SKUs whose days of cover sit below lead time plus safety. Restock confirms a
              vendor draft (Telegram/email soft-fail if secrets are unset). Adjust sets on-hand without a PO.
            </p>
          </div>
        </div>
        {alerts.length === 0 ? (
          <p className="empty od-alert-clear">No stock alerts.</p>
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
        {alerts.length > 0 ? (
          <div className="table-wrap" style={{ marginTop: "1rem" }}>
            <table>
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Name</th>
                  <th scope="col">On hand</th>
                  <th scope="col">Suggest</th>
                  <th scope="col">Days of cover</th>
                  <th scope="col">Need by</th>
                  <th scope="col">Gap</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map((alert) => {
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
                      <td>{alert.sku}</td>
                      <td>{alert.name}</td>
                      <td>{alert.onHand}</td>
                      <td>{alert.suggestedQty > 0 ? alert.suggestedQty : "—"}</td>
                      <td>{alert.daysCoverDisplay}</td>
                      <td>{alert.horizonDays} days</td>
                      <td>{gap}</td>
                      <td>
                        <Badge variant={alert.reason === "out_of_stock" ? "destructive" : "secondary"}>
                          {alert.reason === "out_of_stock" ? "Out of stock" : "Low cover"}
                        </Badge>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="bk-btn bk-btn-primary od-pill od-pill-primary"
                            disabled={busy}
                            onClick={() => setRestockSku(alert.sku)}
                          >
                            Restock
                          </button>
                          <button
                            type="button"
                            className="bk-btn od-pill"
                            disabled={busy}
                            onClick={() => {
                              setAdjustSku(alert.sku);
                              setAdjustQty(String(alert.onHand));
                            }}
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
          </div>
        ) : null}
        <ConfirmActionDialog
          open={Boolean(restocking)}
          title={restocking ? `Restock ${restocking.sku}?` : "Restock"}
          description={
            restocking
              ? `Creates or confirms a purchase draft${restocking.suggestedQty > 0 ? ` for about ${restocking.suggestedQty} units` : ""}. Vendor Telegram/email sends soft-fail when secrets are unset.`
              : ""
          }
          confirmLabel="Restock now"
          busy={busy}
          onOpenChange={(next) => {
            if (!next && !busy) setRestockSku(null);
          }}
          onConfirm={async () => {
            if (!restocking) return;
            await onRestock(restocking.sku);
            setRestockSku(null);
          }}
        />
        <Dialog
          open={Boolean(adjusting)}
          onOpenChange={(next) => {
            if (!next && !busy) setAdjustSku(null);
          }}
        >
          <DialogContent className={FORM_DIALOG_CLASS} showCloseButton={!busy}>
            <DialogHeader>
              <DialogTitle>{adjusting ? `Adjust ${adjusting.sku}` : "Adjust stock"}</DialogTitle>
              <DialogDescription>
                Sets on-hand and writes an owner_adjust ledger row. Use this for a count correction, not a vendor PO.
              </DialogDescription>
            </DialogHeader>
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!adjusting) return;
                const next = Number(adjustQty);
                if (!Number.isFinite(next) || next < 0) return;
                void onAdjustStock(adjusting.sku, next)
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
              <DialogFooter>
                <button type="button" className="secondary" disabled={busy} onClick={() => setAdjustSku(null)}>
                  Cancel
                </button>
                <button type="submit" disabled={busy}>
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
            <h2 id="stock-heading">Stock</h2>
            <p className="hint">Add a SKU by form, or use the Catalogue AI tab with a product photo.</p>
          </div>
          <button type="button" className="bk-btn bk-btn-primary od-pill od-pill-primary" disabled={busy} onClick={() => setOpen(true)}>
            Add SKU
          </button>
        </div>
        {products.length === 0 ? (
          <p className="empty">No products.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">SKU</th>
                  <th scope="col">Vendor</th>
                  <th scope="col">On hand</th>
                  <th scope="col">Price</th>
                  <th scope="col">Safety days</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product, index) => (
                  <tr key={`${String(product.sku ?? "sku")}-${index}`}>
                    <td>{showValue(product.name)}</td>
                    <td>{showValue(product.sku)}</td>
                    <td>{showValue(product.supplier_name)}</td>
                    <td>{showValue(product.on_hand)}</td>
                    <td>{formatRupees(product.price_paise)}</td>
                    <td>{showValue(product.safety_days)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
      <section className="panel" aria-labelledby="ledger-heading">
        <h2 id="ledger-heading">Stock ledger</h2>
        <p className="hint">Append-only. A hold is negative. A delivery is positive. On hand is the sum of these rows.</p>
        {ledger.length === 0 ? (
          <p className="empty">No ledger rows.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">SKU</th>
                  <th scope="col">Delta</th>
                  <th scope="col">Reason</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((row) => (
                  <tr key={row.id}>
                    <td>{row.createdAt ? new Date(row.createdAt).toLocaleString() : "—"}</td>
                    <td>{row.sku}</td>
                    <td>{row.delta}</td>
                    <td>{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function ShelfPanel({
  drafts,
  busy,
  onCheck,
  onYes,
  onNo,
  onReceive,
  onSendVendor,
}: {
  drafts: DraftView[];
  busy: boolean;
  onCheck: () => void;
  onYes: (id: string) => Promise<void> | void;
  onNo: (id: string) => Promise<void> | void;
  onReceive: (id: string) => Promise<void> | void;
  onSendVendor: (id: string) => Promise<void> | void;
}) {
  const [confirm, setConfirm] = useState<null | {
    id: string;
    kind: "yes" | "no" | "receive" | "send";
  }>(null);

  const confirmCopy: Record<"yes" | "no" | "receive" | "send", { title: string; description: string; label: string }> = {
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
    send: {
      title: "Send PO to vendor?",
      description: "Retries the Telegram or email purchase-order draft for this confirmed purchase.",
      label: "Send to vendor",
    },
  };

  return (
    <section className="panel" aria-labelledby="drafts-heading" aria-busy={busy}>
      <div className="section-head">
        <h2 id="drafts-heading">Reorder drafts</h2>
        <button type="button" disabled={busy} onClick={onCheck}>
          Check shelf
        </button>
      </div>
      <p className="hint">
        Confirm or reject pending drafts in a dialog. Send to vendor retries the PO message. Mark delivered records stock.
      </p>
      {drafts.length === 0 ? (
        <p className="empty">No reorder drafts.</p>
      ) : (
        <div className="reorder-list">
          {drafts.map((draft, index) => (
            <ReorderCard
              key={`${draft.key}-${index}`}
              id={draft.id}
              sku={draft.sku}
              supplierName={draft.supplierName}
              explanation={draft.explanation}
              confidence={draft.confidence}
              suggestedQty={draft.suggestedQty}
              costPaise={draft.costPaise}
              status={draft.status}
              disabled={busy}
              onYes={(id) => setConfirm({ id, kind: "yes" })}
              onNo={(id) => setConfirm({ id, kind: "no" })}
              onReceive={(id) => setConfirm({ id, kind: "receive" })}
              onSendVendor={(id) => setConfirm({ id, kind: "send" })}
            />
          ))}
        </div>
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
            if (confirm.kind === "yes") await onYes(confirm.id);
            else if (confirm.kind === "no") await onNo(confirm.id);
            else if (confirm.kind === "receive") await onReceive(confirm.id);
            else await onSendVendor(confirm.id);
          }}
        />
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

export function VendorsPanel({
  vendors,
  products,
  busy,
  onCreate,
  onSave,
  onAssign,
}: {
  vendors: VendorView[];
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
            <button type="button" disabled={busy} onClick={openCreate}>
              Add vendor
            </button>
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-3">
          {vendors.length === 0 ? <p className="empty">No vendors.</p> : null}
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
                <button type="button" className="secondary" disabled={busy} onClick={() => openEdit(vendor)}>
                  Edit
                </button>
                <button type="button" className="secondary" disabled={busy} onClick={() => openAssign(vendor)}>
                  Assign SKU
                </button>
              </div>
            </article>
          ))}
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
              <button type="button" className="secondary" disabled={busy} onClick={() => setCreateOpen(false)}>
                Cancel
              </button>
              <button type="submit" disabled={busy}>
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
                  className="secondary"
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
                <button type="button" className="secondary" disabled={busy} onClick={() => setEditId(null)}>
                  Cancel
                </button>
                <button type="submit" disabled={busy}>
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
                <button type="button" className="secondary" disabled={busy} onClick={() => setAssignId(null)}>
                  Cancel
                </button>
                <button type="submit" disabled={busy || !sku}>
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

export function MessagesPanel({
  messages,
  ownerPhone,
  hrefFor,
}: {
  messages: Array<{ id: string; direction: string; body: string; blocked: boolean; language?: string }>;
  ownerPhone: string | null;
  hrefFor: (phone: string, body: string) => string | null;
}) {
  return (
    <section className="panel" aria-labelledby="messages-heading">
      <h2 id="messages-heading">Owner messages</h2>
      {messages.length === 0 ? (
        <p className="empty">No owner messages.</p>
      ) : (
        <ul className="owner-messages">
          {messages.map((message, index) => {
            const outbound = message.direction === "out" || message.direction === "outbound";
            const href = ownerPhone && outbound && !message.blocked ? hrefFor(ownerPhone, message.body) : null;
            const who = outbound ? "Out" : message.direction === "in" || message.direction === "inbound" ? "In" : message.direction || "Message";
            const lang = htmlLang(message.language);
            return (
              <li key={`${message.id}-${index}`} className={message.blocked ? "owner-message blocked" : "owner-message"}>
                <header className="bubble-head">
                  <span className="who">{who}</span>
                  {message.blocked ? <span className="blocked-label">Blocked</span> : null}
                </header>
                <p className="body" lang={lang ?? undefined}>{message.body}</p>
                {href ? (
                  <a href={href} target="_blank" rel="noreferrer">Open in WhatsApp</a>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function AnalyticsPanel({ analytics }: { analytics: AnalyticsView | null }) {
  if (!analytics || !analytics.sales) {
    return (
      <section className="panel" aria-labelledby="analytics-heading">
        <h2 id="analytics-heading">Analytics</h2>
        <p className="empty">No analytics yet.</p>
      </section>
    );
  }
  const { sales, daily, topSkus, cover, alertCount } = analytics;
  return (
    <div className="grid gap-4">
      {daily ? (
        <section className="panel" aria-labelledby="daily-sales-heading">
          <h2 id="daily-sales-heading">Daily sales snapshot</h2>
          <p className="hint">
            Shop day {daily.day} (Asia/Kolkata). Units from sales_daily written at payment; order value is held and UPI
            drafts that day.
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
          Last {sales.windowDays} days ({sales.startDay} → {sales.endDay}). Units come from sales_daily. Order value is held and UPI drafts in that window.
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
          <Card size="sm">
            <CardHeader>
              <CardDescription>Stock alerts</CardDescription>
              <CardTitle>{alertCount}</CardTitle>
            </CardHeader>
          </Card>
        </div>
      </section>

      <section className="panel" aria-labelledby="top-skus-heading">
        <h2 id="top-skus-heading">Top SKUs</h2>
        {topSkus.length === 0 ? (
          <p className="empty">No sales.</p>
        ) : (
          <div className="table-wrap">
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
                {topSkus.map((row) => (
                  <tr key={row.sku}>
                    <td>{row.sku}</td>
                    <td>{row.name}</td>
                    <td>{row.weekQty}</td>
                    <td>{Math.round(row.avgDaily * 100) / 100}</td>
                    <td>{row.daysCoverDisplay}</td>
                    <td>{row.shouldReorder ? <Badge variant="secondary">Reorder</Badge> : <Badge variant="outline">OK</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="cover-heading">
        <h2 id="cover-heading">Days of cover</h2>
        <p className="hint">On hand ÷ average daily sales over the same seven-day window the shelf check uses.</p>
        {cover.length === 0 ? (
          <p className="empty">No products.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">On hand</th>
                  <th scope="col">Avg daily</th>
                  <th scope="col">Days of cover</th>
                  <th scope="col">Need by</th>
                  <th scope="col">Confidence</th>
                </tr>
              </thead>
              <tbody>
                {cover.map((row) => (
                  <tr key={row.sku}>
                    <td>{row.sku}</td>
                    <td>{row.onHand}</td>
                    <td>{Math.round(row.avgDaily * 100) / 100}</td>
                    <td>{row.daysCoverDisplay}</td>
                    <td>{row.horizonDays}</td>
                    <td>{Math.round(row.confidence * 100) / 100}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function AutonomyPanel({
  vendors,
  enabled,
  supplierId,
  maxRupees,
  minConfidence,
  busy,
  onEnabled,
  onSupplier,
  onMax,
  onMin,
  onSubmit,
}: {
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
        <button type="button" disabled={busy} onClick={() => setOpen(true)}>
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
            <DialogFooter>
              <button type="button" className="secondary" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export function ActivityPanel({ rows }: { rows: ActivityRow[] }) {
  const catalogueCount = rows.filter((row) => isCatalogueActivity(row.action)).length;
  const trustCount = rows.filter((row) => isTrustEmailActivity(row.action)).length;
  const auditCount = rows.filter((row) => isOpsAuditActivity(row.action)).length;
  return (
    <section className="panel" aria-labelledby="activity-heading">
      <h2 id="activity-heading">Activity</h2>
      <p className="hint">
        Ops audit for catalogue, stock, and mail (receipt / reset / vendor PO drafts). Soft-fail mail rows show as
        skipped when secrets are unset. Latest {rows.length} rows
        {catalogueCount > 0 ? ` · ${catalogueCount} catalogue/stock` : ""}
        {trustCount > 0 ? ` · ${trustCount} mail` : ""}
        {auditCount > 0 ? ` · ${auditCount} highlighted` : ""}.
      </p>
      {rows.length === 0 ? (
        <p className="empty">No activity yet.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">Action</th>
                <th scope="col">Detail</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isCatalogue = isCatalogueActivity(row.action);
                const isTrust = isTrustEmailActivity(row.action);
                const emphasized = isOpsAuditActivity(row.action);
                return (
                  <tr
                    key={row.id}
                    className={isCatalogue ? "activity-catalogue" : isTrust ? "activity-trust" : undefined}
                  >
                    <td>{row.createdAt ? new Date(row.createdAt).toLocaleString() : "—"}</td>
                    <td>{row.actor}</td>
                    <td>
                      <span className={emphasized ? "activity-action-emphasis" : undefined} title={row.action}>
                        {formatActivityAction(row.action)}
                      </span>
                    </td>
                    <td>{formatActivityDetail(row.detail)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  createdAt: string;
};

export function CustomersPanel({ customers }: { customers: CustomerRow[] }) {
  return (
    <section className="panel" aria-labelledby="customers-heading">
      <h2 id="customers-heading">Customers</h2>
      <p className="hint">Name, contact number, and email from Counter sign-up and chat peers.</p>
      {customers.length === 0 ? (
        <p className="empty">No customers yet.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Contact number</th>
                <th scope="col">Email</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((customer) => (
                <tr key={customer.id}>
                  <td>{customer.name || "—"}</td>
                  <td>{customer.phone || "—"}</td>
                  <td>{customer.email || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export type AssistantTurn = {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools?: string[];
};

export function CatalogueAssistantPanel({
  busy,
  turns,
  onSend,
}: {
  busy: boolean;
  turns: AssistantTurn[];
  onSend: (text: string, image: File | null) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, busy]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next = text.trim();
    if (!next && !image) return;
    await onSend(next, image);
    setText("");
    setImage(null);
    if (imageRef.current) imageRef.current.value = "";
  }

  return (
    <section className="panel od-assistant" aria-labelledby="catalogue-ai-heading">
      <h2 id="catalogue-ai-heading">Catalogue AI</h2>
      <p className="hint">
        Chat to create or update SKUs, bulk-import brand lists, link vendors, retire QA junk, refresh staple brand
        aliases, set substitute groups for OOS alternatives, or say “undo” for the last change. Send a pack photo —
        if price or stock is missing, the assistant asks before calling tools.
      </p>
      <div className="od-assistant-thread" role="log" aria-live="polite">
        {turns.length === 0 ? (
          <p className="empty">
            Try “Add Fortune atta as ATTA-FORTUNE at ₹240, group atta”, paste several brand SKUs, “set substitute
            groups for rice brands”, link a vendor, or “undo” — or attach a product photo.
          </p>
        ) : (
          turns.map((turn) => (
            <article key={turn.id} className={`od-assistant-bubble ${turn.role}`}>
              <header>{turn.role === "user" ? "You" : "Assistant"}</header>
              <p>{turn.content}</p>
              {turn.tools && turn.tools.length > 0 ? (
                <p className="hint od-assistant-tools">{turn.tools.join(" · ")}</p>
              ) : null}
            </article>
          ))
        )}
        {busy ? <p className="hint">Working with catalogue tools…</p> : null}
        <div ref={bottomRef} />
      </div>
      <form className="od-assistant-form" onSubmit={(event) => void submit(event)}>
        {image ? (
          <div className="bk-composer-attach">
            <span className="bk-chip">Image · {image.name}</span>
            <button
              type="button"
              className="bk-btn"
              disabled={busy}
              onClick={() => {
                setImage(null);
                if (imageRef.current) imageRef.current.value = "";
              }}
            >
              Clear
            </button>
          </div>
        ) : null}
        <textarea
          rows={2}
          value={text}
          disabled={busy}
          placeholder="Describe the SKU, or ask to update one…"
          onChange={(event) => setText(event.target.value)}
        />
        <div className="od-assistant-actions">
          <input
            ref={imageRef}
            type="file"
            accept="image/*,.jpg,.jpeg,.png,.webp,.heic"
            disabled={busy}
            className="bk-file-hidden"
            aria-label="Attach SKU photo"
            onChange={(event) => setImage(event.target.files?.[0] ?? null)}
          />
          <button type="button" className="bk-btn" disabled={busy} onClick={() => imageRef.current?.click()}>
            Photo
          </button>
          <button type="submit" className="bk-btn bk-btn-primary" disabled={busy || (!text.trim() && !image)}>
            {busy ? "Sending…" : "Send"}
          </button>
        </div>
      </form>
    </section>
  );
}

function channelLabel(value: string | null | undefined): string {
  if (value === "whatsapp") return "WhatsApp";
  if (value === "telegram") return "Telegram";
  return "In the app only";
}

export function ChannelsPanel({
  channel,
  busy,
  onSave,
  onProbe,
  onNotify,
}: {
  channel: ChannelView | null;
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

  return (
    <section className="panel" aria-labelledby="channels-heading">
      <div className="section-head">
        <h2 id="channels-heading">WhatsApp or Telegram</h2>
        <button type="button" disabled={busy} onClick={openEditor}>
          Edit channel
        </button>
      </div>
      <p className="hint">
        Customer lists arrive on the counter and via live Telegram/WhatsApp webhooks into the same extract/match/pay
        agent. Owner notes use the channel below. Tokens stay in the server environment
        (`TELEGRAM_BOT_TOKEN`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`) and are never saved in
        the shop. Telegram soft-fails when its token is missing; WhatsApp Cloud stays optional until Meta secrets are set.
        Receipts and vendor PO drafts use email (not SMS) via `MAIL_FROM` + Resend/SendGrid — also soft-fail when unset or
        domain-limited.
      </p>
      <dl className="facts">
        <dt>Channel</dt>
        <dd>{channelLabel(channel?.channel)}</dd>
        <dt>Telegram chat</dt>
        <dd>{channel?.telegramChatId || "—"}</dd>
        <dt>Telegram webhook</dt>
        <dd>{channel?.telegramWebhookUrl || "/api/webhooks/telegram"}</dd>
        <dt>WhatsApp outbound</dt>
        <dd>{channel?.whatsappConfigured ? "ready" : "not set"}</dd>
        <dt>WhatsApp inbound</dt>
        <dd>{channel?.whatsappInboundReady ? "ready" : "not ready"}</dd>
        <dt>Telegram</dt>
        <dd>{channel?.telegramConfigured ? (channel.telegramInboundReady ? "ready" : "token set") : "not set"}</dd>
        <dt>Email (receipts / vendor PO)</dt>
        <dd>
          {!channel?.emailConfigured
            ? "not set"
            : channel.emailOnboardingFrom
              ? "limited (Resend onboarding From)"
              : "ready"}
        </dd>
      </dl>
      {channel?.emailGap ? <p className="hint">{channel.emailGap}</p> : null}
      {channel?.telegramInboundGap ? <p className="hint">{channel.telegramInboundGap}</p> : null}
      {channel?.whatsappInboundGap ? <p className="hint">{channel.whatsappInboundGap}</p> : null}
      {channel?.gap ? <p className="hint">{channel.gap}</p> : null}
      <div className="row-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => void onProbe()}>
          Check connection
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => void onNotify()}>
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
                <option value="whatsapp">WhatsApp</option>
                <option value="telegram">Telegram</option>
              </select>
            </label>
            <label>
              Telegram chat id
              <input type="text" value={chatId} onChange={(event) => setChatId(event.target.value)} placeholder="123456789" disabled={busy} />
            </label>
            <p className="hint">
              WhatsApp outbound: {channel?.whatsappConfigured ? "ready" : "not set"}. WhatsApp inbound:{" "}
              {channel?.whatsappInboundReady ? "ready" : "not ready"}. Telegram:{" "}
              {channel?.telegramConfigured ? "ready" : "not set"}. Email:{" "}
              {!channel?.emailConfigured
                ? "not set"
                : channel.emailOnboardingFrom
                  ? "limited (verify domain, then set MAIL_FROM)"
                  : "ready"}
              .
              {channel?.emailGap ? ` ${channel.emailGap}` : ""}
              {channel?.whatsappInboundGap ? ` ${channel.whatsappInboundGap}` : ""}
              {channel?.gap ? ` ${channel.gap}` : ""}
            </p>
            <DialogFooter>
              <button type="button" className="secondary" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save channel"}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
