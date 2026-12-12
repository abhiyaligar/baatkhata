"use client";

import { useMemo, useState } from "react";
import { ORDER_STATUS_FILTERS } from "@/lib/analytics";
import { orderStatusLabel } from "@/lib/order-labels";
import { availableOwnerActions, type OwnerOrderAction } from "@/lib/rules/order-lifecycle";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AddExpenseDialog } from "./AddExpenseDialog";
import { BuyAtCounterDialog } from "./BuyAtCounterDialog";
import { CounterSaleDialog } from "./CounterSaleDialog";
import { Pager } from "./table-view";
import { useServerPage } from "./use-server-page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type DeskOrder = {
  id: string;
  status: string;
  customerName: string | null;
  totalDisplay: string;
  totalPaise: number;
  lineCount: number;
  rawText: string;
  createdAt: string;
  fulfillment?: string;
  deliveryNote?: string | null;
};

export function mapOrder(raw: Record<string, unknown>): DeskOrder {
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    status: typeof raw.status === "string" ? raw.status : "",
    customerName: typeof raw.customer_name === "string" ? raw.customer_name : null,
    totalDisplay: typeof raw.total_display === "string" ? raw.total_display : "₹0.00",
    totalPaise: typeof raw.total_paise === "number" ? raw.total_paise : Number(raw.total_paise ?? 0),
    lineCount: typeof raw.line_count === "number" ? raw.line_count : Number(raw.line_count ?? 0),
    rawText: typeof raw.raw_text === "string" ? raw.raw_text : "",
    createdAt: typeof raw.created_at === "string" ? raw.created_at : "",
    fulfillment: raw.fulfillment === "delivery" ? "delivery" : "pickup",
    deliveryNote: typeof raw.delivery_note === "string" ? raw.delivery_note : null,
  };
}

function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "rejected") return "destructive";
  if (status === "held_for_counter" || status === "upi_draft" || status === "on_credit") return "secondary";
  if (status === "awaiting_payment_choice" || status === "confirming_done") return "default";
  return "outline";
}

