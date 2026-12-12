import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { hashPassword, normalizeEmail } from "./customer-auth";
import { isReachableEmail } from "./customer-contact";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { sqlShopToday } from "./shop-time";
import { addCredit, recordOrderPayment } from "./udhaar";
import { PHONE_KEY_SQL, maskPhone, phoneKey } from "./phone-key";
import { sendWelcomeEmailIfDue } from "./welcome-email";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const MAX_COUNTER_LINES = 50;
const MAX_QTY = 100000;
const MAX_PRICE_PAISE = 100_000_00;
const MAX_NAME = 80;

export type CounterPayment = "cash" | "upi" | "cod" | "udhaar";

export type CounterSaleInput = {
  customerName: string;
  phone: string;
  email: string | null;
  lines: Array<{ sku: string; qty: number; unitPricePaise: number | null }>;
  payment: CounterPayment;
  markPaid: boolean;
};

/** E.164 for a typed number. A bare 10-digit number (or one with a leading 0) is Indian (+91). Null when it cannot be a phone number. */
export function toE164(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!/^[+\d\s().-]+$/.test(raw) || raw.indexOf("+") > 0) return null;
  const digits = raw.replace(/\D+/g, "");
  let national = digits;
  if (raw.startsWith("+")) {
    if (digits.length < 8 || digits.length > 15) return null;
    return `+${digits}`;
  }
  if (national.startsWith("00")) {
    national = national.slice(2);
    return national.length >= 8 && national.length <= 15 ? `+${national}` : null;
  }
  if (national.length === 11 && national.startsWith("0")) national = national.slice(1);
  if (national.length === 10) return `+91${national}`;
  if (national.length === 12 && national.startsWith("91")) return `+${national}`;
  return null;
}

function fail(message: string): never {
  throw new HttpError(400, message);
}

/** Validate the request body. Throws HttpError(400) with a short message the owner can act on. */
export function parseCounterSaleBody(body: unknown): CounterSaleInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) fail("Send the sale details as JSON");
  const raw = body as Record<string, unknown>;
  const customerName = typeof raw.customer_name === "string" ? raw.customer_name.trim().replace(/\s+/g, " ") : "";
  if (!customerName) fail("Customer name is required");
  if (customerName.length > MAX_NAME) fail(`Customer name must be at most ${MAX_NAME} characters`);
  const phone = toE164(raw.phone);
  if (!phone) fail("Enter a valid phone number (10 digits, or with country code)");
  let email: string | null = null;
  if (typeof raw.email === "string" && raw.email.trim()) {
    email = normalizeEmail(raw.email);
    if (!email || !isReachableEmail(email)) fail("Enter a valid email address or leave it empty");
  } else if (raw.email != null && typeof raw.email !== "string") {
    fail("Enter a valid email address or leave it empty");
  }
  if (!Array.isArray(raw.lines) || raw.lines.length === 0) fail("Add at least one item");
  if (raw.lines.length > MAX_COUNTER_LINES) fail(`An order can have at most ${MAX_COUNTER_LINES} items`);
  const lines = raw.lines.map((item, index) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const label = `Item ${index + 1}`;
    const sku = typeof row.sku === "string" ? row.sku.trim() : "";
    if (!sku || sku.length > 80) fail(`${label}: pick an item from the catalogue`);
    const qty = Number(row.qty);
    if (!Number.isFinite(qty) || qty <= 0 || qty > MAX_QTY || Math.round(qty * 1000) / 1000 !== qty) {
      fail(`${label}: quantity must be above 0 (up to 3 decimals)`);
    }
    let unitPricePaise: number | null = null;
    if (row.unit_price_paise != null && row.unit_price_paise !== "") {
      const price = Number(row.unit_price_paise);
      if (!Number.isInteger(price) || price < 0 || price > MAX_PRICE_PAISE) fail(`${label}: price is not valid`);
      unitPricePaise = price;
    }
    return { sku, qty, unitPricePaise };
  });
  const payment = raw.payment;
  if (payment !== "cash" && payment !== "upi" && payment !== "cod" && payment !== "udhaar") {
    fail("Choose how the customer pays: cash, UPI, cash on delivery or udhaar");
  }
  if (raw.mark_paid != null && typeof raw.mark_paid !== "boolean") fail("mark_paid must be true or false");
  return { customerName, phone, email, lines, payment, markPaid: raw.mark_paid === true };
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

