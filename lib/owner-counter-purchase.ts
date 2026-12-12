/**
 * Counter purchases: stock the owner buys at the counter. One transaction does all of it, so a failure leaves nothing behind:
 *   - on_hand goes up through stock_ledger (reason 'counter_purchase'),
 *   - COST RULE: the latest unit cost replaces products.cost_paise (and clears the placeholder flag). It is not averaged across purchases,
 *     but a SKU repeated inside one purchase uses total / qty. A zero cost is refused,
 *     so Counter profit on later sales uses what the owner paid most recently,
 *   - the vendor: an existing one, or a typed name that is added to the vendor list only when addToVendorList is true
 *     (otherwise the name stays on the purchase only, with no vendor_id),
 *   - payables (vendor_ledger, append-only, see lib/vendor-payables.ts): On credit writes one 'bill', so the vendor's
 *     dues go up by the total. Paid now (cash or upi) writes a 'bill' and a 'payment' for the same amount, so the dues
 *     stay as they were and the history shows both.
 *   - one action_log entry.
 * A vendor_ledger bill needs a vendor, so On credit with a name that is not on the vendor list is refused.
 */
import type { PoolClient } from "pg";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { MAX_ENTRY_PAISE } from "./udhaar";
import { addBill, recordPayment } from "./vendor-payables";

export const PURCHASE_PAYMENTS = ["cash", "upi", "credit"] as const;
export type PurchasePayment = (typeof PURCHASE_PAYMENTS)[number];
export const PURCHASE_SOURCES = ["web", "telegram", "ai"] as const;
export type PurchaseSource = (typeof PURCHASE_SOURCES)[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PURCHASE_LINES = 50;
const MAX_QTY = 100000;
const MAX_UNIT_COST_PAISE = 10_000_000;
const MAX_NAME = 80;
/** Lead time given to a vendor created from a purchase. The owner can change it on the Vendors tab. */
const NEW_VENDOR_LEAD_DAYS = 3;

export type PurchaseLineInput = {
  sku: string;
  qty: number;
  unitCostPaise: number;
  /** Exact line total when the owner gave a total and the unit cost is rounded. Defaults to qty x unit cost. */
  lineTotalPaise?: number | null;
};

export type CounterPurchaseInput = {
  vendorId: string | null;
  supplierName: string;
  addToVendorList: boolean;
  payment: PurchasePayment;
  lines: PurchaseLineInput[];
  createdBy?: PurchaseSource;
};

export type CounterPurchaseResult = {
  id: string;
  vendor_id: string | null;
  vendor_created: boolean;
  supplier_name: string;
  payment: PurchasePayment;
  total_paise: number;
  vendor_ledger_ids: string[];
  /** The vendor's dues after this purchase. Null when there is no vendor. */
  vendor_balance_paise: number | null;
  lines: Array<{ sku: string; name: string; qty: number; unit_cost_paise: number; line_total_paise: number; on_hand: number }>;
};

function fail(message: string): never {
  throw new HttpError(400, message);
}

export function cleanSupplierName(value: unknown): string {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (name.length > MAX_NAME) fail(`Supplier name must be at most ${MAX_NAME} characters`);
  return name;
}

/** Quantity with up to 3 decimals, above zero. Null when it is not one. */
export function parseQty(value: unknown): number | null {
  const qty = typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0 || qty > MAX_QTY) return null;
  return Math.round(qty * 1000) / 1000 === qty ? qty : null;
}

/** Validate the POST body of /api/owner/counter-purchase. Throws HttpError(400) with a message the owner can act on. */
export function parseCounterPurchaseBody(body: unknown, createdBy: PurchaseSource = "web"): CounterPurchaseInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) fail("Send the purchase details as JSON");
  const raw = body as Record<string, unknown>;
  let vendorId: string | null = null;
  if (raw.vendor_id != null && raw.vendor_id !== "") {
    if (typeof raw.vendor_id !== "string" || !UUID_RE.test(raw.vendor_id)) fail("Pick the supplier from the list");
    vendorId = raw.vendor_id;
  }
  const supplierName = cleanSupplierName(raw.supplier_name);
  if (!vendorId && !supplierName) fail("Supplier name is required");
  if (raw.add_to_vendor_list != null && typeof raw.add_to_vendor_list !== "boolean") fail("add_to_vendor_list must be true or false");
  const payment = raw.payment;
  if (payment !== "cash" && payment !== "upi" && payment !== "credit") fail("Choose how you paid: cash, UPI or on credit");
  if (!Array.isArray(raw.lines) || raw.lines.length === 0) fail("Add at least one item");
  if (raw.lines.length > MAX_PURCHASE_LINES) fail(`A purchase can have at most ${MAX_PURCHASE_LINES} items`);
  const lines = raw.lines.map((item, index) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const label = `Item ${index + 1}`;
    const sku = typeof row.sku === "string" ? row.sku.trim() : "";
    if (!sku || sku.length > 80) fail(`${label}: pick an item from the catalogue`);
    const qty = parseQty(row.qty);
    if (qty == null) fail(`${label}: quantity must be above 0 (up to 3 decimals)`);
    const cost = Number(row.unit_cost_paise);
    if (row.unit_cost_paise == null || row.unit_cost_paise === "" || !Number.isInteger(cost) || cost < 0 || cost > MAX_UNIT_COST_PAISE) {
      fail(`${label}: unit cost is not valid`);
    }
    let lineTotalPaise: number | null = null;
    if (row.line_total_paise != null && row.line_total_paise !== "") {
      const total = Number(row.line_total_paise);
      if (!Number.isInteger(total) || total < 0 || total > MAX_ENTRY_PAISE) fail(`${label}: line total is not valid`);
      lineTotalPaise = total;
    }
    return { sku, qty, unitCostPaise: cost, lineTotalPaise };
  });
  return {
    vendorId,
    supplierName,
    addToVendorList: raw.add_to_vendor_list !== false,
    payment,
    lines,
    createdBy,
  };
}

