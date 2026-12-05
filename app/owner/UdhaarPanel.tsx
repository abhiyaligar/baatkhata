"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_PAGE_SIZE } from "../../lib/pagination";
import { nextSort, pageFromServer, type SortState } from "../../lib/table-view";
import { formatRupees } from "../components/OrderCard";
import { Pager, SortTh } from "./table-view";
import { useServerPage } from "./use-server-page";

type BalanceRow = {
  id: string;
  name: string;
  phone: string | null;
  balancePaise: number;
  oldestDays: number | null;
  lastEntryAt: string | null;
};

type EntryRow = {
  id: string;
  kind: string;
  sign: number;
  amountPaise: number;
  method: string | null;
  note: string | null;
  createdBy: string;
  reversedOf: string | null;
  reversed: boolean;
  createdAt: string;
};

function mapBalance(raw: Record<string, unknown>): BalanceRow {
  return {
    id: typeof raw.customer_id === "string" ? raw.customer_id : "",
    name: typeof raw.name === "string" ? raw.name : "",
    phone: typeof raw.phone === "string" ? raw.phone : null,
    balancePaise: typeof raw.balance_paise === "number" ? raw.balance_paise : 0,
    oldestDays: typeof raw.oldest_unpaid_days === "number" ? raw.oldest_unpaid_days : null,
    lastEntryAt: typeof raw.last_entry_at === "string" ? raw.last_entry_at : null,
  };
}

function mapEntry(raw: Record<string, unknown>): EntryRow {
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    kind: typeof raw.kind === "string" ? raw.kind : "",
    sign: raw.sign === 1 ? 1 : -1,
    amountPaise: typeof raw.amount_paise === "number" ? raw.amount_paise : 0,
    method: typeof raw.method === "string" ? raw.method : null,
    note: typeof raw.note === "string" ? raw.note : null,
    createdBy: typeof raw.created_by === "string" ? raw.created_by : "owner",
    reversedOf: typeof raw.reversed_of === "string" ? raw.reversed_of : null,
    reversed: raw.reversed === true,
    createdAt: typeof raw.created_at === "string" ? raw.created_at : "",
  };
}

function shortDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function entryLabel(entry: EntryRow): string {
  if (entry.reversedOf) return "Reversal";
  if (entry.kind === "credit") return "Credit given";
  if (entry.kind === "payment") return `Payment${entry.method ? ` (${entry.method})` : ""}`;
  return "Adjustment";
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

function CustomerDetail({
  shopId,
  customer,
  onBack,
  onChanged,
}: {
  shopId: string;
  customer: BalanceRow;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [entries, setEntries] = useState<EntryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [balance, setBalance] = useState(customer.balancePaise);
  const [oldest, setOldest] = useState<number | null>(customer.oldestDays);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [mode, setMode] = useState<"credit" | "payment" | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"cash" | "upi">("cash");
  const [note, setNote] = useState("");
  const [nonce, setNonce] = useState(0);

  const base = `/api/owner/udhaar/${encodeURIComponent(customer.id)}`;
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const data = await call(`${base}?shop_id=${encodeURIComponent(shopId)}&limit=${pageSize}&offset=${offset}`, { signal: controller.signal });
        const list = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : [];
        setEntries(list.map(mapEntry));
        setTotal(typeof data.total === "number" ? data.total : 0);
        setBalance(typeof data.balance_paise === "number" ? data.balance_paise : 0);
        setOldest(typeof data.oldest_unpaid_days === "number" ? data.oldest_unpaid_days : null);
        setError(null);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not load the ledger.");
      }
    })();
    return () => controller.abort();
  }, [base, shopId, pageSize, offset, nonce]);

  const page = pageFromServer(total, pageSize, offset, entries.length);

  async function run(work: () => Promise<string>) {
    setWorking(true);
    setNotice(null);
    setError(null);
    try {
      setNotice(await work());
      setMode(null);
      setAmount("");
      setNote("");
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
    const rupees = formatRupees(Math.round(Number(value) * 100));
    const text =
      mode === "credit"
        ? `Add ${rupees} credit to ${customer.name}?`
        : `Record a ${method} payment of ${rupees} from ${customer.name}?`;
    if (!window.confirm(text)) return;
    void run(async () => {
      await post(base, { shop_id: shopId, action: mode === "credit" ? "add_credit" : "record_payment", amount_rupees: value, method, note });
      return mode === "credit" ? "Credit added." : "Payment recorded.";
    });
  }

  function sendReminder() {
    if (!window.confirm(`Send ${customer.name} a reminder for ${formatRupees(balance)}?`)) return;
    void run(async () => {
      const data = await post(base, { shop_id: shopId, action: "send_reminder" });
      return `Reminder sent by ${String(data.channel ?? "message")}.`;
    });
  }

  function reverse(entry: EntryRow) {
    if (!window.confirm(`Reverse this ${entryLabel(entry).toLowerCase()} of ${formatRupees(entry.amountPaise)}? A new opposite entry is added. The original stays in the ledger.`)) return;
    void run(async () => {
      await post(`/api/owner/udhaar/entries/${encodeURIComponent(entry.id)}`, { shop_id: shopId });
      return "Entry reversed.";
    });
  }

  return (
    <section className="panel" aria-labelledby="udhaar-detail-heading">
      <button type="button" className="bk-btn od-pill" onClick={onBack}>
        Back to Udhaar
      </button>
      <h2 id="udhaar-detail-heading">{customer.name || "Customer"}</h2>
      <p className="hint">
        Owes <strong>{formatRupees(balance)}</strong>
        {oldest !== null ? `. Oldest unpaid credit is ${oldest} day${oldest === 1 ? "" : "s"} old` : ""}
        {customer.phone ? `. ${customer.phone}` : ""}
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
        <button type="button" className="bk-btn od-pill" disabled={working} onClick={() => setMode(mode === "credit" ? null : "credit")}>
          Add credit
        </button>
        <button type="button" className="bk-btn od-pill" disabled={working || balance <= 0} onClick={() => setMode(mode === "payment" ? null : "payment")}>
          Record payment
        </button>
        <button type="button" className="bk-btn od-pill" disabled={working || balance <= 0} onClick={sendReminder}>
          Send reminder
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
            <span>{mode === "credit" ? "Credit amount (Rs)" : "Payment amount (Rs)"}</span>
            <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} aria-label="Amount in rupees" />
          </label>
          {mode === "payment" ? (
            <label className="od-filter-field">
              <span>Method</span>
              <select value={method} onChange={(event) => setMethod(event.target.value === "upi" ? "upi" : "cash")}>
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
              </select>
            </label>
          ) : null}
          <label className="od-filter-field">
            <span>Note (optional)</span>
            <input value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} />
          </label>
          <button type="submit" className="bk-btn od-pill od-pill-primary" disabled={working}>
            {mode === "credit" ? "Add credit" : "Record payment"}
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
                <td data-label="Note">{entry.note || "—"}</td>
                <td data-label="Actions">
                  {entry.reversed || entry.reversedOf ? null : (
                    <button type="button" className="bk-btn od-pill" disabled={working} onClick={() => reverse(entry)}>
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
        label="Ledger pages"
      />
    </section>
  );
}