/** Existing customer for this phone (full number with country code) or email, else a new one. Returns whether it was created. */
async function findOrCreateCustomer(
  client: PoolClient,
  shopId: string,
  input: CounterSaleInput,
): Promise<{ id: string; created: boolean; emailIgnored: boolean }> {
  const key = phoneKey(input.phone);
  const byPhone = await client.query(
    `SELECT id, email FROM customers
     WHERE shop_id = $1 AND merged_into IS NULL AND phone IS NOT NULL AND ${PHONE_KEY_SQL} = $2
     ORDER BY archived_at IS NOT NULL, created_at, id LIMIT 1`,
    [shopId, key],
  );
  if (byPhone.rows[0]) {
    // An email typed for a customer who already exists is not saved, so tell the owner.
    const have = typeof byPhone.rows[0].email === "string" ? byPhone.rows[0].email.toLowerCase() : null;
    return { id: String(byPhone.rows[0].id), created: false, emailIgnored: !!input.email && have !== input.email };
  }
  if (input.email) {
    const byEmail = await client.query(
      `SELECT id FROM customers
       WHERE shop_id = $1 AND merged_into IS NULL AND lower(email) = $2
       ORDER BY archived_at IS NOT NULL, created_at, id LIMIT 1`,
      [shopId, input.email],
    );
    if (byEmail.rows[0]) return { id: String(byEmail.rows[0].id), created: false, emailIgnored: false };
  }
  // A customer with an email needs a password hash. This one is random and never revealed, so the
  // owner-created account cannot be logged into until the customer resets or sets a password.
  const passwordHash = input.email ? hashPassword(randomBytes(24).toString("hex")) : null;
  const inserted = await client.query(
    `INSERT INTO customers (shop_id, name, phone, language, email, password_hash)
     VALUES ($1, $2, $3, 'hinglish', $4, $5) RETURNING id`,
    [shopId, input.customerName, input.phone, input.email, passwordHash],
  );
  return { id: String(inserted.rows[0].id), created: true, emailIgnored: false };
}

export type CounterSaleResult = {
  id: string;
  status: string;
  total_paise: number;
  customer_id: string;
  customer_created: boolean;
  /** Masked number of the customer the order was filed under, so the owner can spot a typo. */
  customer_phone_masked: string;
  /** True when an email was typed for an existing customer and was not saved. */
  email_ignored: boolean;
  welcome_email: "sent" | "not_due" | "failed";
};

/**
 * Create an order the owner rang up at the counter. It takes stock and records today's sales exactly
 * like a normal order does at payment (stock_ledger 'order_hold', sales_daily), and writes an
 * action_log entry. Everything runs in one transaction, so a short-stock line leaves nothing behind.
 */