async function inTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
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

type Resolved = { id: string | null; name: string; created: boolean };

async function resolveVendor(client: PoolClient, shopId: string, input: CounterPurchaseInput): Promise<Resolved> {
  if (input.vendorId) {
    const found = await client.query(`SELECT id, name FROM suppliers WHERE id = $1 AND shop_id = $2`, [input.vendorId, shopId]);
    if (found.rows.length === 0) throw new HttpError(404, "Vendor not found");
    return { id: String(found.rows[0]!.id), name: String(found.rows[0]!.name), created: false };
  }
  // Serialise purchases that name the same new supplier (suppliers has no unique name index), so only one inserts it.
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`supplier:${shopId}:${input.supplierName.toLowerCase()}`]);
  const same = await client.query(`SELECT id, name FROM suppliers WHERE shop_id = $1 AND lower(name) = lower($2) ORDER BY active DESC, id LIMIT 1`, [shopId, input.supplierName]);
  if (same.rows[0]) return { id: String(same.rows[0].id), name: String(same.rows[0].name), created: false };
  if (!input.addToVendorList) {
    if (input.payment === "credit") fail("On credit needs a supplier from your vendor list. Add this supplier to the list, or choose cash or UPI.");
    return { id: null, name: input.supplierName, created: false };
  }
  const inserted = await client.query(
    `INSERT INTO suppliers (shop_id, name, lead_time_days, active, preferred_channel) VALUES ($1, $2, $3, true, 'none') RETURNING id`,
    [shopId, input.supplierName, NEW_VENDOR_LEAD_DAYS],
  );
  return { id: String(inserted.rows[0]!.id), name: input.supplierName, created: true };
}

/**
 * Save a counter purchase. Throws HttpError (400 bad input, 404 unknown vendor or SKU, 409 conflict) and writes nothing then.
 * `client` lets a caller that already holds a transaction include this in it.
 */
