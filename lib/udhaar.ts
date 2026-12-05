/**
 * Udhaar: customer credit ledger (what customers owe the shop). Table customer_ledger, append-only.
 * Balance owed = sum(sign * amount_paise): credit +, payment -, adjustment either way.
 * Unrelated to stock_ledger (inventory).
 * Merged customers: reads group every entry of a merged duplicate under the customer it was merged into,
 * and writes always land on that kept customer.
 */
import type { PoolClient } from "pg";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { likePattern } from "./pagination";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Largest single entry: Rs 10,00,000. */
export const MAX_ENTRY_PAISE = 100_000_000;
const NOTE_MAX = 200;

export type UdhaarActor = "owner" | "agent";
export type UdhaarMethod = "cash" | "upi";
export type UdhaarKind = "credit" | "payment" | "adjustment";

/** The part of pg.Pool / PoolClient used here. */
type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }> };

export type UdhaarEntryOptions = {
  orderId?: string | null;
  note?: string | null;
  createdBy?: UdhaarActor;
  /** Run inside the caller's transaction. */
  client?: PoolClient | Db;
};

export type LedgerEntry = {
  id: string;
  customer_id: string;
  order_id: string | null;
  kind: UdhaarKind;
  sign: 1 | -1;
  amount_paise: number;
  method: UdhaarMethod | null;
  note: string | null;
  created_by: UdhaarActor;
  reversed_of: string | null;
  reversed: boolean;
  created_at: string;
};

export type CustomerBalance = {
  customer_id: string;
  name: string;
  phone: string | null;
  archived: boolean;
  balance_paise: number;
  /** Whole days since the oldest credit that is still unpaid (payments clear the oldest first). */
  oldest_unpaid_days: number | null;
  last_entry_at: string | null;
};

export type BalanceListOptions = {
  q?: string;
  sort?: "balance" | "name" | "oldest" | "recent";
  dir?: "asc" | "desc";
  minAmountPaise?: number;
  olderThanDays?: number;
  includeArchived?: boolean;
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

function cleanNote(note: string | null | undefined): string | null {
  const text = (note ?? "").replace(/\s+/g, " ").trim().slice(0, NOTE_MAX);
  return text || null;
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

/** Customers that count as one: the kept customer plus everyone merged into it (any depth). */
const GROUP_IDS_SQL = `WITH RECURSIVE grp(id) AS (
    SELECT id FROM customers WHERE id = $1 AND shop_id = $2
    UNION
    SELECT c.id FROM customers c JOIN grp g ON c.merged_into = g.id WHERE c.shop_id = $2
  )`;

/** Follow merged_into to the customer the owner kept. 404 when the customer is not in this shop. */
export async function resolveCustomerId(db: Db, shopId: string, customerId: string): Promise<string> {
  assertUuid(shopId, "shop_id");
  assertUuid(customerId, "customer id");
  let current = customerId;
  for (let hops = 0; hops < 20; hops += 1) {
    const found = await db.query(`SELECT id, merged_into FROM customers WHERE id = $1 AND shop_id = $2`, [current, shopId]);
    if (found.rows.length === 0) throw new HttpError(404, "Customer not found");
    const next = found.rows[0]!.merged_into;
    if (!next) return String(found.rows[0]!.id);
    current = String(next);
  }
  throw new HttpError(409, "Customer merge chain is too long");
}

async function logAction(db: Db, shopId: string, actor: UdhaarActor, action: string, detail: Record<string, unknown>) {
  await db.query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, $2, $3, $4::jsonb)`, [
    shopId,
    actor,
    action,
    JSON.stringify(detail),
  ]);
}

async function balanceIn(db: Db, shopId: string, customerId: string): Promise<number> {
  const result = await db.query(
    `${GROUP_IDS_SQL}
     SELECT coalesce(sum(sign * amount_paise), 0)::bigint AS balance
     FROM customer_ledger WHERE shop_id = $2 AND customer_id IN (SELECT id FROM grp)`,
    [customerId, shopId],
  );
  return Number(result.rows[0]?.balance ?? 0);
}

async function insertEntry(
  db: Db,
  input: {
    shopId: string;
    customerId: string;
    orderId: string | null;
    kind: UdhaarKind;
    sign: 1 | -1;
    amountPaise: number;
    method: UdhaarMethod | null;
    note: string | null;
    createdBy: UdhaarActor;
    reversedOf: string | null;
  },
): Promise<string> {
  const inserted = await db.query(
    `INSERT INTO customer_ledger (shop_id, customer_id, order_id, kind, sign, amount_paise, method, note, created_by, reversed_of)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      input.shopId,
      input.customerId,
      input.orderId,
      input.kind,
      input.sign,
      input.amountPaise,
      input.method,
      input.note,
      input.createdBy,
      input.reversedOf,
    ],
  );
  const id = String(inserted.rows[0]!.id);
  await logAction(db, input.shopId, input.createdBy, `udhaar_${input.reversedOf ? "reversed" : input.kind}`, {
    entry_id: id,
    customer_id: input.customerId,
    order_id: input.orderId,
    amount_paise: input.amountPaise,
    method: input.method,
    reversed_of: input.reversedOf,
  });
  return id;
}

