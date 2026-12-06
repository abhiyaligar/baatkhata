"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  EXPORT_KIND_OPTIONS,
  PERIOD_OPTIONS,
  exportQuery,
  resolveCards,
  type ConnectorAction,
  type ConnectorStatus,
  type ResolvedCard,
} from "./connectors-cards";

const API = "/api/owner/connectors";

type Json = Record<string, unknown>;

async function errorText(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as Json | null;
  return typeof body?.error === "string" ? body.error : `Request failed (${res.status})`;
}

/** Fetch a file with the owner session and hand it to the browser as a download. */
async function downloadFile(url: string): Promise<void> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(await errorText(res));
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "baatkhata-export";
  const href = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
}

const CONNECTOR_ICON_PATHS: Record<string, string> = {
  excel: "M3 2.5h7l3 3v8H3zM10 2.5v3h3M5.5 8h5M5.5 10.5h5",
  tally: "M3 3h10v10H3zM3 6.5h10M7 6.5V13",
  khatabook: "M4 2.5h8v11H4zM6.5 5.5h3M6.5 8h3",
  telegram: "M13.5 3 2.5 7.5l3.5 1.5 1 3.5 2-2.2 3 2.2zM6 9l7.5-6",
  whatsapp: "M8 2.5a5.5 5.5 0 0 0-4.7 8.3L2.5 13.5l2.8-.8A5.5 5.5 0 1 0 8 2.5Z",
  email: "M2.5 4h11v8h-11zM2.5 4.5 8 9l5.5-4.5",
  google_sheets: "M3 3h10v10H3zM3 6.5h10M3 9.8h10M7 3v10",
  razorpay: "M3 4h10v8H3zM3 7h10M5 10h2",
  upi_apps: "M5 2.5h6v11H5zM7.5 11.5h1",
  ondc_gbp: "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2.5 8h11M8 2.5c-2 1.7-2 9.3 0 11M8 2.5c2 1.7 2 9.3 0 11",
};

