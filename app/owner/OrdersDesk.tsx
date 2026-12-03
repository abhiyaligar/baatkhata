"use client";

import { useMemo, useState } from "react";
import { ORDER_STATUS_FILTERS, filterOrders } from "@/lib/analytics";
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

const STATUS_LABEL: Record<string, string> = {
  needs_name: "Needs name",
  needs_clarification: "Needs an answer",
  awaiting_payment_choice: "Choose payment",
  held_for_counter: "At the counter",
  upi_draft: "UPI draft",
  rejected: "Rejected",
};

function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "rejected") return "destructive";
  if (status === "held_for_counter" || status === "upi_draft") return "secondary";
  if (status === "awaiting_payment_choice") return "default";
  return "outline";
}

function when(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function OrdersDesk({ orders }: { orders: DeskOrder[] }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string>("all");
  const filtered = useMemo(() => filterOrders(orders, { query, status }), [orders, query, status]);
  const open = filtered.filter((order) => order.status === "needs_name" || order.status === "needs_clarification" || order.status === "awaiting_payment_choice");
  const held = filtered.filter((order) => order.status === "held_for_counter" || order.status === "upi_draft");
  const rupees = held.reduce((sum, order) => sum + order.totalPaise, 0) / 100;

  return (
    <section className="grid gap-4" aria-labelledby="orders-heading">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Waiting on the customer</CardDescription>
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
            <CardTitle>₹{rupees.toFixed(2)}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle id="orders-heading">Incoming orders</CardTitle>
          <CardDescription>Newest first. Search the list or narrow by status. Counts above follow the filter.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]" role="search">
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">Search</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Customer, list text, or status"
                aria-label="Search orders"
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">Status</span>
              <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter by status">
                {ORDER_STATUS_FILTERS.map((value) => (
                  <option key={value} value={value}>
                    {value === "all" ? "All statuses" : STATUS_LABEL[value] ?? value}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {orders.length === 0 ? (
            <p className="text-muted-foreground">No orders yet. They show up here as soon as a customer sends a list.</p>
          ) : filtered.length === 0 ? (
            <p className="text-muted-foreground">No orders match this search.</p>
          ) : (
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
                      <Badge variant={statusVariant(order.status)}>{STATUS_LABEL[order.status] ?? order.status}</Badge>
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
          )}
        </CardContent>
      </Card>
    </section>
  );
}