/** Lock the kept customer row so concurrent writes for one customer queue up. */
async function lockCustomer(db: Db, shopId: string, customerId: string): Promise<string> {
  const kept = await resolveCustomerId(db, shopId, customerId);
  await db.query(`SELECT id FROM customers WHERE id = $1 FOR UPDATE`, [kept]);
  return kept;
}

/** Customer takes goods on credit. Balance goes up. */
export async function addCredit(
  shopId: string,
  customerId: string,
  amountPaise: number,
  options: UdhaarEntryOptions = {},
): Promise<{ id: string; customer_id: string; balance_paise: number }> {
  assertAmount(amountPaise);
  if (options.orderId) assertUuid(options.orderId, "order id");
  return withDb(options.client, async (db) => {
    const kept = await lockCustomer(db, shopId, customerId);
    const id = await insertEntry(db, {
      shopId,
      customerId: kept,
      orderId: options.orderId ?? null,
      kind: "credit",
      sign: 1,
      amountPaise,
      method: null,
      note: cleanNote(options.note),
      createdBy: options.createdBy ?? "owner",
      reversedOf: null,
    });
    return { id, customer_id: kept, balance_paise: await balanceIn(db, shopId, kept) };
  });
}

/** Customer pays some of what they owe. Paying more than the balance is refused unless allowOverpay is set. */
export async function recordPayment(
  shopId: string,
  customerId: string,
  amountPaise: number,
  method: UdhaarMethod,
  options: UdhaarEntryOptions & { allowOverpay?: boolean } = {},
): Promise<{ id: string; customer_id: string; balance_paise: number }> {
  assertAmount(amountPaise);
  if (method !== "cash" && method !== "upi") throw new HttpError(400, "method must be cash or upi");
  if (options.orderId) assertUuid(options.orderId, "order id");
  return withDb(options.client, async (db) => {
    const kept = await lockCustomer(db, shopId, customerId);
    const before = await balanceIn(db, shopId, kept);
    if (!options.allowOverpay && amountPaise > before) {
      throw new HttpError(409, `Payment is more than the ${before / 100} rupees owed`);
    }
    const id = await insertEntry(db, {
      shopId,
      customerId: kept,
      orderId: options.orderId ?? null,
      kind: "payment",
      sign: -1,
      amountPaise,
      method,
      note: cleanNote(options.note),
      createdBy: options.createdBy ?? "owner",
      reversedOf: null,
    });
    return { id, customer_id: kept, balance_paise: before - amountPaise };
  });
}

/**
 * Payment for an order that was on udhaar: records the order total, but never more than the customer
 * still owes (earlier payments already reduced it). Returns the paise recorded, 0 when nothing is owed.
 */