export function UdhaarPanel({ shopId, refreshKey = 0, onChanged }: { shopId?: string | null; refreshKey?: number; onChanged?: () => void }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortState>(null);
  const [open, setOpen] = useState<BalanceRow | null>(null);
  const [setting, setSetting] = useState<boolean | null>(null);
  const [settingNote, setSettingNote] = useState<string | null>(null);
  const params = useMemo<Record<string, string>>(() => (sort ? { sort: sort.key, dir: String(sort.dir) } : ({} as Record<string, string>)), [sort]);
  const list = useServerPage({ url: "/api/owner/udhaar", shopId, listKey: "customers", map: mapBalance, query, params, refreshKey });
  const outstanding = typeof list.body.total_outstanding_paise === "number" ? list.body.total_outstanding_paise : 0;
  const visible = useMemo(() => list.rows.filter((row) => row.id), [list.rows]);

  useEffect(() => {
    if (!shopId) return;
    let live = true;
    void call(`/api/owner/udhaar/settings?shop_id=${encodeURIComponent(shopId)}`)
      .then((data) => {
        if (live) setSetting(data.customer_enabled === true);
      })
      .catch(() => {
        if (live) setSetting(null);
      });
    return () => {
      live = false;
    };
  }, [shopId]);

  const toggleSetting = useCallback(
    async (next: boolean) => {
      if (!shopId) return;
      setSettingNote(null);
      try {
        const data = await post("/api/owner/udhaar/settings", { shop_id: shopId, customer_enabled: next });
        setSetting(data.customer_enabled === true);
        setSettingNote(next ? "Customers can now ask for udhaar in the Counter chat." : "Customers can no longer ask for udhaar.");
      } catch (err) {
        setSettingNote(err instanceof Error ? err.message : "Could not save the setting.");
      }
    },
    [shopId],
  );

  if (open && shopId) {
    return (
      <CustomerDetail
        shopId={shopId}
        customer={open}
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
    <section className="panel" aria-labelledby="udhaar-heading">
      <h2 id="udhaar-heading">Udhaar</h2>
      <p className="hint">
        Customers who owe you money. {list.total} owing, <strong>{formatRupees(outstanding)}</strong> outstanding in total.
      </p>
      {list.error ? (
        <p className="error" role="alert">
          {list.error}
        </p>
      ) : null}
      <label className="od-filter-field od-filter-compact">
        <span>Let customers ask for udhaar in the Counter chat</span>
        <input
          type="checkbox"
          checked={setting === true}
          disabled={setting === null}
          onChange={(event) => void toggleSetting(event.target.checked)}
        />
      </label>
      {settingNote ? (
        <p className="hint" role="status">
          {settingNote}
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
            placeholder="Name or phone"
            aria-label="Search udhaar customers"
          />
        </label>
      </div>
      {visible.length === 0 && !list.loading ? (
        <div className="empty od-next-step" role="status">
          <p className="od-empty-title">{query.trim() ? "No customers match" : "Nobody owes you anything"}</p>
          <p className="od-empty-next">{query.trim() ? "Clear search to see everyone with a balance." : "Put an order on udhaar from Orders, or add credit from a customer."}</p>
        </div>
      ) : (
        <div className="table-wrap od-dense-table">
          <table>
            <thead>
              <tr>
                <SortTh label="Name" sortKey="name" sort={view.sort} onSort={view.toggleSort} />
                <th scope="col">Contact number</th>
                <SortTh label="Balance" sortKey="balance" sort={view.sort} onSort={view.toggleSort} />
                <SortTh label="Last activity" sortKey="recent" sort={view.sort} onSort={view.toggleSort} />
                <SortTh label="Oldest unpaid" sortKey="oldest" sort={view.sort} onSort={view.toggleSort} />
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id}>
                  <td data-label="Name">{row.name || "—"}</td>
                  <td data-label="Contact number">{row.phone || "—"}</td>
                  <td data-label="Balance">{formatRupees(row.balancePaise)}</td>
                  <td data-label="Last activity">{shortDate(row.lastEntryAt)}</td>
                  <td data-label="Oldest unpaid">{row.oldestDays === null ? "—" : `${row.oldestDays} day${row.oldestDays === 1 ? "" : "s"}`}</td>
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
      <Pager page={list.page} onPage={list.setPage} pageSize={list.pageSize} onPageSize={list.setPageSize} label="Udhaar pages" />
    </section>
  );
}
