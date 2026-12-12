"use client";

import { useMemo, useState } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from "../../lib/expense-categories";
import { AddExpenseDialog } from "./AddExpenseDialog";
import { Pager } from "./table-view";
import { useServerPage } from "./use-server-page";

type ExpenseRow = {
  id: string;
  amountDisplay: string;
  categoryLabel: string;
  note: string | null;
  paidBy: string;
  spentOn: string;
  createdBy: string;
};

function mapExpense(raw: Record<string, unknown>): ExpenseRow {
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    amountDisplay: typeof raw.amount_display === "string" ? raw.amount_display : "₹0.00",
    categoryLabel: typeof raw.category_label === "string" ? raw.category_label : "Other",
    note: typeof raw.note === "string" ? raw.note : null,
    paidBy: raw.paid_by === "upi" ? "UPI" : "Cash",
    spentOn: typeof raw.spent_on === "string" ? raw.spent_on : "",
    createdBy: typeof raw.created_by === "string" ? raw.created_by : "web",
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown, fallback = "-"): string {
  return typeof value === "string" ? value : fallback;
}

function thisMonth(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
}

/** Expenses area: month and category filters, the month's totals, and Counter profit next to Actual profit. */
export function ExpensesPanel({ shopId, refreshKey = 0, onChanged }: { shopId?: string | null; refreshKey?: number; onChanged?: () => void }) {
  const [month, setMonth] = useState(thisMonth);
  const [category, setCategory] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const params = useMemo(() => ({ month, ...(category ? { category } : {}) }), [month, category]);
  const list = useServerPage({ url: "/api/owner/expenses", shopId, listKey: "expenses", map: mapExpense, params, refreshKey });
  const totals = record(list.body.totals);
  const profit = record(list.body.profit);
  const byCategory = Array.isArray(totals.by_category) ? (totals.by_category as Array<Record<string, unknown>>) : [];
  const rows = list.rows.filter((row) => row.id);

  return (
    <section className="grid gap-4" aria-labelledby="expenses-heading" aria-busy={list.loading}>
      {shopId ? (
        <AddExpenseDialog
          shopId={shopId}
          open={addOpen}
          onOpenChange={setAddOpen}
          onSaved={(message) => {
            setNotice(message);
            list.reload();
            onChanged?.();
          }}
        />
      ) : null}
      <div className="panel">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="expenses-heading" style={{ margin: 0 }}>Expenses</h2>
          <button type="button" className="bk-btn od-pill" disabled={!shopId} onClick={() => setAddOpen(true)}>
            Add expense
          </button>
        </div>
        <p className="hint">Money spent to run the counter. Not stock purchases and not vendor dues.</p>

        <div className="od-sticky-filters" role="search">
          <label className="od-filter-field od-filter-compact">
            <span>Month</span>
            <input type="month" value={month} onChange={(event) => event.target.value && setMonth(event.target.value)} aria-label="Month" />
          </label>
          <label className="od-filter-field od-filter-compact">
            <span>Category</span>
            <select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Category">
              <option value="">All categories</option>
              {EXPENSE_CATEGORIES.map((key) => (
                <option key={key} value={key}>
                  {EXPENSE_CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <ul className="od-list" aria-label="Month totals">
          <li>
            Expenses{category ? ` (${EXPENSE_CATEGORY_LABELS[category as keyof typeof EXPENSE_CATEGORY_LABELS]})` : ""}:{" "}
            <strong>{text(totals.total_display, "₹0.00")}</strong>
          </li>
          <li>
            Counter profit (sales minus cost of goods): <strong>{text(profit.counter_profit_display)}</strong>
          </li>
          <li>
            Actual profit (Counter profit minus all expenses): <strong>{text(profit.actual_profit_display)}</strong>
          </li>
          <li className="hint">
            Cost of goods uses each item's latest cost, so a new purchase price also changes profit shown for earlier days.
            {Number(profit.skus_without_cost) > 0
              ? ` ${Number(profit.skus_without_cost)} sold item(s) have no cost set. Counter profit leaves them out, but Actual profit takes off all expenses, so Actual profit may read low.`
              : ""}
          </li>
          {byCategory.map((row) => (
            <li key={String(row.category)}>
              {text(row.label)}: {formatTotal(row.total_paise)}
            </li>
          ))}
        </ul>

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

        {list.loading && rows.length === 0 ? (
          <div className="empty od-next-step" role="status">
            <p className="od-empty-title">Loading expenses…</p>
          </div>
        ) : rows.length === 0 ? (
          <div className="empty od-next-step" role="status">
            <p className="od-empty-title">No expenses for this month</p>
            <p className="od-empty-next">Use Add expense to record tea, transport, rent and more.</p>
          </div>
        ) : (
          <div className="od-dense-table">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Paid by</TableHead>
                  <TableHead>Note</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap">{row.spentOn}</TableCell>
                    <TableCell>{row.categoryLabel}</TableCell>
                    <TableCell className="whitespace-nowrap">{row.amountDisplay}</TableCell>
                    <TableCell>{row.paidBy}</TableCell>
                    <TableCell>{row.note ?? "-"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pager page={list.page} onPage={list.setPage} pageSize={list.pageSize} onPageSize={list.setPageSize} label="Expense pages" />
      </div>
    </section>
  );
}

function formatTotal(value: unknown): string {
  const paise = typeof value === "number" ? value : Number(value ?? 0);
  return `₹${(paise / 100).toFixed(2)}`;
}