export async function recordOrderPayment(
  shopId: string,
  customerId: string,
  orderTotalPaise: number,
  method: UdhaarMethod,
  options: UdhaarEntryOptions = {},
): Promise<number> {
  assertAmount(orderTotalPaise);
  return withDb(options.client, async (db) => {
    const kept = await lockCustomer(db, shopId, customerId);
    const owed = await balanceIn(db, shopId, kept);
    const amount = Math.min(orderTotalPaise, owed);
    if (amount <= 0) return 0;
    await insertEntry(db, {
      shopId,
      customerId: kept,
      orderId: options.orderId ?? null,
      kind: "payment",
      sign: -1,
      amountPaise: amount,
      method,
      note: cleanNote(options.note),
      createdBy: options.createdBy ?? "owner",
      reversedOf: null,
    });
    return amount;
  });
}

/** Undo an entry by adding the opposite one (an adjustment pointing at the original). Each entry can be reversed once. */
export async function reverseEntry(
  shopId: string,
  entryId: string,
  options: UdhaarEntryOptions & { allowOrderLinked?: boolean } = {},
): Promise<{ id: string; reversed_of: string; customer_id: string; balance_paise: number }> {
  assertUuid(shopId, "shop_id");
  assertUuid(entryId, "entry id");
  return withDb(options.client, async (db) => {
    const found = await db.query(
      `SELECT id, customer_id, order_id, sign, amount_paise, reversed_of FROM customer_ledger WHERE id = $1 AND shop_id = $2`,
      [entryId, shopId],
    );
    if (found.rows.length === 0) throw new HttpError(404, "Entry not found");
    const entry = found.rows[0]!;
    // A credit that belongs to an order is undone by cancelling the order, so status and ledger cannot disagree.
    if (entry.order_id && Number(entry.sign) === 1 && !entry.reversed_of && !options.allowOrderLinked) {
      const order = await db.query(`SELECT status FROM orders WHERE id = $1`, [entry.order_id]);
      if (order.rows[0]?.status === "on_credit") throw new HttpError(409, "This credit belongs to an order on udhaar. Cancel the order to reverse it");
    }
    if (entry.reversed_of) throw new HttpError(409, "A reversal cannot be reversed. Add a new entry instead");
    const kept = await lockCustomer(db, shopId, String(entry.customer_id));
    const already = await db.query(`SELECT 1 FROM customer_ledger WHERE reversed_of = $1`, [entryId]);
    if (already.rows.length > 0) throw new HttpError(409, "This entry was already reversed");
    if (Number(entry.sign) === 1) {
      const now = await balanceIn(db, shopId, kept);
      if (now - Number(entry.amount_paise) < 0) {
        throw new HttpError(409, "Reversing this credit would leave the customer overpaid. Reverse their payment first");
      }
    }
    const id = await insertEntry(db, {
      shopId,
      customerId: kept,
      orderId: entry.order_id ? String(entry.order_id) : null,
      kind: "adjustment",
      sign: Number(entry.sign) === 1 ? -1 : 1,
      amountPaise: Number(entry.amount_paise),
      method: null,
      note: cleanNote(options.note) ?? "Reversal",
      createdBy: options.createdBy ?? "owner",
      reversedOf: entryId,
    });
    return { id, reversed_of: entryId, customer_id: kept, balance_paise: await balanceIn(db, shopId, kept) };
  });
}

/** Reverse the credit an order added, if it has one that is still standing. Returns whether anything was reversed. */
export async function reverseOrderCredit(
  shopId: string,
  orderId: string,
  options: UdhaarEntryOptions = {},
): Promise<boolean> {
  assertUuid(orderId, "order id");
  return withDb(options.client, async (db) => {
    const credit = await db.query(
      `SELECT l.id FROM customer_ledger l
       WHERE l.shop_id = $1 AND l.order_id = $2 AND l.kind = 'credit'
         AND NOT EXISTS (SELECT 1 FROM customer_ledger r WHERE r.reversed_of = l.id)`,
      [shopId, orderId],
    );
    if (credit.rows.length === 0) return false;
    await reverseEntry(shopId, String(credit.rows[0]!.id), { ...options, client: db, note: options.note ?? "Order cancelled", allowOrderLinked: true });
    return true;
  });
}

