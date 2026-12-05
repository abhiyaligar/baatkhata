/**
 * Vendor payables: what the shop owes its vendors (the suppliers table). Table vendor_ledger, append-only.
 * Balance owed = sum(sign * amount_paise): bill +, payment -, adjustment either way. A negative balance
 * means the shop paid in advance. Unrelated to stock_ledger (inventory) and customer_ledger (udhaar).
 * Payments clear the oldest bill first. An entry that was reversed, and the reversal itself, are left out of
 * the aging figures (oldest unpaid, overdue, next due) so a cancelled bill never shows as overdue.
 */
import type { PoolClient } from "pg";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { likePattern } from "./pagination";
import { MAX_ENTRY_PAISE } from "./udhaar";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NOTE_MAX = 200;
const REFERENCE_MAX = 60;

export type PayablesActor = "owner" | "agent";
export type PayablesMethod = "cash" | "upi" | "bank" | "cheque";
export type PayablesKind = "bill" | "payment" | "adjustment";
export const PAYABLES_METHODS: readonly PayablesMethod[] = ["cash", "upi", "bank", "cheque"];

/** The part of pg.Pool / PoolClient used here. */
type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }> };

export type PayablesEntryOptions = {
  note?: string | null;
  createdBy?: PayablesActor;
  /** Run inside the caller's transaction. */
  client?: PoolClient | Db;
};

export type AddBillOptions = PayablesEntryOptions & {
  reorderId?: string | null;
  /** The vendor's own bill or invoice number. */
  billNo?: string | null;
  /** YYYY-MM-DD. When omitted, the vendor's credit_days (if set) from today. */
  dueDate?: string | null;
};

export type VendorLedgerEntry = {
  id: string;
  vendor_id: string;
  reorder_id: string | null;
  kind: PayablesKind;
  sign: 1 | -1;
  amount_paise: number;
  method: PayablesMethod | null;
  reference: string | null;
  due_date: string | null;
  note: string | null;
  created_by: PayablesActor;
  reversed_of: string | null;
  reversed: boolean;
  created_at: string;
};

export type VendorDue = {
  vendor_id: string;
  name: string;
  phone: string | null;
  active: boolean;
  credit_days: number | null;
  balance_paise: number;
  /** Whole days since the oldest bill that is still unpaid (payments clear the oldest first). */
  oldest_unpaid_days: number | null;
  oldest_unpaid_bill_date: string | null;
  overdue_paise: number;
  /** Earliest due date among bills that are still unpaid. */
  next_due_date: string | null;
  last_entry_at: string | null;
};

export type VendorDueListOptions = {
  q?: string;
  sort?: "balance" | "name" | "oldest" | "due" | "overdue";
  dir?: "asc" | "desc";
  /** Only vendors with an overdue amount. */
  overdueOnly?: boolean;
  limit?: number;
  offset?: number;
};

function assertUuid(value: string, label: string): void {
  if (!UUID_RE.test(value)) throw new HttpError(400, `${label} must be a uuid`);
}

function assertAmount(amountPaise: number): number {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new HttpError(400, "amount must be a whole number of paise above zero");
  if (amountPaise > MAX_ENTRY_PAISE) throw new HttpError(400, "amount is too large");
  return amountPaise;
}

function cleanText(value: string | null | undefined, max: number): string | null {
  const text = (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return text || null;
}

/** YYYY-MM-DD that is a real calendar date, or null for empty input. */
export function parseDueDate(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !DATE_RE.test(value.trim())) throw new HttpError(400, "due date must look like 2026-12-31");
  const text = value.trim();
  const parsed = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) throw new HttpError(400, "due date is not a real date");
  return text;
}

export function parseMethod(value: unknown): PayablesMethod {
  const found = PAYABLES_METHODS.find((item) => item === value);
  if (!found) throw new HttpError(400, "method must be cash, upi, bank or cheque");
  return found;
}

/** Credit days: a whole number 0 to 365, or null to clear. */
export function parseCreditDays(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "string" && /^\d{1,3}$/.test(value.trim()) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 365) throw new HttpError(400, "credit days must be a whole number from 0 to 365");
  return n;
}

