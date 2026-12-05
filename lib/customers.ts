import {
  parseChatLanguagePreference,
  type ChatLanguagePreference,
} from "./chat-language-preference";
import { phonesMatch } from "./customer-contact";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { likePattern } from "./pagination";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CustomerProfile = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  language: ChatLanguagePreference;
};

export type OwnerCustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  created_at: string;
  archived: boolean;
  /** Another active customer shares this contact number (last 10 digits). */
  duplicate_phone: boolean;
  /** Oldest active customer with the same number that is older than this row, if any. */
  merge_into: { id: string; name: string } | null;
};

function assertUuid(value: string, label: string): void {
  if (!UUID_RE.test(value)) throw new HttpError(400, `${label} must be a uuid`);
}

export async function loadCustomerProfile(customerId: string, shopId: string): Promise<CustomerProfile | null> {
  assertUuid(customerId, "customer_id");
  assertUuid(shopId, "shop_id");
  const found = await getPool().query(
    `SELECT id, name, phone, email, language
     FROM customers
     WHERE id = $1 AND shop_id = $2
     LIMIT 1`,
    [customerId, shopId],
  );
  if (found.rows.length === 0) return null;
  const row = found.rows[0];
  const name = typeof row.name === "string" ? row.name.trim() : "";
  if (!name) return null;
  return {
    id: String(row.id),
    name,
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    language: parseChatLanguagePreference(row.language),
  };
}

export type CustomerListOptions = { q?: string; sort?: string; dir?: string };

const CUSTOMER_SORTS: Record<string, string> = {
  name: "lower(name)",
  phone: "phone",
  email: "lower(email)",
};

/** SQL phone key: last 10 digits when the number has 10 to 15 digits, else NULL (matches normalizePhone). */
const phoneKey = (col: string) =>
  `(CASE WHEN length(regexp_replace(${col}, '\\D', '', 'g')) BETWEEN 10 AND 15
         THEN right(regexp_replace(${col}, '\\D', '', 'g'), 10) END)`;

/** Correlated predicate: d is another active customer in the same shop sharing c's number. */
const DUP_JOIN = `d.shop_id = c.shop_id AND d.merged_into IS NULL AND d.archived_at IS NULL AND d.id <> c.id
  AND c.phone IS NOT NULL AND d.phone IS NOT NULL AND ${phoneKey("c.phone")} = ${phoneKey("d.phone")}`;

function customerWhere(includeArchived: boolean, q: string | undefined, args: unknown[]): string {
  let sql = `shop_id = $1 AND merged_into IS NULL${includeArchived ? "" : " AND archived_at IS NULL"}`;
  const term = q?.trim();
  if (term) {
    args.push(likePattern(term));
    const n = args.length;
    sql += ` AND (name ILIKE $${n} OR phone ILIKE $${n} OR email ILIKE $${n})`;
  }
  return sql;
}

export async function countCustomers(
  shopId: string,
  includeArchived = false,
  options: CustomerListOptions = {},
): Promise<number> {
  assertUuid(shopId, "shop_id");
  const args: unknown[] = [shopId];
  const where = customerWhere(includeArchived, options.q, args);
  const result = await getPool().query(`SELECT count(*)::int AS total FROM customers WHERE ${where}`, args);
  return Number(result.rows[0]?.total ?? 0);
}

