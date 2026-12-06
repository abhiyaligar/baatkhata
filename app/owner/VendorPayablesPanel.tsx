"use client";

import { useEffect, useMemo, useState } from "react";
import { DEFAULT_PAGE_SIZE } from "../../lib/pagination";
import { nextSort, pageFromServer, type SortState } from "../../lib/table-view";
import { formatRupees } from "../components/OrderCard";
import { Pager, SortTh } from "./table-view";
import { useServerPage } from "./use-server-page";

type DueRow = {
  id: string;
  name: string;
  phone: string | null;
  balancePaise: number;
  oldestDays: number | null;
  oldestBillDate: string | null;
  overduePaise: number;
  nextDueDate: string | null;
};

type EntryRow = {
  id: string;
  kind: string;
  sign: number;
  amountPaise: number;
  method: string | null;
  reference: string | null;
  dueDate: string | null;
  note: string | null;
  reversedOf: string | null;
  reversed: boolean;
  createdAt: string;
};

const METHODS = ["cash", "upi", "bank", "cheque"] as const;
type Method = (typeof METHODS)[number];

function mapDue(raw: Record<string, unknown>): DueRow {
  return {
    id: typeof raw.vendor_id === "string" ? raw.vendor_id : "",
    name: typeof raw.name === "string" ? raw.name : "",
    phone: typeof raw.phone === "string" ? raw.phone : null,
    balancePaise: typeof raw.balance_paise === "number" ? raw.balance_paise : 0,
    oldestDays: typeof raw.oldest_unpaid_days === "number" ? raw.oldest_unpaid_days : null,
    oldestBillDate: typeof raw.oldest_unpaid_bill_date === "string" ? raw.oldest_unpaid_bill_date : null,
    overduePaise: typeof raw.overdue_paise === "number" ? raw.overdue_paise : 0,
    nextDueDate: typeof raw.next_due_date === "string" ? raw.next_due_date : null,
  };
}

function mapEntry(raw: Record<string, unknown>): EntryRow {
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    kind: typeof raw.kind === "string" ? raw.kind : "",
    sign: raw.sign === 1 ? 1 : -1,
    amountPaise: typeof raw.amount_paise === "number" ? raw.amount_paise : 0,
    method: typeof raw.method === "string" ? raw.method : null,
    reference: typeof raw.reference === "string" ? raw.reference : null,
    dueDate: typeof raw.due_date === "string" ? raw.due_date : null,
    note: typeof raw.note === "string" ? raw.note : null,
    reversedOf: typeof raw.reversed_of === "string" ? raw.reversed_of : null,
    reversed: raw.reversed === true,
    createdAt: typeof raw.created_at === "string" ? raw.created_at : "",
  };
}

function shortDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function entryLabel(entry: EntryRow): string {
  if (entry.reversedOf) return "Reversal";
  if (entry.kind === "bill") return `Bill${entry.reference ? ` ${entry.reference}` : ""}`;
  if (entry.kind === "payment") return `Payment${entry.method ? ` (${entry.method})` : ""}`;
  return "Adjustment";
}

function days(value: number | null): string {
  return value === null ? "—" : `${value} day${value === 1 ? "" : "s"}`;
}

async function call(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `Request failed (${res.status})`);
  return data;
}