export async function getBalance(shopId: string, customerId: string): Promise<{ customer_id: string; balance_paise: number }> {
  const db = getPool() as unknown as Db;
  const kept = await resolveCustomerId(db, shopId, customerId);
  return { customer_id: kept, balance_paise: await balanceIn(db, shopId, kept) };
}

const BALANCE_SORTS: Record<string, string> = {
  balance: "a.balance",
  name: "lower(c.name)",
  oldest: "a.oldest_unpaid_at",
  recent: "a.last_entry_at",
};

/**
 * Balance and oldest-unpaid date per kept customer. Debits (sign 1) are paid off oldest first; the
 * first debit whose running total passes what has been paid is the oldest unpaid one.
 */
const BALANCES_SQL = `WITH RECURSIVE roots(id, root) AS (
    SELECT id, id FROM customers WHERE shop_id = $1 AND merged_into IS NULL
    UNION ALL
    SELECT c.id, r.root FROM customers c JOIN roots r ON c.merged_into = r.id WHERE c.shop_id = $1
  ),
  e AS (
    SELECT r.root AS cid, l.sign, l.created_at,
      sum(CASE WHEN l.sign = 1 THEN l.amount_paise ELSE 0 END) OVER (PARTITION BY r.root ORDER BY l.created_at, l.id) AS cum_debit,
      sum(CASE WHEN l.sign = 1 THEN l.amount_paise ELSE 0 END) OVER (PARTITION BY r.root) AS total_debit,
      sum(l.sign * l.amount_paise) OVER (PARTITION BY r.root) AS balance
    FROM customer_ledger l JOIN roots r ON r.id = l.customer_id
    WHERE l.shop_id = $1
  ),
  a AS (
    SELECT cid, max(balance)::bigint AS balance,
           min(created_at) FILTER (WHERE sign = 1 AND cum_debit > total_debit - balance) AS oldest_unpaid_at,
           max(created_at) AS last_entry_at
    FROM e GROUP BY cid
  )`;

function mapBalance(row: Record<string, unknown>): CustomerBalance {
  const days = row.oldest_days == null ? null : Number(row.oldest_days);
  const last = row.last_entry_at;
  return {
    customer_id: String(row.customer_id),
    name: String(row.name ?? ""),
    phone: row.phone ? String(row.phone) : null,
    archived: row.archived_at != null,
    balance_paise: Number(row.balance ?? 0),
    oldest_unpaid_days: days,
    last_entry_at: last instanceof Date ? last.toISOString() : last ? String(last) : null,
  };
}

/** Customers who owe money: paged, sortable, searchable. total_outstanding_paise covers every match, not just the page. */
export async function listBalances(
  shopId: string,
  options: BalanceListOptions = {},
): Promise<{ items: CustomerBalance[]; total: number; limit: number; offset: number; total_outstanding_paise: number }> {
  assertUuid(shopId, "shop_id");
  const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 25)));
  const offset = Math.max(0, Math.trunc(options.offset ?? 0));
  const args: unknown[] = [shopId];
  const where: string[] = ["a.balance > 0"];
  if (!options.includeArchived) where.push("c.archived_at IS NULL");
  const term = options.q?.trim();
  if (term) {
    args.push(likePattern(term));
    where.push(`(c.name ILIKE $${args.length} OR c.phone ILIKE $${args.length})`);
  }
  if (options.minAmountPaise !== undefined && Number.isFinite(options.minAmountPaise) && options.minAmountPaise > 0) {
    args.push(Math.trunc(options.minAmountPaise));
    where.push(`a.balance >= $${args.length}`);
  }
  if (options.olderThanDays !== undefined && Number.isFinite(options.olderThanDays) && options.olderThanDays > 0) {
    args.push(Math.trunc(options.olderThanDays));
    where.push(`a.oldest_unpaid_at <= clock_timestamp() - make_interval(days => $${args.length}::int)`);
  }
  const whereSql = where.join(" AND ");
  const column = BALANCE_SORTS[options.sort ?? "balance"] ?? BALANCE_SORTS.balance;
  const dir = (options.dir ?? (options.sort === "name" ? "asc" : "desc")) === "asc" ? "ASC" : "DESC";
  const from = `FROM a JOIN customers c ON c.id = a.cid WHERE ${whereSql}`;
  const totals = await getPool().query(
    `${BALANCES_SQL} SELECT count(*)::int AS total, coalesce(sum(a.balance), 0)::bigint AS outstanding ${from}`,
    args,
  );
  const pageArgs = [...args, limit, offset];
  const rows = await getPool().query(
    `${BALANCES_SQL}
     SELECT c.id AS customer_id, c.name, c.phone, c.archived_at, a.balance, a.last_entry_at,
            floor(extract(epoch FROM (clock_timestamp() - a.oldest_unpaid_at)) / 86400)::int AS oldest_days
     ${from}
     ORDER BY ${column} ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC
     LIMIT $${pageArgs.length - 1} OFFSET $${pageArgs.length}`,
    pageArgs,
  );
  return {
    items: rows.rows.map(mapBalance),
    total: Number(totals.rows[0]?.total ?? 0),
    limit,
    offset,
    total_outstanding_paise: Number(totals.rows[0]?.outstanding ?? 0),
  };
}