export async function listCustomers(
  shopId: string,
  includeArchived = false,
  page?: { limit: number; offset: number },
  options: CustomerListOptions = {},
): Promise<OwnerCustomerRow[]> {
  assertUuid(shopId, "shop_id");
  const args: unknown[] = [shopId];
  const where = customerWhere(includeArchived, options.q, args);
  // Sort column comes from a whitelist, never from the request text.
  const column = CUSTOMER_SORTS[options.sort ?? ""] ?? CUSTOMER_SORTS.name;
  const dir = options.dir === "desc" ? "DESC" : "ASC";
  let limitSql = "";
  if (page) {
    args.push(page.limit, page.offset);
    limitSql = ` LIMIT $${args.length - 1} OFFSET $${args.length}`;
  }
  const result = await getPool().query(
    `SELECT c.id, c.name, c.phone, c.email, c.created_at, c.archived_at,
            EXISTS (SELECT 1 FROM customers d WHERE ${DUP_JOIN}) AS duplicate_phone,
            (SELECT d.id FROM customers d WHERE ${DUP_JOIN}
               AND (d.created_at, d.id) < (c.created_at, c.id)
               ORDER BY d.created_at ASC, d.id ASC LIMIT 1) AS merge_into_id,
            (SELECT d.name FROM customers d WHERE ${DUP_JOIN}
               AND (d.created_at, d.id) < (c.created_at, c.id)
               ORDER BY d.created_at ASC, d.id ASC LIMIT 1) AS merge_into_name
     FROM customers c
     WHERE ${where}
     ORDER BY ${column} ${dir} NULLS LAST, lower(name) ASC, created_at DESC, id ASC${limitSql}`,
    args,
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    name: String(row.name ?? ""),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ""),
    archived: row.archived_at != null,
    duplicate_phone: row.duplicate_phone === true,
    merge_into: row.merge_into_id ? { id: String(row.merge_into_id), name: String(row.merge_into_name ?? "") } : null,
  }));
}

/** Hide (or restore) a customer in the owner directory. Orders and chats are kept. */
export async function setCustomerArchived(shopId: string, customerId: string, archived: boolean): Promise<void> {
  assertUuid(shopId, "shop_id");
  assertUuid(customerId, "customer id");
  const updated = await getPool().query(
    `UPDATE customers SET archived_at = ${archived ? "COALESCE(archived_at, clock_timestamp())" : "NULL"}
     WHERE id = $1 AND shop_id = $2 AND merged_into IS NULL RETURNING id`,
    [customerId, shopId],
  );
  if (updated.rows.length === 0) throw new HttpError(404, "Customer not found");
}

/**
 * Merge a duplicate into the customer to keep. Both need the same contact number.
 * Orders, chat threads and messages move to the kept row; the duplicate is archived and linked.
 */
export async function mergeCustomers(
  shopId: string,
  keepId: string,
  duplicateId: string,
): Promise<{ kept: string; merged: string; orders_moved: number }> {
  assertUuid(shopId, "shop_id");
  assertUuid(keepId, "keep id");
  assertUuid(duplicateId, "duplicate id");
  if (keepId === duplicateId) throw new HttpError(400, "Pick two different customers to merge");
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      `SELECT id, phone FROM customers WHERE id = ANY($1::uuid[]) AND shop_id = $2 AND merged_into IS NULL
       ORDER BY id FOR UPDATE`,
      [[keepId, duplicateId], shopId],
    );
    if (found.rows.length !== 2) throw new HttpError(404, "Customer not found");
    const keep = found.rows.find((row) => String(row.id) === keepId);
    const dup = found.rows.find((row) => String(row.id) === duplicateId);
    if (!phonesMatch(keep?.phone, dup?.phone)) {
      throw new HttpError(409, "Only customers with the same contact number can be merged");
    }
    const moved = await client.query(`UPDATE orders SET customer_id = $1 WHERE customer_id = $2 AND shop_id = $3`, [keepId, duplicateId, shopId]);
    await client.query(`UPDATE chat_threads SET customer_id = $1 WHERE customer_id = $2 AND shop_id = $3`, [keepId, duplicateId, shopId]);
    await client.query(`UPDATE messages SET customer_id = $1 WHERE customer_id = $2 AND shop_id = $3`, [keepId, duplicateId, shopId]);
    await client.query(
      `UPDATE customers SET merged_into = $1, archived_at = COALESCE(archived_at, clock_timestamp()) WHERE id = $2`,
      [keepId, duplicateId],
    );
    await client.query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'customers_merged', $2::jsonb)`, [
      shopId,
      JSON.stringify({ kept: keepId, merged: duplicateId, orders_moved: moved.rowCount ?? 0 }),
    ]);
    await client.query("COMMIT");
    return { kept: keepId, merged: duplicateId, orders_moved: moved.rowCount ?? 0 };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* surface the original error */
    }
    throw err;
  } finally {
    client.release();
  }
}