function when(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

const ACTION_LABEL: Record<OwnerOrderAction, string> = {
  confirm: "Confirm",
  mark_paid: "Mark paid",
  cancel: "Cancel",
  put_on_credit: "Put on udhaar",
};

export function OrdersDesk({
  shopId,
  loading: deskLoading = false,
  upiMissing = false,
  onChanged,
  refreshKey = 0,
}: {
  shopId: string | null;
  loading?: boolean;
  /** The shop UPI ID is empty or the placeholder: UPI drafts cannot pay the owner. */
  upiMissing?: boolean;
  onChanged?: () => void;
  refreshKey?: number;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string>("all");
  const params = useMemo(() => ({ status }), [status]);
  const list = useServerPage({
    url: "/api/orders",
    shopId,
    listKey: "orders",
    map: mapOrder,
    query,
    params,
    refreshKey,
  });
  const loading = deskLoading || (list.loading && list.rows.length === 0);
  const orders = useMemo(() => list.rows.filter((order) => order.id), [list.rows]);
  const [working, setWorking] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saleOpen, setSaleOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  const [messaging, setMessaging] = useState<{ id: string; text: string } | null>(null);

  async function call(url: string, body: Record<string, unknown>, done: string, key: string) {
    setWorking(key);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      setNotice(done);
      list.reload();
      onChanged?.();
      return true;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Request failed");
      return false;
    } finally {
      setWorking(null);
    }
  }

  function act(order: DeskOrder, action: OwnerOrderAction) {
    if (action === "cancel" && !window.confirm("Cancel this order? Held stock goes back on the shelf.")) return;
    void call(
      `/api/owner/orders/${order.id}`,
      { action },
      `${ACTION_LABEL[action]} done.`,
      `${order.id}:${action}`,
    );
  }

  async function sendMessage() {
    if (!messaging) return;
    const ok = await call(
      `/api/owner/orders/${messaging.id}/message`,
      { message: messaging.text },
      "Message sent to the customer.",
      `${messaging.id}:message`,
    );
    if (ok) setMessaging(null);
  }

  const filtered = orders;
  const open = filtered.filter(
    (order) =>
      order.status === "needs_name" ||
      order.status === "needs_clarification" ||
      order.status === "confirming_done" ||
      order.status === "awaiting_payment_choice",
  );
  const held = filtered.filter((order) => order.status === "held_for_counter" || order.status === "upi_draft");
  const rupees = held.reduce((sum, order) => sum + order.totalPaise, 0) / 100;

  return (
    <section className="grid gap-4" aria-labelledby="orders-heading" aria-busy={loading}>
      {shopId ? (
        <CounterSaleDialog
          shopId={shopId}
          open={saleOpen}
          onOpenChange={setSaleOpen}
          onSaved={(message) => {
            setNotice(message);
            list.reload();
            onChanged?.();
          }}
        />
      ) : null}
      {shopId ? (
        <BuyAtCounterDialog
          shopId={shopId}
          open={buyOpen}
          onOpenChange={setBuyOpen}
          onSaved={(message) => {
            setNotice(message);
            onChanged?.();
          }}
        />
      ) : null}
      {shopId ? (
        <AddExpenseDialog
          shopId={shopId}
          open={expenseOpen}
          onOpenChange={setExpenseOpen}
          onSaved={(message) => {
            setNotice(message);
            onChanged?.();
          }}
        />
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Waiting on customer</CardDescription>
            <CardTitle>{open.length}</CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Held or UPI draft</CardDescription>
            <CardTitle>{held.length}</CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Value of held orders</CardDescription>
            <CardTitle className="od-kpi-value-brand">₹{rupees.toFixed(2)}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle id="orders-heading">Incoming orders</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="bk-btn od-pill"
                disabled={!shopId}
                onClick={() => setSaleOpen(true)}
              >
                Sell at counter
              </button>
              <button
                type="button"
                className="bk-btn od-pill"
                disabled={!shopId}
                onClick={() => setBuyOpen(true)}
              >
                Buy at counter
              </button>
              <button
                type="button"
                className="bk-btn od-pill"
                disabled={!shopId}
                onClick={() => setExpenseOpen(true)}
              >
                Add expense
              </button>
            </div>
          </div>
          <CardDescription>
            {list.total} matching, newest first. The counts above cover the page you are viewing.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="od-sticky-filters" role="search">
            <label className="od-filter-field">
              <span>Search</span>
              <input
                type="search"
                data-owner-search
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Customer, list text, or status — press /"
                aria-label="Search orders"
              />
            </label>
            <label className="od-filter-field od-filter-compact">
              <span>Status</span>
              <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter by status">
                {ORDER_STATUS_FILTERS.map((value) => (
                  <option key={value} value={value}>
                    {value === "all" ? "All statuses" : orderStatusLabel(value)}
                  </option>
                ))}
              </select>
            </label>
          </div>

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
          {messaging ? (
            <form
              className="od-filter-field"
              onSubmit={(event) => {
                event.preventDefault();
                void sendMessage();
              }}
            >
              <span>Message to customer</span>
              <input
                type="text"
                maxLength={500}
                value={messaging.text}
                onChange={(event) => setMessaging({ id: messaging.id, text: event.target.value })}
                aria-label="Message to customer"
              />
              <button type="submit" className="bk-btn od-pill" disabled={working !== null || !messaging.text.trim()}>
                Send
              </button>
              <button type="button" className="bk-btn od-pill" onClick={() => setMessaging(null)}>
                Close
              </button>
            </form>
          ) : null}

          {loading ? (
            <div className="empty od-next-step" role="status">
              <p className="od-empty-title">Loading orders…</p>
              <p className="od-empty-next">Live counter lists appear here next.</p>
            </div>
          ) : list.total === 0 && !query.trim() && status === "all" ? (
            <div className="empty od-next-step" role="status">
              <p className="od-empty-title">No sales today</p>
              <p className="od-empty-next">They show up as soon as a customer sends a list on Counter.</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="empty od-next-step" role="status">
              <p className="od-empty-title">No orders match</p>
              <p className="od-empty-next">Clear search or switch status to All.</p>
            </div>
          ) : (
            <div className="od-dense-table">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Lines</TableHead>
                    <TableHead>Total</TableHead>
                    <TableHead>List</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell className="whitespace-nowrap">{when(order.createdAt)}</TableCell>
                      <TableCell>{order.customerName ?? "No name yet"}</TableCell>
                      <TableCell>
                        <Badge variant={statusVariant(order.status)}>{orderStatusLabel(order.status)}</Badge>
                        {upiMissing && order.status === "upi_draft" ? (
                          <p className="hint whitespace-normal od-upi-warning" role="note">
                            UPI ID not set: this payment cannot reach you. <a href="/settings">Set it in Settings</a>
                          </p>
                        ) : null}
                        {order.fulfillment === "delivery" ? (
                          <p className="hint whitespace-normal">Delivery{order.deliveryNote ? `: ${order.deliveryNote}` : ""}</p>
                        ) : null}
                      </TableCell>
                      <TableCell>{order.lineCount}</TableCell>
                      <TableCell className="whitespace-nowrap">{order.totalDisplay}</TableCell>
                      <TableCell className="max-w-sm whitespace-normal">
                        <a href={`/orders/${order.id}`} className="line-clamp-2 break-words">
                          {order.rawText || "Open order"}
                        </a>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="flex flex-wrap gap-1">
                          {availableOwnerActions(order.status)
                            .filter((action) => action !== "cancel")
                            .map((action) => (
                              <button
                                key={action}
                                type="button"
                                className="bk-btn od-pill"
                                disabled={working !== null}
                                onClick={() => act(order, action)}
                              >
                                {ACTION_LABEL[action]}
                              </button>
                            ))}
                          <button
                            type="button"
                            className="bk-btn od-pill"
                            disabled={working !== null}
                            onClick={() => setMessaging({ id: order.id, text: "" })}
                          >
                            Message
                          </button>
                          {availableOwnerActions(order.status).includes("cancel") ? (
                            <button
                              type="button"
                              className="bk-btn od-pill od-btn-danger"
                              disabled={working !== null}
                              onClick={() => act(order, "cancel")}
                            >
                              Cancel
                            </button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <Pager
            page={list.page}
            onPage={list.setPage}
            pageSize={list.pageSize}
            onPageSize={list.setPageSize}
            label="Order pages"
          />
        </CardContent>
      </Card>
    </section>
  );
}