async function withDb<T>(client: Db | undefined, fn: (db: Db) => Promise<T>): Promise<T> {
  if (client) return fn(client);
  const conn = await getPool().connect();
  try {
    await conn.query("BEGIN");
    const value = await fn(conn);
    await conn.query("COMMIT");
    return value;
  } catch (err) {
    try {
      await conn.query("ROLLBACK");
    } catch {
      /* surface the original error */
    }
    throw err;
  } finally {
    conn.release();
  }
}

async function logAction(db: Db, shopId: string, actor: PayablesActor, action: string, detail: Record<string, unknown>) {
  await db.query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, $2, $3, $4::jsonb)`, [
    shopId,
    actor,
    action,
    JSON.stringify(detail),
  ]);
}

/** Lock the vendor row so concurrent writes for one vendor queue up. Returns credit_days. 404 when not in this shop. */
async function lockVendor(db: Db, shopId: string, vendorId: string): Promise<{ id: string; credit_days: number | null }> {
  assertUuid(shopId, "shop_id");
  assertUuid(vendorId, "vendor id");
  const found = await db.query(`SELECT id, credit_days FROM suppliers WHERE id = $1 AND shop_id = $2 FOR UPDATE`, [vendorId, shopId]);
  if (found.rows.length === 0) throw new HttpError(404, "Vendor not found");
  const days = found.rows[0]!.credit_days;
  return { id: String(found.rows[0]!.id), credit_days: days == null ? null : Number(days) };
}

async function balanceIn(db: Db, shopId: string, vendorId: string): Promise<number> {
  const result = await db.query(
    `SELECT coalesce(sum(sign * amount_paise), 0)::bigint AS balance FROM vendor_ledger WHERE shop_id = $1 AND vendor_id = $2`,
    [shopId, vendorId],
  );
  return Number(result.rows[0]?.balance ?? 0);
}

async function insertEntry(
  db: Db,
  input: {
    shopId: string;
    vendorId: string;
    reorderId: string | null;
    kind: PayablesKind;
    sign: 1 | -1;
    amountPaise: number;
    method: PayablesMethod | null;
    reference: string | null;
    dueDate: string | null;
    note: string | null;
    createdBy: PayablesActor;
    reversedOf: string | null;
  },
): Promise<string> {
  const inserted = await db.query(
    `INSERT INTO vendor_ledger (shop_id, vendor_id, reorder_id, kind, sign, amount_paise, method, reference, due_date, note, created_by, reversed_of)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10, $11, $12) RETURNING id`,
    [
      input.shopId,
      input.vendorId,
      input.reorderId,
      input.kind,
      input.sign,
      input.amountPaise,
      input.method,
      input.reference,
      input.dueDate,
      input.note,
      input.createdBy,
      input.reversedOf,
    ],
  );
  const id = String(inserted.rows[0]!.id);
  await logAction(db, input.shopId, input.createdBy, `vendor_${input.reversedOf ? "reversed" : input.kind}`, {
    entry_id: id,
    vendor_id: input.vendorId,
    reorder_id: input.reorderId,
    amount_paise: input.amountPaise,
    method: input.method,
    reference: input.reference,
    due_date: input.dueDate,
    reversed_of: input.reversedOf,
  });
  return id;
}

/** The vendor sent a bill. Balance goes up. At most one standing bill per purchase order (reorder_id). */
export async function addBill(
  shopId: string,
  vendorId: string,
  amountPaise: number,
  options: AddBillOptions = {},
): Promise<{ id: string; vendor_id: string; due_date: string | null; balance_paise: number }> {
  assertAmount(amountPaise);
  const reorderId = options.reorderId ?? null;
  if (reorderId) assertUuid(reorderId, "reorder id");
  const dueDate = parseDueDate(options.dueDate);
  return withDb(options.client, async (db) => {
    const vendor = await lockVendor(db, shopId, vendorId);
    if (reorderId) {
      const draft = await db.query(`SELECT supplier_id FROM reorder_drafts WHERE id = $1 AND shop_id = $2`, [reorderId, shopId]);
      if (draft.rows.length === 0) throw new HttpError(404, "Purchase order not found");
      if (String(draft.rows[0]!.supplier_id) !== vendor.id) throw new HttpError(409, "This purchase order belongs to a different vendor");
      const existing = await db.query(
        `SELECT 1 FROM vendor_ledger l
         WHERE l.reorder_id = $1 AND l.kind = 'bill' AND NOT EXISTS (SELECT 1 FROM vendor_ledger r WHERE r.reversed_of = l.id)`,
        [reorderId],
      );
      if (existing.rows.length > 0) throw new HttpError(409, "A bill is already recorded for this purchase order");
    }
    const due = dueDate ?? (vendor.credit_days == null ? null : await dueFromCreditDays(db, vendor.credit_days));
    const id = await insertEntry(db, {
      shopId,
      vendorId: vendor.id,
      reorderId,
      kind: "bill",
      sign: 1,
      amountPaise,
      method: null,
      reference: cleanText(options.billNo, REFERENCE_MAX),
      dueDate: due,
      note: cleanText(options.note, NOTE_MAX),
      createdBy: options.createdBy ?? "owner",
      reversedOf: null,
    });
    return { id, vendor_id: vendor.id, due_date: due, balance_paise: await balanceIn(db, shopId, vendor.id) };
  });
}

async function dueFromCreditDays(db: Db, days: number): Promise<string> {
  const result = await db.query(`SELECT to_char(current_date + $1::int, 'YYYY-MM-DD') AS due`, [days]);
  return String(result.rows[0]!.due);
}

/**
 * The shop pays a vendor. Paying more than is owed is refused unless advance is true, which the caller must
 * set explicitly (the balance then goes negative: an advance with the vendor).
 */
export async function recordPayment(
  shopId: string,
  vendorId: string,
  amountPaise: number,
  method: PayablesMethod,
  options: PayablesEntryOptions & { advance?: boolean; reference?: string | null } = {},
): Promise<{ id: string; vendor_id: string; balance_paise: number }> {
  assertAmount(amountPaise);
  parseMethod(method);
  return withDb(options.client, async (db) => {
    const vendor = await lockVendor(db, shopId, vendorId);
    const before = await balanceIn(db, shopId, vendor.id);
    if (options.advance !== true && amountPaise > Math.max(0, before)) {
      throw new HttpError(409, `Payment is more than the ${Math.max(0, before) / 100} rupees owed. Mark it as an advance to continue`);
    }
    const id = await insertEntry(db, {
      shopId,
      vendorId: vendor.id,
      reorderId: null,
      kind: "payment",
      sign: -1,
      amountPaise,
      method,
      reference: cleanText(options.reference, REFERENCE_MAX),
      dueDate: null,
      note: cleanText(options.note, NOTE_MAX),
      createdBy: options.createdBy ?? "owner",
      reversedOf: null,
    });
    return { id, vendor_id: vendor.id, balance_paise: before - amountPaise };
  });
}

/** Undo an entry by adding the opposite one (an adjustment pointing at the original). Each entry can be reversed once. */
export async function reverseEntry(
  shopId: string,
  entryId: string,
  options: PayablesEntryOptions = {},
): Promise<{ id: string; reversed_of: string; vendor_id: string; balance_paise: number }> {
  assertUuid(shopId, "shop_id");
  assertUuid(entryId, "entry id");
  return withDb(options.client, async (db) => {
    const found = await db.query(
      `SELECT id, vendor_id, reorder_id, sign, amount_paise, reversed_of FROM vendor_ledger WHERE id = $1 AND shop_id = $2`,
      [entryId, shopId],
    );
    if (found.rows.length === 0) throw new HttpError(404, "Entry not found");
    const entry = found.rows[0]!;
    if (entry.reversed_of) throw new HttpError(409, "A reversal cannot be reversed. Add a new entry instead");
    const vendor = await lockVendor(db, shopId, String(entry.vendor_id));
    const already = await db.query(`SELECT 1 FROM vendor_ledger WHERE reversed_of = $1`, [entryId]);
    if (already.rows.length > 0) throw new HttpError(409, "This entry was already reversed");
    if (Number(entry.sign) === 1) {
      const now = await balanceIn(db, shopId, vendor.id);
      if (now - Number(entry.amount_paise) < 0) {
        throw new HttpError(409, "Reversing this bill would leave the vendor overpaid. Reverse their payment first");
      }
    }
    const id = await insertEntry(db, {
      shopId,
      vendorId: vendor.id,
      reorderId: entry.reorder_id ? String(entry.reorder_id) : null,
      kind: "adjustment",
      sign: Number(entry.sign) === 1 ? -1 : 1,
      amountPaise: Number(entry.amount_paise),
      method: null,
      reference: null,
      dueDate: null,
      note: cleanText(options.note, NOTE_MAX) ?? "Reversal",
      createdBy: options.createdBy ?? "owner",
      reversedOf: entryId,
    });
    return { id, reversed_of: entryId, vendor_id: vendor.id, balance_paise: await balanceIn(db, shopId, vendor.id) };
  });
}

/** Set (or clear with null) how many days of credit a vendor gives. Used for the default bill due date. */
export async function setCreditDays(
  shopId: string,
  vendorId: string,
  days: number | null,
  options: PayablesEntryOptions = {},
): Promise<{ vendor_id: string; credit_days: number | null }> {
  const value = parseCreditDays(days);
  return withDb(options.client, async (db) => {
    const vendor = await lockVendor(db, shopId, vendorId);
    await db.query(`UPDATE suppliers SET credit_days = $1 WHERE id = $2`, [value, vendor.id]);
    await logAction(db, shopId, options.createdBy ?? "owner", "vendor_credit_days", { vendor_id: vendor.id, credit_days: value });
    return { vendor_id: vendor.id, credit_days: value };
  });
}

export async function getBalance(shopId: string, vendorId: string): Promise<{ vendor_id: string; balance_paise: number }> {
  assertUuid(shopId, "shop_id");
  assertUuid(vendorId, "vendor id");
  const db = getPool() as unknown as Db;
  const found = await db.query(`SELECT id FROM suppliers WHERE id = $1 AND shop_id = $2`, [vendorId, shopId]);
  if (found.rows.length === 0) throw new HttpError(404, "Vendor not found");
  return { vendor_id: vendorId, balance_paise: await balanceIn(db, shopId, vendorId) };
}

const DUE_SORTS: Record<string, string> = {
  balance: "a.balance",
  name: "lower(s.name)",
  oldest: "a.oldest_unpaid_at",
  due: "a.next_due",
  overdue: "a.overdue",
};

/**
 * Per-vendor figures. Only standing entries count for aging (not reversed ones, not reversals).
 * Bills are paid off oldest first: paid = total debits - balance, and a bill's unpaid part is what is left of
 * it once the running debit total passes what has been paid.
 */
const DUES_SQL = `WITH e AS (
    SELECT l.vendor_id AS vid, l.id, l.sign, l.amount_paise, l.due_date, l.created_at, l.kind,
      sum(CASE WHEN l.sign = 1 THEN l.amount_paise ELSE 0 END) OVER (PARTITION BY l.vendor_id ORDER BY l.created_at, l.id) AS cum_debit,
      sum(CASE WHEN l.sign = 1 THEN l.amount_paise ELSE 0 END) OVER (PARTITION BY l.vendor_id) AS total_debit,
      sum(l.sign * l.amount_paise) OVER (PARTITION BY l.vendor_id) AS balance
    FROM vendor_ledger l
    WHERE l.shop_id = $1 AND l.reversed_of IS NULL
      AND NOT EXISTS (SELECT 1 FROM vendor_ledger r WHERE r.reversed_of = l.id)
  ),
  u AS (
    SELECT vid, sign, amount_paise, due_date, created_at, kind, balance,
           least(amount_paise, greatest(0, cum_debit - (total_debit - balance))) AS unpaid
    FROM e
  ),
  a AS (
    SELECT vid, max(balance)::bigint AS balance,
           min(created_at) FILTER (WHERE sign = 1 AND unpaid > 0) AS oldest_unpaid_at,
           coalesce(sum(unpaid) FILTER (WHERE sign = 1 AND due_date < current_date), 0)::bigint AS overdue,
           min(due_date) FILTER (WHERE sign = 1 AND unpaid > 0 AND due_date IS NOT NULL) AS next_due,
           max(created_at) AS last_entry_at
    FROM u GROUP BY vid
  )`;

function dateText(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value ? String(value).slice(0, 10) : null;
}

function timeText(value: unknown): string | null {
  return value instanceof Date ? value.toISOString() : value ? String(value) : null;
}

function mapDue(row: Record<string, unknown>): VendorDue {
  return {
    vendor_id: String(row.vendor_id),
    name: String(row.name ?? ""),
    phone: row.phone ? String(row.phone) : null,
    active: row.active !== false,
    credit_days: row.credit_days == null ? null : Number(row.credit_days),
    balance_paise: Number(row.balance ?? 0),
    oldest_unpaid_days: row.oldest_days == null ? null : Number(row.oldest_days),
    oldest_unpaid_bill_date: timeText(row.oldest_unpaid_at)?.slice(0, 10) ?? null,
    overdue_paise: Number(row.overdue ?? 0),
    next_due_date: dateText(row.next_due),
    last_entry_at: timeText(row.last_entry_at),
  };
}

/** Vendors the shop owes money: paged, sortable, searchable. Totals cover every match, not just the page. */
export async function vendorDues(
  shopId: string,
  options: VendorDueListOptions = {},
): Promise<{ items: VendorDue[]; total: number; limit: number; offset: number; total_outstanding_paise: number; total_overdue_paise: number }> {
  assertUuid(shopId, "shop_id");
  const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 25)));
  const offset = Math.max(0, Math.trunc(options.offset ?? 0));
  const args: unknown[] = [shopId];
  const where: string[] = ["a.balance > 0"];
  const term = options.q?.trim();
  if (term) {
    args.push(likePattern(term));
    where.push(`(s.name ILIKE $${args.length} OR s.phone ILIKE $${args.length})`);
  }
  if (options.overdueOnly) where.push("a.overdue > 0");
  const column = DUE_SORTS[options.sort ?? "balance"] ?? DUE_SORTS.balance;
  const dir = (options.dir ?? (options.sort === "name" || options.sort === "due" || options.sort === "oldest" ? "asc" : "desc")) === "asc" ? "ASC" : "DESC";
  const from = `FROM a JOIN suppliers s ON s.id = a.vid WHERE s.shop_id = $1 AND ${where.join(" AND ")}`;
  const totals = await getPool().query(
    `${DUES_SQL} SELECT count(*)::int AS total, coalesce(sum(a.balance), 0)::bigint AS outstanding, coalesce(sum(a.overdue), 0)::bigint AS overdue ${from}`,
    args,
  );
  const pageArgs = [...args, limit, offset];
  const rows = await getPool().query(
    `${DUES_SQL}
     SELECT s.id AS vendor_id, s.name, s.phone, s.active, s.credit_days, a.balance, a.oldest_unpaid_at, a.overdue, to_char(a.next_due, 'YYYY-MM-DD') AS next_due, a.last_entry_at,
            floor(extract(epoch FROM (clock_timestamp() - a.oldest_unpaid_at)) / 86400)::int AS oldest_days
     ${from}
     ORDER BY ${column} ${dir} NULLS LAST, lower(s.name) ASC, s.id ASC
     LIMIT $${pageArgs.length - 1} OFFSET $${pageArgs.length}`,
    pageArgs,
  );
  return {
    items: rows.rows.map(mapDue),
    total: Number(totals.rows[0]?.total ?? 0),
    limit,
    offset,
    total_outstanding_paise: Number(totals.rows[0]?.outstanding ?? 0),
    total_overdue_paise: Number(totals.rows[0]?.overdue ?? 0),
  };
}

/** Whole-shop payables: what is owed, what is overdue, how many vendors are owed, and advances paid. */
export async function payablesTotals(shopId: string): Promise<{
  total_outstanding_paise: number;
  total_overdue_paise: number;
  vendors_owed: number;
  vendors_overdue: number;
  advance_paise: number;
}> {
  assertUuid(shopId, "shop_id");
  const result = await getPool().query(
    `${DUES_SQL}
     SELECT coalesce(sum(a.balance) FILTER (WHERE a.balance > 0), 0)::bigint AS outstanding,
            coalesce(sum(a.overdue) FILTER (WHERE a.balance > 0), 0)::bigint AS overdue,
            count(*) FILTER (WHERE a.balance > 0)::int AS owed,
            count(*) FILTER (WHERE a.balance > 0 AND a.overdue > 0)::int AS overdue_vendors,
            coalesce(-sum(a.balance) FILTER (WHERE a.balance < 0), 0)::bigint AS advance
     FROM a JOIN suppliers s ON s.id = a.vid WHERE s.shop_id = $1`,
    [shopId],
  );
  const row = result.rows[0] ?? {};
  return {
    total_outstanding_paise: Number(row.outstanding ?? 0),
    total_overdue_paise: Number(row.overdue ?? 0),
    vendors_owed: Number(row.owed ?? 0),
    vendors_overdue: Number(row.overdue_vendors ?? 0),
    advance_paise: Number(row.advance ?? 0),
  };
}

/** One vendor: balance, aging figures and ledger entries (newest first). */
export async function vendorAccount(
  shopId: string,
  vendorId: string,
  page: { limit?: number; offset?: number } = {},
): Promise<{
  vendor_id: string;
  name: string;
  credit_days: number | null;
  balance_paise: number;
  oldest_unpaid_days: number | null;
  oldest_unpaid_bill_date: string | null;
  overdue_paise: number;
  next_due_date: string | null;
  items: VendorLedgerEntry[];
  total: number;
  limit: number;
  offset: number;
}> {
  assertUuid(shopId, "shop_id");
  assertUuid(vendorId, "vendor id");
  const db = getPool() as unknown as Db;
  const limit = Math.min(100, Math.max(1, Math.trunc(page.limit ?? 25)));
  const offset = Math.max(0, Math.trunc(page.offset ?? 0));
  const summary = await db.query(
    `${DUES_SQL}
     SELECT s.name, s.credit_days, coalesce(a.balance, 0) AS balance, a.oldest_unpaid_at, coalesce(a.overdue, 0) AS overdue, to_char(a.next_due, 'YYYY-MM-DD') AS next_due,
            floor(extract(epoch FROM (clock_timestamp() - a.oldest_unpaid_at)) / 86400)::int AS oldest_days
     FROM suppliers s LEFT JOIN a ON a.vid = s.id WHERE s.id = $2 AND s.shop_id = $1`,
    [shopId, vendorId],
  );
  if (summary.rows.length === 0) throw new HttpError(404, "Vendor not found");
  const entries = await db.query(
    `SELECT l.id, l.vendor_id, l.reorder_id, l.kind, l.sign, l.amount_paise, l.method, l.reference, to_char(l.due_date, 'YYYY-MM-DD') AS due_date, l.note, l.created_by, l.reversed_of, l.created_at,
            EXISTS (SELECT 1 FROM vendor_ledger r WHERE r.reversed_of = l.id) AS reversed,
            count(*) OVER ()::int AS total
     FROM vendor_ledger l WHERE l.shop_id = $1 AND l.vendor_id = $2
     ORDER BY l.created_at DESC, l.id DESC LIMIT $3 OFFSET $4`,
    [shopId, vendorId, limit, offset],
  );
  const head = mapDue({ ...summary.rows[0]!, vendor_id: vendorId });
  const owed = head.balance_paise > 0;
  return {
    vendor_id: vendorId,
    name: head.name,
    credit_days: head.credit_days,
    balance_paise: head.balance_paise,
    oldest_unpaid_days: owed ? head.oldest_unpaid_days : null,
    oldest_unpaid_bill_date: owed ? head.oldest_unpaid_bill_date : null,
    overdue_paise: owed ? head.overdue_paise : 0,
    next_due_date: owed ? head.next_due_date : null,
    items: entries.rows.map((row) => ({
      id: String(row.id),
      vendor_id: String(row.vendor_id),
      reorder_id: row.reorder_id ? String(row.reorder_id) : null,
      kind: row.kind as PayablesKind,
      sign: Number(row.sign) === 1 ? 1 : -1,
      amount_paise: Number(row.amount_paise),
      method: row.method ? (String(row.method) as PayablesMethod) : null,
      reference: row.reference ? String(row.reference) : null,
      due_date: dateText(row.due_date),
      note: row.note ? String(row.note) : null,
      created_by: row.created_by === "agent" ? "agent" : "owner",
      reversed_of: row.reversed_of ? String(row.reversed_of) : null,
      reversed: row.reversed === true,
      created_at: timeText(row.created_at) ?? "",
    })),
    total: Number(entries.rows[0]?.total ?? 0),
    limit,
    offset,
  };
}
