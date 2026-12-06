/**
 * Import an existing udhaar ledger exported from Khatabook, OkCredit or any similar app (csv / xlsx).
 * Those export formats are NOT confirmed, so the column guess is only a starting point: the owner can always
 * map columns by hand. Preview writes nothing. Confirm re-parses the same file, applies the owner's choices for
 * ambiguous names, and writes through addCredit / recordPayment (append-only, action_log).
 * Direction: "you gave" / credit / signed positive amount = customer owes more; "you got" / payment / negative = paid.
 */
import { createHash } from "crypto";
import { phonesMatch, normalizePhone } from "../customer-contact";
import { getPool } from "../db";
import { HttpError } from "../http-error";
import { MAX_ENTRY_PAISE, addCredit, recordPayment } from "../udhaar";
import { parseRupeesToPaise, resolveColumns, type ColumnMapping, type ParsedSheet } from "./sheet";

export const LEDGER_FIELDS = ["name", "phone", "amount", "gave", "got", "type", "date", "note", "method"] as const;
export type LedgerField = (typeof LEDGER_FIELDS)[number];

const SYNONYMS: Record<LedgerField, string[]> = {
  name: ["name", "customername", "customer", "partyname", "party", "accountname"],
  phone: ["phone", "phonenumber", "mobile", "mobilenumber", "contact", "mobileno", "phoneno"],
  amount: ["amount", "amountrs", "balance", "amt", "value"],
  gave: ["yougave", "gave", "credit", "debit", "given", "udhaar"],
  got: ["yougot", "got", "received", "payment", "paid", "jama"],
  type: ["type", "entrytype", "transactiontype", "kind", "txntype"],
  date: ["date", "transactiondate", "entrydate", "day"],
  note: ["note", "notes", "remark", "remarks", "description", "details", "narration"],
  method: ["method", "mode", "paymentmode", "paymentmethod"],
};

export const LEDGER_FIELD_LABELS: Record<LedgerField, string> = {
  name: "Customer name",
  phone: "Phone",
  amount: "Amount (signed, or with Type)",
  gave: "You gave (credit)",
  got: "You got (payment)",
  type: "Type",
  date: "Date",
  note: "Note",
  method: "Payment method",
};

export type EntryKind = "credit" | "payment";
export type ParsedEntry = {
  row: number;
  key: string;
  name: string;
  phone: string | null;
  kind: EntryKind;
  amountPaise: number;
  method: "cash" | "upi";
  date: string | null;
  note: string;
};

export type Candidate = { customer_id: string; name: string; phone: string | null };
export type PartyMatch = {
  key: string;
  name: string;
  phone: string | null;
  entries: number;
  credit_paise: number;
  payment_paise: number;
  status: "matched" | "fuzzy" | "ambiguous" | "new";
  how: "phone" | "name" | null;
  customer: Candidate | null;
  candidates: Candidate[];
};

export type LedgerPlan = {
  mapping: Record<string, string>;
  entries: ParsedEntry[];
  parties: PartyMatch[];
  errors: Array<{ row: number; message: string }>;
  total_rows: number;
  file_hash: string;
};

const normName = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const next = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = prev[j]!;
      prev[j] = next;
    }
  }
  return prev[b.length]!;
}

export function nameSimilarity(a: string, b: string): number {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const tokensX = x.split(" ").sort().join(" ");
  const tokensY = y.split(" ").sort().join(" ");
  if (tokensX === tokensY) return 0.98;
  return 1 - editDistance(x, y) / Math.max(x.length, y.length);
}