export async function createCounterPurchase(shopId: string, input: CounterPurchaseInput, client?: PoolClient): Promise<CounterPurchaseResult> {
  if (!UUID_RE.test(shopId)) throw new HttpError(400, "shop_id must be a uuid");
  const createdBy = input.createdBy ?? "web";
  if (!(PURCHASE_SOURCES as readonly string[]).includes(createdBy)) fail("created_by must be web, telegram or ai");
  if (!(PURCHASE_PAYMENTS as readonly string[]).includes(input.payment)) fail("Choose how you paid: cash, UPI or on credit");
  if (input.lines.length === 0) fail("Add at least one item");
  if (input.lines.length > MAX_PURCHASE_LINES) fail(`A purchase can have at most ${MAX_PURCHASE_LINES} items`);
  const supplierName = cleanSupplierName(input.supplierName);
  if (!input.vendorId && !supplierName) fail("Supplier name is required");

  const run = async (db: PoolClient): Promise<CounterPurchaseResult> => {
    const shop = await db.query(`SELECT id FROM shops WHERE id = $1`, [shopId]);
    if (shop.rows.length === 0) throw new HttpError(404, "Shop not found");

    // One line per product: quantities and totals add up, and the unit cost is total / qty (the weighted cost of this purchase).
    const merged = new Map<string, { qty: number; total: number }>();
    for (const line of input.lines) {
      const qty = parseQty(line.qty);
      if (qty == null) fail(`${line.sku}: quantity must be above 0 (up to 3 decimals)`);
      if (!Number.isInteger(line.unitCostPaise) || line.unitCostPaise < 0 || line.unitCostPaise > MAX_UNIT_COST_PAISE) fail(`${line.sku}: unit cost is not valid`);
      const total = line.lineTotalPaise ?? Math.round(qty * line.unitCostPaise);
      if (!Number.isInteger(total) || total < 0 || total > MAX_ENTRY_PAISE) fail(`${line.sku}: line total is not valid`);
      const key = line.sku.trim().toUpperCase();
      const prior = merged.get(key);
      merged.set(key, { qty: Math.round(((prior?.qty ?? 0) + qty) * 1000) / 1000, total: (prior?.total ?? 0) + total });
    }
    const skus = [...merged.keys()].sort();
    const products = await db.query(
      `SELECT id, sku, name FROM products WHERE shop_id = $1 AND active = true AND upper(sku) = ANY($2::text[]) ORDER BY id FOR UPDATE`,
      [shopId, skus],
    );
    const bySku = new Map(products.rows.map((row) => [String(row.sku).toUpperCase(), row]));
    const priced = skus.map((key) => {
      const product = bySku.get(key);
      if (!product) throw new HttpError(404, `${key} is not in the catalogue`);
      const want = merged.get(key)!;
      const unit = Math.round(want.total / want.qty);
      // A zero cost would overwrite products.cost_paise with 0 and make Counter profit equal revenue.
      if (unit <= 0) fail(`${String(product.sku)}: the cost must be above 0`);
      return { productId: String(product.id), sku: String(product.sku), name: String(product.name), qty: want.qty, unit, total: want.total };
    });
    const total = priced.reduce((sum, line) => sum + line.total, 0);
    if (total <= 0) fail("The purchase total must be above zero");
    if (total > MAX_ENTRY_PAISE) fail("This purchase total is too large");

    const vendor = await resolveVendor(db, shopId, { ...input, supplierName });
    const purchase = await db.query(
      `INSERT INTO counter_purchases (shop_id, vendor_id, supplier_name, payment, total_paise, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [shopId, vendor.id, vendor.name, input.payment, total, createdBy],
    );
    const purchaseId = String(purchase.rows[0]!.id);

    const lines: CounterPurchaseResult["lines"] = [];
    for (const line of priced) {
      const updated = await db.query(
        `UPDATE products SET on_hand = on_hand + $1::numeric, cost_paise = $2, cost_is_placeholder = false WHERE id = $3 RETURNING on_hand`,
        [line.qty, line.unit, line.productId],
      );
      await db.query(`INSERT INTO stock_ledger (product_id, delta, reason) VALUES ($1, $2::numeric, 'counter_purchase')`, [line.productId, line.qty]);
      await db.query(
        `INSERT INTO counter_purchase_items (purchase_id, product_id, sku, name, qty, unit_cost_paise, line_total_paise)
         VALUES ($1, $2, $3, $4, $5::numeric, $6, $7)`,
        [purchaseId, line.productId, line.sku, line.name, line.qty, line.unit, line.total],
      );
      lines.push({ sku: line.sku, name: line.name, qty: line.qty, unit_cost_paise: line.unit, line_total_paise: line.total, on_hand: Number(updated.rows[0]!.on_hand) });
    }

    const ledgerIds: string[] = [];
    let balance: number | null = null;
    if (vendor.id) {
      const note = `Counter purchase ${purchaseId}`;
      const bill = await addBill(shopId, vendor.id, total, { client: db, note, createdBy: "owner" });
      ledgerIds.push(bill.id);
      balance = bill.balance_paise;
      if (input.payment !== "credit") {
        // Paid now: the payment cancels the bill. advance is set so a vendor the shop had paid ahead still takes it.
        const paid = await recordPayment(shopId, vendor.id, total, input.payment, { client: db, note, createdBy: "owner", advance: true });
        ledgerIds.push(paid.id);
        balance = paid.balance_paise;
      }
      await db.query(`UPDATE counter_purchases SET vendor_ledger_ids = $1::uuid[] WHERE id = $2`, [ledgerIds, purchaseId]);
    }

    await db.query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'owner_counter_purchase', $2::jsonb)`, [
      shopId,
      JSON.stringify({
        purchase_id: purchaseId,
        vendor_id: vendor.id,
        vendor_created: vendor.created,
        supplier_name: vendor.name,
        payment: input.payment,
        total_paise: total,
        lines: priced.length,
        created_by: createdBy,
        vendor_ledger_ids: ledgerIds,
      }),
    ]);
    return {
      id: purchaseId,
      vendor_id: vendor.id,
      vendor_created: vendor.created,
      supplier_name: vendor.name,
      payment: input.payment,
      total_paise: total,
      vendor_ledger_ids: ledgerIds,
      vendor_balance_paise: balance,
      lines,
    };
  };
  return client ? run(client) : inTransaction(run);
}