/** Balance, oldest unpaid age and entries (newest first, merged duplicates included) for one customer. */
export async function getCustomerLedger(
  shopId: string,
  customerId: string,
  page: { limit?: number; offset?: number } = {},
): Promise<{
  customer_id: string;
  name: string;
  balance_paise: number;
  oldest_unpaid_days: number | null;
  items: LedgerEntry[];
  total: number;
  limit: number;
  offset: number;
}> {
  const db = getPool() as unknown as Db;
  const kept = await resolveCustomerId(db, shopId, customerId);
  const limit = Math.min(100, Math.max(1, Math.trunc(page.limit ?? 25)));
  const offset = Math.max(0, Math.trunc(page.offset ?? 0));
  const summary = await db.query(
    `${BALANCES_SQL}
     SELECT c.name, coalesce(a.balance, 0) AS balance,
            floor(extract(epoch FROM (clock_timestamp() - a.oldest_unpaid_at)) / 86400)::int AS oldest_days
     FROM customers c LEFT JOIN a ON a.cid = c.id WHERE c.id = $2`,
    [shopId, kept],
  );
  const entries = await db.query(
    `${GROUP_IDS_SQL}
     SELECT l.id, l.customer_id, l.order_id, l.kind, l.sign, l.amount_paise, l.method, l.note, l.created_by, l.reversed_of, l.created_at,
            EXISTS (SELECT 1 FROM customer_ledger r WHERE r.reversed_of = l.id) AS reversed,
            count(*) OVER ()::int AS total
     FROM customer_ledger l WHERE l.shop_id = $2 AND l.customer_id IN (SELECT id FROM grp)
     ORDER BY l.created_at DESC, l.id DESC LIMIT $3 OFFSET $4`,
    [kept, shopId, limit, offset],
  );
  const balance = Number(summary.rows[0]?.balance ?? 0);
  return {
    customer_id: kept,
    name: String(summary.rows[0]?.name ?? ""),
    balance_paise: balance,
    oldest_unpaid_days: balance > 0 && summary.rows[0]?.oldest_days != null ? Number(summary.rows[0]!.oldest_days) : null,
    items: entries.rows.map((row) => ({
      id: String(row.id),
      customer_id: String(row.customer_id),
      order_id: row.order_id ? String(row.order_id) : null,
      kind: row.kind as UdhaarKind,
      sign: Number(row.sign) === 1 ? 1 : -1,
      amount_paise: Number(row.amount_paise),
      method: row.method ? (String(row.method) as UdhaarMethod) : null,
      note: row.note ? String(row.note) : null,
      created_by: row.created_by === "agent" ? "agent" : "owner",
      reversed_of: row.reversed_of ? String(row.reversed_of) : null,
      reversed: row.reversed === true,
      created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ""),
    })),
    total: Number(entries.rows[0]?.total ?? 0),
    limit,
    offset,
  };
}
