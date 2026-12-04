"use client";

import { useMemo, useState } from "react";
import { ORDER_STATUS_FILTERS, filterOrders } from "@/lib/analytics";
import { orderStatusLabel } from "@/lib/order-labels";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
};

function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "rejected") return "destructive";
  if (status === "held_for_counter" || status === "upi_draft") return "secondary";
  if (status === "awaiting_payment_choice" || status === "confirming_done") return "default";
  return "outline";
}

function when(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function OrdersDesk({ orders, loading = false }: { orders: DeskOrder[]; loading?: boolean }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string>("all");
  const filtered = useMemo(() => filterOrders(orders, { query, status }), [orders, query, status]);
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
          <CardTitle id="orders-heading">Incoming orders</CardTitle>
          <CardDescription>Newest first. Counts above update to match your active filter.</CardDescription>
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

          {loading ? (
            <div className="empty od-next-step" role="status">
              <p className="od-empty-title">Loading orders…</p>
              <p className="od-empty-next">Live counter lists appear here next.</p>
            </div>
          ) : orders.length === 0 ? (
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
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell className="whitespace-nowrap">{when(order.createdAt)}</TableCell>
                      <TableCell>{order.customerName ?? "No name yet"}</TableCell>
                      <TableCell>
                        <Badge variant={statusVariant(order.status)}>{orderStatusLabel(order.status)}</Badge>
                      </TableCell>
                      <TableCell>{order.lineCount}</TableCell>
                      <TableCell className="whitespace-nowrap">{order.totalDisplay}</TableCell>
                      <TableCell className="max-w-sm whitespace-normal">
                        <a href={`/orders/${order.id}`} className="line-clamp-2 break-words">
                          {order.rawText || "Open order"}
                        </a>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