function ConnectorIcon({ id }: { id: string }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d={CONNECTOR_ICON_PATHS[id] ?? CONNECTOR_ICON_PATHS.excel} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path d={open ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path d="M8 2.5v7M5 7l3 3 3-3M3 13h10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="od-filter-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Notice({ error, message }: { error?: string | null; message?: string | null }) {
  if (error) return <p className="od-conn-msg is-error" role="alert">{error}</p>;
  if (message) return <p className="od-conn-msg" role="status">{message}</p>;
  return null;
}

function PeriodFields({ period, from, to, onPeriod, onFrom, onTo }: { period: string; from: string; to: string; onPeriod: (v: string) => void; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  return (
    <>
      <Field label="Period">
        <select value={period} onChange={(e) => onPeriod(e.target.value)}>
          {PERIOD_OPTIONS.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </select>
      </Field>
      {period === "custom" ? (
        <>
          <Field label="From">
            <input type="date" value={from} onChange={(e) => onFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <input type="date" value={to} onChange={(e) => onTo(e.target.value)} />
          </Field>
        </>
      ) : null}
    </>
  );
}

/** Run an async action with a busy flag and an error or success message. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  async function run(task: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const done = await task();
      if (typeof done === "string") setMessage(done);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, message, run, setError, setMessage };
}

function ExcelBody({ shopId }: { shopId: string }) {
  const [kind, setKind] = useState("stock");
  const [format, setFormat] = useState("xlsx");
  const [period, setPeriod] = useState("30d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const action = useAction();
  const dated = EXPORT_KIND_OPTIONS.find((k) => k.value === kind)?.dated ?? false;
  return (
    <div className="od-conn-body">
      <h4>Export</h4>
      <div className="od-conn-form">
        <Field label="What to export">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {EXPORT_KIND_OPTIONS.map((k) => (
              <option key={k.value} value={k.value}>{k.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Format">
          <select value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="xlsx">Excel (.xlsx)</option>
            <option value="csv">CSV</option>
          </select>
        </Field>
        {dated ? <PeriodFields period={period} from={from} to={to} onPeriod={setPeriod} onFrom={setFrom} onTo={setTo} /> : null}
        <button
          type="button"
          className="bk-btn od-pill od-pill-primary"
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              await downloadFile(`${API}/export/${kind}?${exportQuery({ shopId, period: dated ? period : undefined, from, to })}&format=${format}`);
              return "Download started.";
            })
          }
        >
          <DownloadIcon /> Download
        </button>
      </div>
      <Notice error={action.error} message={action.message} />
      <h4>Import products</h4>
      <ImportWizard shopId={shopId} kind="products" />
    </div>
  );
}

type PreviewField = { field: string; label: string; required?: boolean };
type PartyRow = { key: string; name: string; phone: string | null; entries: number; status: string; customer: { customer_id: string; name: string } | null; candidates: { customer_id: string; name: string; phone: string | null }[] };
type Preview = {
  mapping: Record<string, string>;
  fields: PreviewField[];
  headers?: string[];
  total_rows: number;
  errors: { row: number; message: string; sku?: string }[];
  notice?: string;
  unmapped_required?: string[];
  adds?: { row: number; sku: string; name: string }[];
  updates?: { row: number; sku: string; changed: string[] }[];
  unchanged?: number;
  entries?: number;
  credit_paise?: number;
  payment_paise?: number;
  parties?: PartyRow[];
};

const rupee = (paise: number) => `Rs ${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Upload, preview, confirm. Preview and confirm both re-post the file, so nothing is sent back as rows. */
export function ImportWizard({ shopId, kind }: { shopId: string; kind: "products" | "udhaar" }) {
  const [file, setFile] = useState<File | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, string>>({});
  const action = useAction();
  const manual = useMemo(() => Object.fromEntries(Object.entries(mapping)), [mapping]);

  function form(confirm: boolean): FormData {
    const body = new FormData();
    body.set("file", file as File);
    body.set("shop_id", shopId);
    if (Object.keys(manual).length) body.set("mapping", JSON.stringify(manual));
    if (confirm) {
      body.set("confirm", "yes");
      if (kind === "udhaar") body.set("resolutions", JSON.stringify(resolutions));
    }
    return body;
  }

  async function post(path: string, confirm: boolean): Promise<Json> {
    const res = await fetch(`${API}/import/${kind}/${path}`, { method: "POST", body: form(confirm) });
    if (!res.ok) throw new Error(await errorText(res));
    return (await res.json()) as Json;
  }

  const runPreview = () =>
    action.run(async () => {
      const body = (await post("preview", false)) as unknown as Preview;
      setPreview(body);
      setMapping((prev) => (Object.keys(prev).length ? prev : body.mapping));
    });

  const runConfirm = () =>
    action.run(async () => {
      const done = await post("confirm", true);
      setPreview(null);
      setFile(null);
      if (kind === "products") {
        const f = Array.isArray(done.failed) ? done.failed.length : 0;
        return `Imported: ${done.added ?? 0} added, ${done.updated ?? 0} updated${f ? `, ${f} failed` : ""}. You can undo the last catalogue change in Catalogue AI.`;
      }
      return `Imported: ${done.credits ?? 0} credits and ${done.payments ?? 0} payments, ${done.customers_created ?? 0} new customers, ${done.skipped_parties ?? 0} skipped.`;
    });

  const writes = preview ? (kind === "products" ? (preview.adds?.length ?? 0) + (preview.updates?.length ?? 0) : (preview.entries ?? 0)) : 0;
  const blocked = !preview || writes === 0 || (preview.unmapped_required?.length ?? 0) > 0;
  const needsChoice = kind === "udhaar" && (preview?.parties ?? []).some((p) => (p.status === "fuzzy" || p.status === "ambiguous") && !resolutions[p.key]);

  return (
    <div className="od-conn-wizard">
      {kind === "products" ? (
        <div className="od-conn-row">
          <button type="button" className="bk-btn od-pill" onClick={() => void action.run(() => downloadFile(`${API}/template?format=xlsx`))}>
            <DownloadIcon /> Template (.xlsx)
          </button>
          <button type="button" className="bk-btn od-pill" onClick={() => void action.run(() => downloadFile(`${API}/template?format=csv`))}>
            <DownloadIcon /> Template (.csv)
          </button>
        </div>
      ) : (
        <p className="hint">Khatabook and OkCredit export formats are unconfirmed. Check the column mapping after the preview and change any column that is wrong.</p>
      )}
      <div className="od-conn-form">
        <Field label={kind === "products" ? "Products file (.xlsx or .csv)" : "Ledger file (.xlsx or .csv)"}>
          <input
            type="file"
            accept=".xlsx,.csv,text/csv"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPreview(null);
              setMapping({});
              setResolutions({});
              action.setError(null);
              action.setMessage(null);
            }}
          />
        </Field>
        <button type="button" className="bk-btn od-pill" disabled={!file || action.busy} onClick={() => void runPreview()}>
          Preview
        </button>
      </div>
      <Notice error={action.error} message={action.message} />
      {preview ? (
        <div className="od-conn-preview">
          {preview.notice ? <p className="hint">{preview.notice}</p> : null}
          <h5>Column mapping</h5>
          <div className="od-conn-form">
            {preview.fields.map((f) => (
              <Field key={f.field} label={`${f.label}${f.required ? " (required)" : ""}`}>
                <select value={mapping[f.field] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [f.field]: e.target.value }))}>
                  <option value="">Not in file</option>
                  {(preview.headers ?? []).map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </Field>
            ))}
            <button type="button" className="bk-btn od-pill" disabled={action.busy} onClick={() => void runPreview()}>
              Refresh preview
            </button>
          </div>
          {kind === "products" ? (
            <>
              <p>
                {preview.total_rows} rows: {preview.adds?.length ?? 0} to add, {preview.updates?.length ?? 0} to update, {preview.unchanged ?? 0} unchanged, {preview.errors.length} with errors.
              </p>
              {preview.unmapped_required?.length ? <p className="od-conn-msg is-error">Map these required columns first: {preview.unmapped_required.join(", ")}.</p> : null}
              <div className="table-wrap od-dense-table">
                <table>
                  <thead>
                    <tr><th scope="col">Row</th><th scope="col">SKU</th><th scope="col">Result</th></tr>
                  </thead>
                  <tbody>
                    {(preview.adds ?? []).slice(0, 50).map((a) => (
                      <tr key={`a${a.row}`}><td>{a.row}</td><td>{a.sku}</td><td>Add: {a.name}</td></tr>
                    ))}
                    {(preview.updates ?? []).slice(0, 50).map((u) => (
                      <tr key={`u${u.row}`}><td>{u.row}</td><td>{u.sku}</td><td>Update: {u.changed.join(", ")}</td></tr>
                    ))}
                    {preview.errors.slice(0, 50).map((er, i) => (
                      <tr key={`e${i}`} className="od-conn-error-row"><td>{er.row}</td><td>{er.sku ?? ""}</td><td>Error: {er.message}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <p>
                {preview.total_rows} rows, {preview.entries ?? 0} entries: {rupee(preview.credit_paise ?? 0)} credit, {rupee(preview.payment_paise ?? 0)} payments, {preview.errors.length} with errors.
              </p>
              <div className="table-wrap od-dense-table">
                <table>
                  <thead>
                    <tr><th scope="col">Name</th><th scope="col">Entries</th><th scope="col">Match</th></tr>
                  </thead>
                  <tbody>
                    {(preview.parties ?? []).slice(0, 100).map((p) => (
                      <tr key={p.key}>
                        <td>{p.name}{p.phone ? ` (${p.phone})` : ""}</td>
                        <td>{p.entries}</td>
                        <td>
                          {p.status === "matched" ? `Matched: ${p.customer?.name ?? ""}` : null}
                          {p.status === "new" ? "New customer" : null}
                          {p.status === "fuzzy" || p.status === "ambiguous" ? (
                            <select
                              aria-label={`Choose customer for ${p.name}`}
                              value={resolutions[p.key] ?? ""}
                              onChange={(e) => setResolutions((r) => ({ ...r, [p.key]: e.target.value }))}
                            >
                              <option value="">{p.status === "fuzzy" ? "Close match, choose" : "Several matches, choose"}</option>
                              {p.candidates.map((c) => (
                                <option key={c.customer_id} value={c.customer_id}>{c.name}{c.phone ? ` (${c.phone})` : ""}</option>
                              ))}
                              <option value="new">Create new customer</option>
                              <option value="skip">Skip this person</option>
                            </select>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                    {preview.errors.slice(0, 50).map((er, i) => (
                      <tr key={`e${i}`} className="od-conn-error-row"><td colSpan={3}>Row {er.row}: {er.message}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {needsChoice ? <p className="hint">Close or ambiguous names are skipped until you choose a customer, new, or skip.</p> : null}
            </>
          )}
          <button type="button" className="bk-btn od-pill od-pill-primary" disabled={blocked || action.busy} onClick={() => void runConfirm()}>
            Confirm import
          </button>
        </div>
      ) : null}
    </div>
  );
}

function TallyBody({ shopId }: { shopId: string }) {
  const [period, setPeriod] = useState("30d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [mode, setMode] = useState("daily");
  const [ledgers, setLedgers] = useState({ sales_ledger: "Sales", purchase_ledger: "Purchase", cash_ledger: "Cash", upi_ledger: "UPI" });
  const action = useAction();
  const go = (format: "xml" | "csv") =>
    action.run(async () => {
      await downloadFile(`${API}/tally?${exportQuery({ shopId, period, from, to, extra: { mode, format, ...ledgers } })}`);
      return "Download started.";
    });
  return (
    <div className="od-conn-body">
      <div className="od-conn-form">
        <PeriodFields period={period} from={from} to={to} onPeriod={setPeriod} onFrom={setFrom} onTo={setTo} />
        <Field label="Voucher mode">
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="daily">One voucher per day and tender</option>
            <option value="order">One voucher per order</option>
          </select>
        </Field>
        {(
          [
            ["sales_ledger", "Sales ledger"],
            ["purchase_ledger", "Purchase ledger"],
            ["cash_ledger", "Cash ledger"],
            ["upi_ledger", "UPI ledger"],
          ] as const
        ).map(([key, label]) => (
          <Field key={key} label={label}>
            <input type="text" maxLength={100} value={ledgers[key]} onChange={(e) => setLedgers((l) => ({ ...l, [key]: e.target.value }))} />
          </Field>
        ))}
      </div>
      <div className="od-conn-row">
        <button type="button" className="bk-btn od-pill od-pill-primary" disabled={action.busy} onClick={() => void go("xml")}>
          <DownloadIcon /> Tally XML
        </button>
        <button type="button" className="bk-btn od-pill" disabled={action.busy} onClick={() => void go("csv")}>
          <DownloadIcon /> Day-book CSV
        </button>
      </div>
      <Notice error={action.error} message={action.message} />
      <p className="hint">
        The XML is built to Tally&apos;s import format but is not verified against a live install. Try it on a sample company first. Ledgers and party names must exist in Tally with these exact names, and the open company must match your shop name. Paid orders go to Cash or UPI, credit orders to the customer. No GST split is made.
      </p>
    </div>
  );
}

function SheetsBody({ shopId, card }: { shopId: string; card: ResolvedCard }) {
  const [kind, setKind] = useState("stock");
  const [period, setPeriod] = useState("30d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const action = useAction();
  const dated = EXPORT_KIND_OPTIONS.find((k) => k.value === kind)?.dated ?? false;
  const needsKeys = card.state === "needs_setup";
  return (
    <div className="od-conn-body">
      {needsKeys ? (
        <p className="od-conn-msg" role="status">
          Needs keys. {card.note} Share the sheet with the service account email as Editor.
        </p>
      ) : null}
      <div className="od-conn-form">
        <Field label="What to push">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {EXPORT_KIND_OPTIONS.map((k) => (
              <option key={k.value} value={k.value}>{k.label}</option>
            ))}
          </select>
        </Field>
        {dated ? <PeriodFields period={period} from={from} to={to} onPeriod={setPeriod} onFrom={setFrom} onTo={setTo} /> : null}
        <button
          type="button"
          className="bk-btn od-pill od-pill-primary"
          disabled={needsKeys || action.busy}
          onClick={() =>
            void action.run(async () => {
              const res = await fetch(`${API}/google-sheets/sync`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ shop_id: shopId, kind, ...(dated ? { period, ...(period === "custom" ? { from, to } : {}) } : {}) }),
              });
              if (!res.ok) throw new Error(await errorText(res));
              const done = (await res.json()) as { tab?: string; rows?: number };
              return `Updated tab "${done.tab ?? kind}" with ${done.rows ?? 0} rows.`;
            })
          }
        >
          Push to sheet
        </button>
      </div>
      <Notice error={action.error} message={action.message} />
      <p className="hint">The tab named after the export is replaced each time. Values are written as plain text.</p>
    </div>
  );
}

/** Pure card grid. Exported so it can be rendered from a status payload in tests. */
export function ConnectorCards({
  statuses,
  shopId,
  openId,
  onToggle,
  onOpenHealth,
}: {
  statuses: readonly ConnectorStatus[] | null;
  shopId: string | null;
  openId: string | null;
  onToggle: (id: string) => void;
  onOpenHealth: () => void;
}) {
  const cards = resolveCards(statuses);
  return (
    <ul className="od-conn-list">
      {cards.map((card) => {
        const open = openId === card.id;
        const soon = card.action === "none";
        const working = card.action !== "health" && !soon;
        // Excel, Tally and Khatabook notes are static copy that repeats the purpose line. Show live notes only.
        const showNote = Boolean(card.note) && (soon || !["excel", "tally", "khatabook"].includes(card.action));
        const detail = [card.purpose, showNote ? card.note : "", card.state === "needs_setup" && card.action === "sheets" ? "Needs keys: add them on the server, then push." : ""]
          .filter(Boolean)
          .join(" ");
        return (
          <li key={card.id} className={`od-conn-row-item${open ? " is-open" : ""}`} data-state={card.state} data-soon={soon ? "true" : "false"}>
            <div className="od-conn-line">
              <span className="od-list-icon" aria-hidden="true"><ConnectorIcon id={card.id} /></span>
              <div className="od-conn-text">
                <h3>{card.name}</h3>
                <p className="od-conn-purpose" title={detail}>{detail}</p>
              </div>
              <span className="od-conn-chip" data-state={card.state}>{card.label}</span>
              <button
                type="button"
                className="bk-btn od-pill od-conn-action"
                disabled={soon}
                aria-expanded={working ? open : undefined}
                onClick={() => (card.action === "health" ? onOpenHealth() : onToggle(card.id))}
              >
                {card.actionLabel}
                {working ? <ChevronIcon open={open} /> : null}
              </button>
            </div>
            {open && working ? (
              shopId ? (
                <ConnectorBody action={card.action} shopId={shopId} card={card} />
              ) : (
                <p className="od-conn-msg is-error">Shop is still loading.</p>
              )
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function ConnectorBody({ action, shopId, card }: { action: ConnectorAction; shopId: string; card: ResolvedCard }) {
  if (action === "excel") return <ExcelBody shopId={shopId} />;
  if (action === "tally") return <TallyBody shopId={shopId} />;
  if (action === "khatabook") return <div className="od-conn-body"><ImportWizard shopId={shopId} kind="udhaar" /></div>;
  if (action === "sheets") return <SheetsBody shopId={shopId} card={card} />;
  return null;
}

/** Connectors: one panel for Normal mode and Chat mode. */
export function ConnectorsPanel({ shopId, onOpenHealth }: { shopId: string | null; onOpenHealth: () => void }) {
  const [statuses, setStatuses] = useState<ConnectorStatus[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`${API}/status`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { connectors?: ConnectorStatus[] } | null) => {
        if (!live) return;
        if (body?.connectors) setStatuses(body.connectors);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  return (
    <section className="panel od-chat-panel od-conn-panel" aria-labelledby="od-connectors-title">
      <div className="section-head od-section-head">
        <div>
          <h2 id="od-connectors-title">Connectors</h2>
          <p className="hint">Move data in and out of Baatkhata. Imports show a preview first and nothing is saved until you confirm.</p>
        </div>
      </div>
      {failed ? <p className="od-conn-msg is-error" role="alert">Could not load connector status. Actions still work.</p> : null}
      <ConnectorCards
        statuses={statuses}
        shopId={shopId}
        openId={openId}
        onToggle={(id) => setOpenId((cur) => (cur === id ? null : id))}
        onOpenHealth={onOpenHealth}
      />
    </section>
  );
}