export async function createOwnerCounterSale(shopId: string, input: CounterSaleInput): Promise<CounterSaleResult> {
  if (!UUID_RE.test(shopId)) throw new HttpError(400, "shop_id must be a uuid");
  const created = await inTransaction(async (client) => {
    const shop = await client.query(`SELECT id FROM shops WHERE id = $1`, [shopId]);
    if (shop.rows.length === 0) throw new HttpError(404, "Shop not found");

    // Merge repeated SKUs so each product is locked and decremented once.
    const wanted = new Map<string, { qty: number; unitPricePaise: number | null }>();
    for (const line of input.lines) {
      const prior = wanted.get(line.sku);
      if (prior && prior.unitPricePaise !== line.unitPricePaise) {
        throw new HttpError(400, `${line.sku} appears twice with different prices. Combine the lines.`);
      }
      wanted.set(line.sku, { qty: Math.round(((prior?.qty ?? 0) + line.qty) * 1000) / 1000, unitPricePaise: line.unitPricePaise });
    }
    const skus = [...wanted.keys()].sort();
    const products = await client.query(
      `SELECT id, sku, name, price_paise FROM products WHERE shop_id = $1 AND active = true AND sku = ANY($2::text[]) ORDER BY id FOR UPDATE`,
      [shopId, skus],
    );
    const bySku = new Map(products.rows.map((row) => [String(row.sku), row]));
    const priced = skus.map((sku) => {
      const product = bySku.get(sku);
      if (!product) throw new HttpError(400, `${sku} is not in the catalogue`);
      const want = wanted.get(sku)!;
      const unit = want.unitPricePaise ?? Math.round(Number(product.price_paise));
      return {
        productId: String(product.id),
        name: String(product.name),
        qty: want.qty,
        unit,
        lineTotal: Math.round(want.qty * unit),
      };
    });
    const total = priced.reduce((sum, line) => sum + line.lineTotal, 0);
    if (total > 2_000_000_000) throw new HttpError(400, "This order total is too large");

    const customer = await findOrCreateCustomer(client, shopId, input);
    const thread = await client.query(
      `SELECT id FROM chat_threads WHERE customer_id = $1 AND shop_id = $2 ORDER BY updated_at DESC, id LIMIT 1`,
      [customer.id, shopId],
    );
    let threadId = thread.rows[0] ? String(thread.rows[0].id) : "";
    if (!threadId) {
      const inserted = await client.query(
        `INSERT INTO chat_threads (shop_id, customer_id, title) VALUES ($1, $2, 'Chat 1') RETURNING id`,
        [shopId, customer.id],
      );
      threadId = String(inserted.rows[0].id);
    }

    const paidNow = input.payment === "cash" || input.payment === "upi" || input.markPaid;
    const status = paidNow ? "paid" : input.payment === "udhaar" ? "on_credit" : "held_for_counter";
    const payMethod = input.payment === "upi" ? "upi" : "counter";
    const rawText = `Counter sale: ${priced.map((line) => `${line.qty} x ${line.name}`).join(", ")}`.slice(0, 1000);
    const order = await client.query(
      `INSERT INTO orders (shop_id, customer_id, chat_thread_id, status, pay_method, subtotal_paise, total_paise, input_format, language, raw_text, source, paid_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6, 'text', 'hinglish', $7, 'owner', ${paidNow ? "clock_timestamp()" : "NULL"}) RETURNING id`,
      [shopId, customer.id, threadId, status, payMethod, total, rawText],
    );
    const orderId = String(order.rows[0].id);

    for (const line of priced) {
      await client.query(
        `INSERT INTO order_lines (order_id, product_id, raw_phrase, qty, fulfilled_qty, price_paise, line_total_paise, match_confidence, match_reason, decision)
         VALUES ($1, $2, $3, $4::numeric, $4::numeric, $5, $6, 1, 'owner_counter_sale', 'accept')`,
        [orderId, line.productId, line.name, line.qty, line.unit, line.lineTotal],
      );
      const updated = await client.query(
        `UPDATE products SET on_hand = on_hand - $1::numeric WHERE id = $2 AND on_hand >= $1::numeric RETURNING id`,
        [line.qty, line.productId],
      );
      if (updated.rows.length === 0) throw new HttpError(409, `Not enough stock for ${line.name}. Nothing was saved.`);
      await client.query(
        `INSERT INTO stock_ledger (product_id, delta, reason, order_id) VALUES ($1, $2::numeric, 'order_hold', $3)`,
        [line.productId, -line.qty, orderId],
      );
      await client.query(
        `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
         VALUES ($1, $2, ${sqlShopToday()}, $3::numeric, true)
         ON CONFLICT (shop_id, product_id, day) DO UPDATE SET qty = sales_daily.qty + EXCLUDED.qty, is_observed = true`,
        [shopId, line.productId, line.qty],
      );
    }

    if (input.payment === "udhaar") {
      if (!(total > 0)) throw new HttpError(409, "An order with no amount cannot go on udhaar");
      await addCredit(shopId, customer.id, total, { client, orderId, note: "Counter sale on udhaar", createdBy: "owner" });
      if (paidNow) {
        // Save & mark paid on udhaar: the credit is settled in the same step.
        await recordOrderPayment(shopId, customer.id, total, "cash", { client, orderId, note: "Order paid", createdBy: "owner" });
      }
    }

    await client.query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'owner_counter_sale', $2::jsonb)`, [
      shopId,
      JSON.stringify({
        order_id: orderId,
        customer_id: customer.id,
        customer_created: customer.created,
        status,
        payment: input.payment,
        total_paise: total,
        lines: priced.length,
      }),
    ]);
    return { id: orderId, status, total_paise: total, customer_id: customer.id, customer_created: customer.created, customer_phone_masked: maskPhone(input.phone), email_ignored: customer.emailIgnored };
  });
  const welcome = await sendWelcomeEmailIfDue(created.id);
  return { ...created, welcome_email: welcome };
}
