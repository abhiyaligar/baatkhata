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
import { ItemSearch, type Line } from "./CounterSaleDialog";

type Vendor = { id: string; name: string };
type Payment = "cash" | "upi" | "credit";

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
  const cost = paiseFrom(line.price);
  if (!line.picked || !Number.isFinite(qty) || qty <= 0 || cost == null) return 0;
  return Math.round(qty * cost);
}

/** Owner "Buy at counter" dialog: records stock bought from a supplier. Stock, cost and vendor dues update together. */
export function BuyAtCounterDialog({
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
  const [supplier, setSupplier] = useState("");
  const [matches, setMatches] = useState<Vendor[]>([]);
  const [checked, setChecked] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [addToList, setAddToList] = useState(true);
  const [lines, setLines] = useState<Line[]>([EMPTY_LINE(0)]);
  const [payment, setPayment] = useState<Payment>("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typed = supplier.trim();
  const total = useMemo(() => lines.reduce((sum, line) => sum + lineTotal(line), 0), [lines]);
  // The vendor list is searched as the owner types. A name that equals a listed vendor means that vendor.
  const existing = matches.find((vendor) => vendor.name.toLowerCase() === typed.toLowerCase()) ?? null;
  const notInList = typed !== "" && checked === typed && !existing;

  useEffect(() => {
    if (!open || !typed) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(
            `/api/suppliers?shop_id=${encodeURIComponent(shopId)}&q=${encodeURIComponent(typed)}&limit=8&offset=0`,
            { cache: "no-store", signal: controller.signal },
          );
          const data = (await res.json().catch(() => ({}))) as { vendors?: Array<Record<string, unknown>> };
          const list = Array.isArray(data.vendors) ? data.vendors : [];
          setMatches(list.map((row) => ({ id: String(row.id), name: String(row.name) })));
          setChecked(typed);
        } catch {
          /* aborted or failed lookup: keep the previous matches */
        }
      })();
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [shopId, typed, open]);

  function reset() {
    setSupplier("");
    setMatches([]);
    setChecked(null);
    setAddToList(true);
    setLines([EMPTY_LINE(0)]);
    setPayment("cash");
    setError(null);
  }

  function patch(key: number, change: Partial<Line>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...change } : line)));
  }

  async function save() {
    setError(null);
    if (!typed) {
      setError("Enter the supplier name.");
      return;
    }
    const picked = lines.filter((line) => line.picked);
    if (picked.length === 0) {
      setError("Add at least one item from the catalogue.");
      return;
    }
    if (picked.length !== lines.filter((line) => line.search.trim() || line.picked).length) {
      setError("Pick each item from the list, or clear the empty line.");
      return;
    }
    if (picked.some((line) => paiseFrom(line.price) == null)) {
      setError("Enter the unit cost for every item.");
      return;
    }
    if (checked !== typed) {
      setError("Checking the vendor list. Try again in a moment.");
      return;
    }
    if (payment === "credit" && notInList && !addToList) {
      setError("On credit needs a supplier from your vendor list. Tick Add to vendor list, or choose cash or UPI.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/owner/counter-purchase", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          shop_id: shopId,
          ...(existing ? { vendor_id: existing.id } : { supplier_name: typed, add_to_vendor_list: addToList }),
          payment,
          lines: picked.map((line) => ({
            sku: line.picked!.sku,
            qty: Number(line.qty),
            unit_cost_paise: paiseFrom(line.price),
          })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        purchase?: { total_paise: number; vendor_created: boolean; vendor_balance_paise: number | null; supplier_name: string };
      };
      if (!res.ok) throw new Error(data.error ?? `Could not save the purchase (${res.status})`);
      const done = data.purchase;
      reset();
      onOpenChange(false);
      const owed =
        done && done.vendor_balance_paise != null
          ? payment === "credit"
            ? ` The shop now owes ${done.supplier_name} ${rupees(done.vendor_balance_paise)}.`
            : ""
          : "";
      const added = done?.vendor_created ? ` ${done.supplier_name} was added to your vendor list.` : "";
      onSaved(`Purchase saved${done ? ` (${rupees(done.total_paise)})` : ""}. Stock and item costs are updated.${owed}${added}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the purchase");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!busy ? onOpenChange(next) : undefined)}>
      <DialogContent className="od-sheet max-h-[min(90dvh,48rem)] w-full overflow-y-auto rounded-none sm:max-w-2xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Buy at counter</DialogTitle>
          <DialogDescription>
            Record stock you bought from a supplier. Stock goes up, each item&apos;s cost becomes the unit cost you enter, and credit purchases add to what you owe the vendor.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="relative">
            <label>
              Supplier
              <input
                type="text"
                required
                maxLength={80}
                autoComplete="off"
                placeholder="Pick a vendor or type a new name"
                value={supplier}
                disabled={busy}
                onFocus={() => setListOpen(true)}
                onBlur={() => setTimeout(() => setListOpen(false), 150)}
                onChange={(event) => {
                  setListOpen(true);
                  setSupplier(event.target.value);
                }}
              />
            </label>
            {listOpen && typed && matches.length > 0 && !existing ? (
              <ul className="od-sheet absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded border p-1" role="listbox">
                {matches.map((vendor) => (
                  <li key={vendor.id} role="option" aria-selected={false}>
                    <button
                      type="button"
                      className="w-full px-2 py-1 text-left"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setSupplier(vendor.name);
                        setListOpen(false);
                      }}
                    >
                      {vendor.name}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {notInList ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={addToList} disabled={busy} onChange={(event) => setAddToList(event.target.checked)} />
              Add to vendor list
            </label>
          ) : null}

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
                    patch(line.key, { search: option.name, picked: option, price: option.costPaise != null ? (option.costPaise / 100).toString() : "" })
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
                  aria-label="Unit cost in rupees"
                  placeholder="Unit cost"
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
              Purchase total: {rupees(total)}
            </p>
          </div>

          <label>
            Payment
            <select value={payment} disabled={busy} onChange={(event) => setPayment(event.target.value as Payment)}>
              <option value="cash">Paid now (cash)</option>
              <option value="upi">Paid now (UPI)</option>
              <option value="credit">On credit</option>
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
            <button type="submit" className="od-btn od-btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save purchase"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
