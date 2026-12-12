"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type Option = { sku: string; name: string; pricePaise: number; onHand: number; unit: string; costPaise: number | null };
export type Line = { key: number; search: string; picked: Option | null; qty: string; price: string };
type Payment = "cash" | "upi" | "cod" | "udhaar";

const MAX_LINES = 50;
const EMPTY_LINE = (key: number): Line => ({ key, search: "", picked: null, qty: "1", price: "" });

function rupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

function paiseFrom(text: string): number | null {
  const value = Number(text);
  if (!text.trim() || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

function lineTotal(line: Line): number {
  const qty = Number(line.qty);
  const price = paiseFrom(line.price);
  if (!line.picked || !Number.isFinite(qty) || qty <= 0 || price == null) return 0;
  return Math.round(qty * price);
}

export function ItemSearch({
  shopId,
  line,
  disabled,
  onSearch,
  onPick,
}: {
  shopId: string;
  line: Line;
  disabled: boolean;
  onSearch: (text: string) => void;
  onPick: (option: Option) => void;
}) {
  const [options, setOptions] = useState<Option[]>([]);
  const [open, setOpen] = useState(false);
  const term = line.search.trim();

  useEffect(() => {
    if (!open || !term || line.picked) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(
            `/api/products?shop_id=${encodeURIComponent(shopId)}&q=${encodeURIComponent(term)}&limit=8&offset=0`,
            { cache: "no-store", signal: controller.signal },
          );
          const data = (await res.json().catch(() => ({}))) as { products?: Array<Record<string, unknown>> };
          const list = Array.isArray(data.products) ? data.products : [];
          setOptions(
            list.map((row) => ({
              sku: String(row.sku),
              name: String(row.name),
              pricePaise: Math.round(Number(row.price_paise ?? 0)),
              onHand: Number(row.on_hand ?? 0),
              unit: String(row.unit ?? ""),
              costPaise: row.cost_paise == null ? null : Math.round(Number(row.cost_paise)),
            })),
          );
        } catch {
          /* aborted or failed lookup: keep the previous options */
        }
      })();
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [shopId, term, open, line.picked]);

  return (
    <div className="relative">
      <input
        type="text"
        value={line.search}
        disabled={disabled}
        placeholder="Search item name or SKU"
        aria-label="Item"
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(event) => {
          setOpen(true);
          onSearch(event.target.value);
        }}
      />
      {open && !line.picked && term && options.length > 0 ? (
        <ul className="od-sheet absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded border p-1" role="listbox">
          {options.map((option) => (
            <li key={option.sku} role="option" aria-selected={false}>
              <button
                type="button"
                className="w-full px-2 py-1 text-left"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onPick(option);
                  setOpen(false);
                }}
              >
                {option.name} <span className="hint">({option.sku}, {rupees(option.pricePaise)}, {option.onHand} in stock)</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Owner "Sell at counter" dialog: rings up a sale to a customer the owner served in person. */
export function CounterSaleDialog({
  shopId,
  open,
  onOpenChange,
  onSaved,
}: {
  shopId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (message: string) => void;
}) {
  const nextKey = useRef(1);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [lines, setLines] = useState<Line[]>([EMPTY_LINE(0)]);
  const [payment, setPayment] = useState<Payment>("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = useMemo(() => lines.reduce((sum, line) => sum + lineTotal(line), 0), [lines]);

  function reset() {
    setName("");
    setPhone("");
    setEmail("");
    setLines([EMPTY_LINE(0)]);
    setPayment("cash");
    setError(null);
  }

  function patch(key: number, change: Partial<Line>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...change } : line)));
  }

  async function save(markPaid: boolean) {
    setError(null);
    const picked = lines.filter((line) => line.picked);
    if (picked.length === 0) {
      setError("Add at least one item from the catalogue.");
      return;
    }
    if (picked.length !== lines.filter((line) => line.search.trim() || line.picked).length) {
      setError("Pick each item from the list, or clear the empty line.");
      return;
    }
    const body = {
      shop_id: shopId,
      customer_name: name,
      phone,
      email: email.trim() || undefined,
      payment,
      mark_paid: markPaid,
      lines: picked.map((line) => ({
        sku: line.picked!.sku,
        qty: Number(line.qty),
        unit_price_paise: paiseFrom(line.price) ?? undefined,
      })),
    };
    setBusy(true);
    try {
      const res = await fetch("/api/owner/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; customer_created?: boolean; welcome_email?: string; customer_phone_masked?: string; email_ignored?: boolean };
      if (!res.ok) throw new Error(data.error ?? `Could not save the order (${res.status})`);
      const welcome = data.welcome_email === "sent" ? " Welcome email sent." : "";
      reset();
      onOpenChange(false);
      const phoneNote = data.customer_phone_masked ? ` Filed under ${data.customer_phone_masked}. Check the number: that phone can log in to this customer's account on Telegram.` : "";
      const emailNote = data.email_ignored ? " This customer already exists, so the email was not saved." : "";
      onSaved(`Counter sale saved.${welcome}${emailNote}${phoneNote}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the order");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!busy ? onOpenChange(next) : undefined)}>
      <DialogContent className="od-sheet max-h-[min(90dvh,48rem)] w-full overflow-y-auto rounded-none sm:max-w-2xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Sell at counter</DialogTitle>
          <DialogDescription>
            Ring up a sale for a customer in the shop. Stock and sales update like any other order.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save(false);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              Customer name
              <input type="text" required maxLength={80} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
            </label>
            <label>
              Phone
              <input
                type="tel"
                required
                inputMode="tel"
                placeholder="98765 43210"
                value={phone}
                disabled={busy}
                onChange={(event) => setPhone(event.target.value)}
              />
            </label>
            <label>
              Email (optional)
              <input type="email" value={email} disabled={busy} onChange={(event) => setEmail(event.target.value)} />
            </label>
          </div>

          <div className="grid gap-2">
            <span>Items</span>
            {lines.map((line) => (
              <div key={line.key} className="grid items-start gap-2 sm:grid-cols-[1fr_5rem_6rem_6rem_auto]">
                <ItemSearch
                  shopId={shopId}
                  line={line}
                  disabled={busy}
                  onSearch={(text) => patch(line.key, { search: text, picked: null, price: "" })}
                  onPick={(option) =>
                    patch(line.key, { search: option.name, picked: option, price: (option.pricePaise / 100).toString() })
                  }
                />
                <input
                  type="number"
                  min="0.001"
                  step="any"
                  aria-label="Quantity"
                  value={line.qty}
                  disabled={busy}
                  onChange={(event) => patch(line.key, { qty: event.target.value })}
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  aria-label="Unit price in rupees"
                  value={line.price}
                  disabled={busy}
                  onChange={(event) => patch(line.key, { price: event.target.value })}
                />
                <span className="whitespace-nowrap py-2" aria-label="Line total">
                  {rupees(lineTotal(line))}
                </span>
                <button
                  type="button"
                  className="bk-btn od-pill"
                  disabled={busy || lines.length === 1}
                  onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                >
                  Remove
                </button>
              </div>
            ))}
            <div>
              <button
                type="button"
                className="bk-btn od-pill"
                disabled={busy || lines.length >= MAX_LINES}
                onClick={() => setLines((current) => [...current, EMPTY_LINE(nextKey.current++)])}
              >
                Add item
              </button>
            </div>
            <p className="font-semibold" role="status">
              Order total: {rupees(total)}
            </p>
          </div>

          <label>
            Payment
            <select value={payment} disabled={busy} onChange={(event) => setPayment(event.target.value as Payment)}>
              <option value="cash">Paid now: cash</option>
              <option value="upi">Paid now: UPI</option>
              <option value="cod">Cash on delivery</option>
              <option value="udhaar">Udhaar</option>
            </select>
          </label>

          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </button>
            <button type="submit" className="od-btn od-btn-secondary secondary" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" className="od-btn od-btn-primary" disabled={busy} onClick={() => void save(true)}>
              Save &amp; mark paid
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