function post(url: string, body: Record<string, unknown>) {
  return call(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

function VendorDetail({ shopId, vendor, onBack, onChanged }: { shopId: string; vendor: DueRow; onBack: () => void; onChanged: () => void }) {
  const [entries, setEntries] = useState<EntryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [balance, setBalance] = useState(vendor.balancePaise);
  const [overdue, setOverdue] = useState(vendor.overduePaise);
  const [nextDue, setNextDue] = useState<string | null>(vendor.nextDueDate);
  const [oldest, setOldest] = useState<number | null>(vendor.oldestDays);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [mode, setMode] = useState<"bill" | "payment" | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  const [billNo, setBillNo] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [reference, setReference] = useState("");
  const [advance, setAdvance] = useState(false);
  const [note, setNote] = useState("");
  const [nonce, setNonce] = useState(0);

  const base = `/api/owner/vendor-payables/${encodeURIComponent(vendor.id)}`;
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const data = await call(`${base}?shop_id=${encodeURIComponent(shopId)}&limit=${pageSize}&offset=${offset}`, { signal: controller.signal });
        const list = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : [];
        setEntries(list.map(mapEntry));
        setTotal(typeof data.total === "number" ? data.total : 0);
        setBalance(typeof data.balance_paise === "number" ? data.balance_paise : 0);
        setOverdue(typeof data.overdue_paise === "number" ? data.overdue_paise : 0);
        setNextDue(typeof data.next_due_date === "string" ? data.next_due_date : null);
        setOldest(typeof data.oldest_unpaid_days === "number" ? data.oldest_unpaid_days : null);
        setError(null);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not load the ledger.");
      }
    })();
    return () => controller.abort();
  }, [base, shopId, pageSize, offset, nonce]);

  const page = pageFromServer(total, pageSize, offset, entries.length);

  function closeForm() {
    setMode(null);
    setAmount("");
    setBillNo("");
    setDueDate("");
    setReference("");
    setAdvance(false);
    setNote("");
  }

  async function run(work: () => Promise<string>) {
    setWorking(true);
    setNotice(null);
    setError(null);
    try {
      setNotice(await work());
      closeForm();
      setNonce((n) => n + 1);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setWorking(false);
    }
  }

  function submitEntry() {
    const value = amount.trim();
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(value) || Number(value) <= 0) {
      setError("Enter an amount in rupees above zero, with at most two decimals.");
      return;
    }
    if (mode === "bill" && dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      setError("Pick a due date or leave it empty.");
      return;
    }
    const rupees = formatRupees(Math.round(Number(value) * 100));
    const text =
      mode === "bill"
        ? `Record a ${rupees} bill from ${vendor.name}${dueDate ? ` due ${dueDate}` : ""}?`
        : `Record a ${method} payment of ${rupees} to ${vendor.name}${advance ? " as an advance" : ""}?`;
    if (!window.confirm(text)) return;
    void run(async () => {
      if (mode === "bill") {
        await post(base, { shop_id: shopId, action: "add_bill", amount_rupees: value, bill_no: billNo, due_date: dueDate, note });
        return "Bill recorded.";
      }
      await post(base, { shop_id: shopId, action: "record_payment", amount_rupees: value, method, reference, advance, note });
      return "Payment recorded.";
    });
  }

  function reverse(entry: EntryRow) {
    if (!window.confirm(`Reverse this ${entryLabel(entry).toLowerCase()} of ${formatRupees(entry.amountPaise)}? A new opposite entry is added. The original stays in the ledger.`)) return;
    void run(async () => {
      await post(`/api/owner/vendor-payables/entries/${encodeURIComponent(entry.id)}`, { shop_id: shopId });
      return "Entry reversed.";
    });
  }

  return (
    <section className="panel" aria-labelledby="payables-detail-heading">
      <button type="button" className="bk-btn od-pill" onClick={onBack}>
        Back to Payables
      </button>
      <h2 id="payables-detail-heading">{vendor.name || "Vendor"}</h2>
      <p className="hint">
        {balance >= 0 ? (
          <>
            You owe <strong>{formatRupees(balance)}</strong>
          </>
        ) : (
          <>
            You paid <strong>{formatRupees(-balance)}</strong> in advance
          </>
        )}
        {overdue > 0 ? `. ${formatRupees(overdue)} is overdue` : ""}
        {nextDue ? `. Next due ${shortDate(nextDue)}` : ""}
        {oldest !== null && balance > 0 ? `. Oldest unpaid bill is ${days(oldest)} old` : ""}
        {vendor.phone ? `. ${vendor.phone}` : ""}
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="hint" role="status">
          {notice}
        </p>
      ) : null}
      <div className="od-sticky-filters">
        <button type="button" className="bk-btn od-pill" disabled={working} onClick={() => setMode(mode === "bill" ? null : "bill")}>
          Add bill
        </button>
        <button type="button" className="bk-btn od-pill" disabled={working} onClick={() => setMode(mode === "payment" ? null : "payment")}>
          Record payment
        </button>
      </div>
      {mode ? (
        <form
          className="od-udhaar-form"
          onSubmit={(event) => {
            event.preventDefault();
            submitEntry();
          }}
        >
          <label className="od-filter-field">
            <span>{mode === "bill" ? "Bill amount (Rs)" : "Payment amount (Rs)"}</span>
            <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} aria-label="Amount in rupees" />
          </label>
          {mode === "bill" ? (
            <>
              <label className="od-filter-field">
                <span>Bill number (optional)</span>
                <input value={billNo} maxLength={60} onChange={(event) => setBillNo(event.target.value)} />
              </label>
              <label className="od-filter-field">
                <span>Due date (optional)</span>
                <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
              </label>
            </>
          ) : (
            <>
              <label className="od-filter-field">
                <span>Method</span>
                <select value={method} onChange={(event) => setMethod(METHODS.find((m) => m === event.target.value) ?? "cash")}>
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="bank">Bank</option>
                  <option value="cheque">Cheque</option>
                </select>
              </label>
              <label className="od-filter-field">
                <span>Reference (optional)</span>
                <input value={reference} maxLength={60} onChange={(event) => setReference(event.target.value)} />
              </label>
              <label className="od-filter-field">
                <span>
                  <input type="checkbox" checked={advance} onChange={(event) => setAdvance(event.target.checked)} /> Advance (more than owed)
                </span>
              </label>
            </>
          )}
          <label className="od-filter-field">
            <span>Note (optional)</span>
            <input value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} />
          </label>
          <button type="submit" className="bk-btn od-pill od-pill-primary" disabled={working}>
            {mode === "bill" ? "Add bill" : "Record payment"}
          </button>
        </form>
      ) : null}
      <div className="table-wrap od-dense-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Entry</th>
              <th scope="col">Amount</th>
              <th scope="col">Due</th>
              <th scope="col">Note</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td data-label="Date">{shortDate(entry.createdAt)}</td>
                <td data-label="Entry">
                  {entryLabel(entry)}
                  {entry.reversed ? " (reversed)" : ""}
                </td>
                <td data-label="Amount">
                  {entry.sign === 1 ? "+" : "-"}
                  {formatRupees(entry.amountPaise)}
                </td>
                <td data-label="Due">{shortDate(entry.dueDate)}</td>
                <td data-label="Note">{entry.note || "—"}</td>
                <td data-label="Actions">
                  {entry.reversed || entry.reversedOf ? null : (
                    <button type="button" className="bk-btn od-pill od-btn-danger" disabled={working} onClick={() => reverse(entry)}>
                      Reverse
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager
        page={page}
        onPage={(next) => setOffset((next - 1) * pageSize)}
        pageSize={pageSize}
        onPageSize={(size) => {
          setPageSize(size);
          setOffset(0);
        }}
        label="Vendor ledger pages"
      />
    </section>
  );
}

