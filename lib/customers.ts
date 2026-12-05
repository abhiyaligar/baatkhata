import {
  parseChatLanguagePreference,
  type ChatLanguagePreference,
} from "./chat-language-preference";
import { getPool } from "./db";
import { HttpError } from "./http-error";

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

export async function listCustomers(shopId: string): Promise<OwnerCustomerRow[]> {
  assertUuid(shopId, "shop_id");
  const result = await getPool().query(
    `SELECT id, name, phone, email, created_at
     FROM customers
     WHERE shop_id = $1
     ORDER BY lower(name) ASC, created_at DESC`,
    [shopId],
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    name: String(row.name ?? ""),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ""),
  }));
}
