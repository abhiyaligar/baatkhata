"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from "../../lib/expense-categories";

type PaidBy = "cash" | "upi";

/** Owner "Add expense" dialog: records money spent to run the counter (tea, transport, rent and so on). */
export function AddExpenseDialog({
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
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<string>("tea_snacks");
  const [note, setNote] = useState("");
  const [paidBy, setPaidBy] = useState<PaidBy>("cash");
  const [spentOn, setSpentOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setAmount("");
    setCategory("tea_snacks");
    setNote("");
    setPaidBy("cash");
    setSpentOn("");
    setError(null);
  }

  async function save() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/owner/expenses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          shop_id: shopId,
          amount_rupees: amount.trim(),
          category,
          note: note.trim() || undefined,
          paid_by: paidBy,
          spent_on: spentOn || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? `Could not save the expense (${res.status})`);
      reset();
      onOpenChange(false);
      onSaved("Expense saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the expense");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!busy ? onOpenChange(next) : undefined)}>
      <DialogContent className="od-sheet max-h-[min(90dvh,40rem)] w-full overflow-y-auto rounded-none sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Add expense</DialogTitle>
          <DialogDescription>
            Money spent to run the counter, like tea, transport or rent. It is taken off Counter profit to give Actual profit.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Amount (₹)
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                inputMode="decimal"
                value={amount}
                disabled={busy}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label>
              Category
              <select value={category} disabled={busy} onChange={(event) => setCategory(event.target.value)}>
                {EXPENSE_CATEGORIES.map((key) => (
                  <option key={key} value={key}>
                    {EXPENSE_CATEGORY_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Paid by
              <select value={paidBy} disabled={busy} onChange={(event) => setPaidBy(event.target.value as PaidBy)}>
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
              </select>
            </label>
            <label>
              Date (blank is today)
              <input type="date" value={spentOn} disabled={busy} onChange={(event) => setSpentOn(event.target.value)} />
            </label>
          </div>
          <label>
            Note (optional)
            <input type="text" maxLength={200} value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} />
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
              {busy ? "Saving…" : "Save expense"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