export function VendorPayablesPanel({ shopId, refreshKey = 0, onChanged }: { shopId?: string | null; refreshKey?: number; onChanged?: () => void }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortState>(null);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [open, setOpen] = useState<DueRow | null>(null);
  const params = useMemo<Record<string, string>>(() => {
    const next: Record<string, string> = sort ? { sort: sort.key, dir: String(sort.dir) } : {};
    if (overdueOnly) next.overdue = "1";
    return next;
  }, [sort, overdueOnly]);
  const list = useServerPage({ url: "/api/owner/vendor-payables", shopId, listKey: "vendors", map: mapDue, query, params, refreshKey });
  const outstanding = typeof list.body.total_outstanding_paise === "number" ? list.body.total_outstanding_paise : 0;
  const overdue = typeof list.body.total_overdue_paise === "number" ? list.body.total_overdue_paise : 0;
  const visible = useMemo(() => list.rows.filter((row) => row.id), [list.rows]);

  if (open && shopId) {
    return (
      <VendorDetail
        shopId={shopId}
        vendor={open}
        onBack={() => {
          setOpen(null);
          list.reload();
        }}
        onChanged={() => {
          list.reload();
          onChanged?.();
        }}
      />
    );
  }

  const view = { sort, toggleSort: (key: string) => setSort((current) => nextSort(current, key)) };
  return (
    <section className="panel" aria-labelledby="payables-heading">
      <h2 id="payables-heading">Payables</h2>
      <p className="hint">
        Vendors you owe money. {list.total} to pay, <strong>{formatRupees(outstanding)}</strong> payable in total
        {overdue > 0 ? `, ${formatRupees(overdue)} overdue` : ""}.
      </p>
      {list.error ? (
        <p className="error" role="alert">
          {list.error}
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
            placeholder="Vendor name or phone"
            aria-label="Search vendors you owe"
          />
        </label>
        <label className="od-filter-field">
          <span>
            <input type="checkbox" checked={overdueOnly} onChange={(event) => setOverdueOnly(event.target.checked)} /> Overdue only
          </span>
        </label>
      </div>
      {visible.length === 0 && !list.loading ? (
        <div className="empty od-next-step" role="status">
          <p className="od-empty-title">{query.trim() || overdueOnly ? "No vendors match" : "You owe no vendor anything"}</p>
          <p className="od-empty-next">
            {query.trim() || overdueOnly ? "Clear the filters to see every vendor with a balance." : "Record a bill from a vendor, or when you mark a purchase order delivered."}
          </p>
        </div>
      ) : (
        <div className="table-wrap od-dense-table">
          <table>
            <thead>
              <tr>
                <SortTh label="Vendor" sortKey="name" sort={view.sort} onSort={view.toggleSort} />
                <SortTh label="Balance" sortKey="balance" sort={view.sort} onSort={view.toggleSort} />
                <SortTh label="Oldest unpaid bill" sortKey="oldest" sort={view.sort} onSort={view.toggleSort} />
                <SortTh label="Overdue" sortKey="overdue" sort={view.sort} onSort={view.toggleSort} />
                <SortTh label="Next due" sortKey="due" sort={view.sort} onSort={view.toggleSort} />
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id}>
                  <td data-label="Vendor">{row.name || "—"}</td>
                  <td data-label="Balance">{formatRupees(row.balancePaise)}</td>
                  <td data-label="Oldest unpaid bill">{row.oldestBillDate ? `${shortDate(row.oldestBillDate)} (${days(row.oldestDays)})` : "—"}</td>
                  <td data-label="Overdue">{row.overduePaise > 0 ? formatRupees(row.overduePaise) : "—"}</td>
                  <td data-label="Next due">{shortDate(row.nextDueDate)}</td>
                  <td data-label="Actions">
                    <button type="button" className="bk-btn od-pill" onClick={() => setOpen(row)}>
                      Open ledger
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={list.page} onPage={list.setPage} pageSize={list.pageSize} onPageSize={list.setPageSize} label="Payables pages" />
    </section>
  );
}