/** Dates as YYYY-MM-DD from ISO or DD/MM/YYYY (India day-first). Null when unreadable. */
export function parseLedgerDate(text: string): string | null {
  const t = text.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t))) {
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 100) y += 2000;
  } else return null;
  const iso = `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const check = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== iso ? null : iso;
}

function directionOf(text: string): EntryKind | null {
  const t = text.toLowerCase();
  // Negated forms ("unpaid", "not paid") are money still owed, so they are checked first.
  if (/\b(unpaid|not\s*paid|un\s*paid|baki|pending|due)\b/.test(t)) return "credit";
  if (/\b(you\s*got|received|payment|paid|jama|got|cash\s*in|settle(d|ment)?)\b/.test(t)) return "payment";
  if (/\b(you\s*gave|gave|credit|udhaar|udhar|given|debit|sale)\b/.test(t)) return "credit";
  return null;
}

type RawCustomer = { id: string; name: string; phone: string | null };

async function loadCustomers(shopId: string): Promise<RawCustomer[]> {
  const result = await getPool().query(
    `SELECT id, name, phone FROM customers WHERE shop_id = $1 AND archived_at IS NULL AND merged_into IS NULL ORDER BY created_at ASC, id ASC`,
    [shopId],
  );
  return result.rows.map((r) => ({ id: String(r.id), name: String(r.name ?? ""), phone: r.phone ? String(r.phone) : null }));
}

const toCandidate = (c: RawCustomer): Candidate => ({ customer_id: c.id, name: c.name, phone: c.phone });

export function fileHash(bytes: Buffer, manual: ColumnMapping): string {
  return createHash("sha256").update(bytes).update("\0").update(JSON.stringify(Object.entries(manual).sort())).digest("hex");
}

export async function planLedgerImport(shopId: string, sheet: ParsedSheet, bytes: Buffer, manual: ColumnMapping = {}): Promise<LedgerPlan> {
  const cols = resolveColumns(sheet.headers, SYNONYMS, manual);
  const mapping: Record<string, string> = {};
  for (const [field, idx] of Object.entries(cols)) mapping[field] = sheet.headers[idx]!;
  const hash = fileHash(bytes, manual);
  const plan: LedgerPlan = { mapping, entries: [], parties: [], errors: [], total_rows: sheet.rows.length, file_hash: hash };
  const hasAmount = "amount" in cols || "gave" in cols || "got" in cols;
  if (!("name" in cols) && !("phone" in cols)) {
    plan.errors.push({ row: 1, message: "Map a customer name or phone column" });
    return plan;
  }
  if (!hasAmount) {
    plan.errors.push({ row: 1, message: "Map an amount column (or You gave / You got columns)" });
    return plan;
  }

  sheet.rows.forEach((cells, i) => {
    const row = sheet.rowNumbers?.[i] ?? i + 2;
    const get = (f: LedgerField) => (f in cols ? (cells[cols[f]!] ?? "").trim() : "");
    const name = get("name").replace(/\s+/g, " ").slice(0, 80);
    const phoneRaw = get("phone");
    const phone = normalizePhone(phoneRaw);
    if (!name && !phone) return plan.errors.push({ row, message: "Row has no customer name or phone" });
    if (phoneRaw && !phone) return plan.errors.push({ row, message: `Phone "${phoneRaw.slice(0, 20)}" is not a 10 to 15 digit number` });

    let kind: EntryKind | null = null;
    let paise: number | null = null;
    const gave = get("gave");
    const got = get("got");
    if (gave || got) {
      const g = gave ? parseRupeesToPaise(gave) : 0;
      const r = got ? parseRupeesToPaise(got) : 0;
      if (g == null || r == null) return plan.errors.push({ row, message: "You gave / You got is not a rupee amount" });
      if (g > 0 && r > 0) return plan.errors.push({ row, message: "Row has both You gave and You got" });
      if (g === 0 && r === 0) return plan.errors.push({ row, message: "Amount is zero" });
      kind = g > 0 ? "credit" : "payment";
      paise = g > 0 ? g : r;
    } else {
      const amountText = get("amount");
      if (!amountText) return plan.errors.push({ row, message: "Amount is blank" });
      const negative = /^\(.*\)$|^-/.test(amountText.replace(/\s/g, ""));
      paise = parseRupeesToPaise(amountText.replace(/^-|^\(|\)$/g, ""));
      if (paise == null) return plan.errors.push({ row, message: `Amount "${amountText.slice(0, 20)}" is not a rupee amount` });
      if (paise === 0) return plan.errors.push({ row, message: "Amount is zero" });
      const typed = get("type") ? directionOf(get("type")) : null;
      if (get("type") && !typed) return plan.errors.push({ row, message: `Type "${get("type").slice(0, 20)}" is not understood (use credit / payment, you gave / you got)` });
      kind = typed ?? (negative ? "payment" : "credit");
    }
    if (paise > MAX_ENTRY_PAISE) return plan.errors.push({ row, message: "Amount is too large" });
    const dateText = get("date");
    const date = dateText ? parseLedgerDate(dateText) : null;
    if (dateText && !date) return plan.errors.push({ row, message: `Date "${dateText.slice(0, 20)}" is not understood (use DD/MM/YYYY or YYYY-MM-DD)` });
    const method = /upi|online|phonepe|gpay|paytm/i.test(get("method")) ? "upi" : "cash";
    plan.entries.push({
      row,
      key: phone ? `p:${phone.slice(-10)}` : `n:${normName(name)}`,
      name: name || phone!,
      phone,
      kind,
      amountPaise: paise,
      method,
      date,
      note: get("note").slice(0, 100),
    });
  });

  // One party per phone (or name when there is no phone).
  const customers = await loadCustomers(shopId);
  const byKey = new Map<string, PartyMatch>();
  for (const e of plan.entries) {
    let party = byKey.get(e.key);
    if (!party) {
      party = { key: e.key, name: e.name, phone: e.phone, entries: 0, credit_paise: 0, payment_paise: 0, status: "new", how: null, customer: null, candidates: [] };
      byKey.set(e.key, party);
    }
    party.entries += 1;
    if (e.kind === "credit") party.credit_paise += e.amountPaise;
    else party.payment_paise += e.amountPaise;
    if (!party.phone && e.phone) party.phone = e.phone;
  }
  for (const party of byKey.values()) {
    const phoneHits = party.phone ? customers.filter((c) => phonesMatch(c.phone, party.phone)) : [];
    if (phoneHits.length === 1) {
      Object.assign(party, { status: "matched", how: "phone", customer: toCandidate(phoneHits[0]!) });
    } else if (phoneHits.length > 1) {
      // Same number on several customers: do not guess, but a unique exact name among them settles it.
      const named = phoneHits.filter((c) => normName(c.name) === normName(party.name));
      if (named.length === 1) Object.assign(party, { status: "matched", how: "phone", customer: toCandidate(named[0]!) });
      else Object.assign(party, { status: "ambiguous", candidates: phoneHits.map(toCandidate) });
    } else {
      const exact = customers.filter((c) => normName(c.name) === normName(party.name));
      // A name alone is not proof it is the same person, so the owner must confirm it like a fuzzy match.
      if (exact.length === 1) Object.assign(party, { status: "fuzzy", how: "name", candidates: [toCandidate(exact[0]!)] });
      else if (exact.length > 1) Object.assign(party, { status: "ambiguous", candidates: exact.map(toCandidate) });
      else {
        const close = customers
          .map((c) => ({ c, score: nameSimilarity(c.name, party.name) }))
          .filter((x) => x.score >= 0.8)
          .sort((a, b) => b.score - a.score)
          .slice(0, 3);
        if (close.length > 0) Object.assign(party, { status: "fuzzy", candidates: close.map((x) => toCandidate(x.c)) });
      }
    }
  }
  plan.parties = [...byKey.values()];
  return plan;
}

export function ledgerPreviewBody(plan: LedgerPlan) {
  return {
    notice:
      "Khatabook and OkCredit export formats are not confirmed. Check the column mapping below and change it if a column is wrong. Imported entries are stamped with the import time. The date from your file is kept in the note, not as the entry date. Nothing is saved until you confirm.",
    mapping: plan.mapping,
    fields: LEDGER_FIELDS.map((f) => ({ field: f, label: LEDGER_FIELD_LABELS[f] })),
    total_rows: plan.total_rows,
    entries: plan.entries.length,
    credit_paise: plan.entries.filter((e) => e.kind === "credit").reduce((s, e) => s + e.amountPaise, 0),
    payment_paise: plan.entries.filter((e) => e.kind === "payment").reduce((s, e) => s + e.amountPaise, 0),
    parties: plan.parties,
    errors: plan.errors,
    file_hash: plan.file_hash,
  };
}

/** What the owner chose for parties that were not an automatic match: a customer id, "new" or "skip". */
export type Resolutions = Record<string, string>;

export type LedgerImportResult = { credits: number; payments: number; customers_created: number; skipped_parties: number; failed: Array<{ row: number; message: string }> };

const inFlight = new Set<string>();

/**
 * Idempotency is per row: each written entry and its `udhaar_file_row` action_log row (file hash, row, customer) commit in
 * one transaction. Re-running the same file only writes rows that are not logged yet, so skipped parties and failed rows
 * can be finished later and a crash midway never doubles entries. Once every row that can be written is logged, a repeat is a 409.
 */
export async function applyLedgerPlan(shopId: string, plan: LedgerPlan, resolutions: Resolutions = {}): Promise<LedgerImportResult> {
  if (plan.entries.length === 0) throw new HttpError(400, "Nothing to import. Fix the errors or the column mapping first");
  if (inFlight.has(plan.file_hash)) throw new HttpError(409, "This file is already being imported");
  inFlight.add(plan.file_hash);
  try {
    const target = new Map<string, string>();
    let created = 0;
    let skippedParties = 0;
    for (const party of plan.parties) {
      const choice = resolutions[party.key];
      if (party.status === "matched") {
        target.set(party.key, party.customer!.customer_id);
      } else if (party.status === "new" && choice !== "skip") {
        target.set(party.key, "new");
      } else if (choice === "skip" || choice == null) {
        // Fuzzy, name-only and ambiguous parties are never written until the owner picks.
        skippedParties += 1;
      } else if (choice === "new") {
        target.set(party.key, "new");
      } else if (party.candidates.some((c) => c.customer_id === choice)) {
        target.set(party.key, choice);
      } else {
        throw new HttpError(400, `Choice for ${party.name} is not one of the suggested customers`);
      }
    }
    const doneRows = await getPool().query(
      `SELECT detail->>'row' AS row, detail->>'key' AS key, detail->>'customer_id' AS customer_id
         FROM action_log WHERE shop_id = $1 AND action = 'udhaar_file_row' AND detail->>'file_hash' = $2`,
      [shopId, plan.file_hash],
    );
    const done = new Set(doneRows.rows.map((r) => Number(r.row)));
    const writable = plan.entries.filter((e) => target.has(e.key));
    if (done.size > 0 && writable.every((e) => done.has(e.row))) {
      throw new HttpError(409, "This file was already imported. Importing it again would double every entry");
    }
    const result: LedgerImportResult = { credits: 0, payments: 0, customers_created: 0, skipped_parties: skippedParties, failed: [] };
    const ids = new Map<string, string>();
    for (const r of doneRows.rows) if (r.customer_id) ids.set(String(r.key), String(r.customer_id));
    const ordered = [...plan.entries].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || a.row - b.row);
    for (const e of ordered) {
      const choice = target.get(e.key);
      if (!choice || done.has(e.row)) continue;
      const conn = await getPool().connect();
      try {
        await conn.query("BEGIN");
        let customerId = ids.get(e.key) ?? (choice === "new" ? null : choice);
        let madeCustomer = false;
        if (!customerId) {
          const inserted = await conn.query(`INSERT INTO customers (shop_id, name, phone, language) VALUES ($1, $2, $3, 'en') RETURNING id`, [shopId, e.name, e.phone]);
          customerId = String(inserted.rows[0]!.id);
          madeCustomer = true;
        }
        const note = `Imported${e.date ? ` ${e.date}` : ""}${e.note ? `: ${e.note}` : ""}`;
        if (e.kind === "credit") await addCredit(shopId, customerId, e.amountPaise, { note, client: conn });
        else await recordPayment(shopId, customerId, e.amountPaise, e.method, { note, client: conn });
        await conn.query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'udhaar_file_row', $2::jsonb)`, [
          shopId,
          JSON.stringify({ file_hash: plan.file_hash, row: e.row, key: e.key, customer_id: customerId }),
        ]);
        await conn.query("COMMIT");
        ids.set(e.key, customerId);
        if (madeCustomer) result.customers_created += 1;
        if (e.kind === "credit") result.credits += 1;
        else result.payments += 1;
      } catch (err) {
        try {
          await conn.query("ROLLBACK");
        } catch {
          /* surface the original error */
        }
        result.failed.push({ row: e.row, message: err instanceof Error ? err.message : "Entry failed" });
      } finally {
        conn.release();
      }
    }
    await getPool().query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'udhaar_file_import', $2::jsonb)`, [
      shopId,
      JSON.stringify({ file_hash: plan.file_hash, credits: result.credits, payments: result.payments, customers_created: result.customers_created, skipped_parties: skippedParties, failed: result.failed.length }),
    ]);
    return result;
  } finally {
    inFlight.delete(plan.file_hash);
  }
}
