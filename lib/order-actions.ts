import type { PoolClient } from "pg";
import { paymentChoiceTtlMinutes } from "./config/thresholds";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import {
  canOwnerAct,
  holdsStock,
  ownerActionTarget,
  type OwnerOrderAction,
} from "./rules/order-lifecycle";
import { sqlShopToday } from "./shop-time";
import { sendWelcomeEmailIfDue } from "./welcome-email";
import { addCredit, recordOrderPayment, reverseOrderCredit } from "./udhaar";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MESSAGE_MAX = 500;

function assertUuid(value: string, label: string): void {
  if (!UUID_RE.test(value)) throw new HttpError(400, `${label} must be a uuid`);
}

type OrderRow = {
  id: string;
  shop_id: string;
  status: string;
  language: string | null;
  customer_id: string | null;
  chat_thread_id: string | null;
  total_paise: number;
};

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

async function lockOrder(client: PoolClient, orderId: string): Promise<OrderRow> {
  const found = await client.query(
    `SELECT id, shop_id, status, language, customer_id, chat_thread_id, total_paise FROM orders WHERE id = $1 FOR UPDATE`,
    [orderId],
  );
  if (found.rows.length === 0) throw new HttpError(404, "Order not found");
  return found.rows[0] as OrderRow;
}

async function postCustomerMessage(client: PoolClient, order: OrderRow, body: string, kind: string): Promise<boolean> {
  if (!order.customer_id || !order.chat_thread_id) return false;
  await client.query(
    `INSERT INTO messages (
       shop_id, order_id, direction, audience, language, body, blocked, payload, customer_id, chat_thread_id, created_at
     ) VALUES ($1, $2, 'out', 'customer', $3, $4, false, $5::jsonb, $6, $7, clock_timestamp())`,
    [order.shop_id, order.id, order.language, body, JSON.stringify({ kind }), order.customer_id, order.chat_thread_id],
  );
  return true;
}

async function logAction(client: PoolClient, shopId: string, action: string, detail: Record<string, unknown>, actor: "owner" | "agent") {
  await client.query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, $2, $3, $4::jsonb)`, [
    shopId,
    actor,
    action,
    JSON.stringify(detail),
  ]);
}

/** Return stock an order took at payment time. Writes the ledger row and product together. */
async function releaseStock(client: PoolClient, order: OrderRow): Promise<number> {
  const lines = await client.query(
    `SELECT product_id, sum(fulfilled_qty) AS qty
     FROM order_lines WHERE order_id = $1 AND product_id IS NOT NULL AND fulfilled_qty > 0
     GROUP BY product_id ORDER BY product_id`,
    [order.id],
  );
  for (const line of lines.rows) {
    const qty = Number(line.qty);
    await client.query(`SELECT id FROM products WHERE id = $1 FOR UPDATE`, [line.product_id]);
    await client.query(`UPDATE products SET on_hand = on_hand + $1::numeric WHERE id = $2`, [qty, line.product_id]);
    await client.query(
      `INSERT INTO stock_ledger (product_id, delta, reason, order_id) VALUES ($1, $2::numeric, 'order_cancel', $3)`,
      [line.product_id, qty, order.id],
    );
    await client.query(
      `UPDATE sales_daily SET qty = GREATEST(qty - $3::numeric, 0)
       WHERE shop_id = $1 AND product_id = $2 AND day = ${sqlShopToday()}`,
      [order.shop_id, line.product_id, qty],
    );
  }
  return lines.rows.length;
}

/** Take stock for an order that has not taken it yet (same writes as payment at the counter). */
async function takeStock(client: PoolClient, order: OrderRow): Promise<void> {
  const lines = await client.query(
    `SELECT product_id, sum(fulfilled_qty) AS qty
     FROM order_lines WHERE order_id = $1 AND product_id IS NOT NULL AND fulfilled_qty > 0
     GROUP BY product_id ORDER BY product_id`,
    [order.id],
  );
  for (const line of lines.rows) {
    const qty = Number(line.qty);
    await client.query(`SELECT id FROM products WHERE id = $1 FOR UPDATE`, [line.product_id]);
    const updated = await client.query(
      `UPDATE products SET on_hand = on_hand - $1::numeric WHERE id = $2 AND on_hand >= $1::numeric RETURNING id`,
      [qty, line.product_id],
    );
    if (updated.rows.length === 0) throw new HttpError(409, "Not enough stock to put this order on udhaar");
    await client.query(
      `INSERT INTO stock_ledger (product_id, delta, reason, order_id) VALUES ($1, $2::numeric, 'order_hold', $3)`,
      [line.product_id, -qty, order.id],
    );
    await client.query(
      `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
       VALUES ($1, $2, ${sqlShopToday()}, $3::numeric, true)
       ON CONFLICT (shop_id, product_id, day) DO UPDATE SET qty = sales_daily.qty + EXCLUDED.qty, is_observed = true`,
      [order.shop_id, line.product_id, qty],
    );
  }
}

async function cancelLocked(client: PoolClient, order: OrderRow, reason: string, actor: "owner" | "agent"): Promise<void> {
  const released = holdsStock(order.status) ? await releaseStock(client, order) : 0;
  if (order.status === "on_credit") await reverseOrderCredit(order.shop_id, order.id, { client, createdBy: actor });
  await client.query(
    // orders_upi_link_check allows upi_link only while status is upi_draft, so clear it on the way out.
    `UPDATE orders SET status = 'cancelled', upi_link = NULL, cancelled_at = clock_timestamp(), cancel_reason = $2 WHERE id = $1`,
    [order.id, reason],
  );
  await logAction(client, order.shop_id, "order_cancelled", { order_id: order.id, from: order.status, reason, released_lines: released }, actor);
}

/** Owner confirm, mark paid, or cancel. The status is re-read under a row lock. */
export async function applyOwnerOrderAction(
  orderId: string,
  action: OwnerOrderAction,
  options: { reason?: string; method?: "cash" | "upi" } = {},
): Promise<{ id: string; status: string; message_sent: boolean }> {
  assertUuid(orderId, "order id");
  const outcome = await inTransaction(async (client) => {
    const order = await lockOrder(client, orderId);
    if (!canOwnerAct(order.status, action)) {
      throw new HttpError(409, `Cannot ${action.replace("_", " ")} an order that is ${order.status.replaceAll("_", " ")}`);
    }
    let notice: string | null = null;
    if (action === "cancel") {
      const reason = (options.reason ?? "").trim().slice(0, 200) || "owner_cancelled";
      await cancelLocked(client, order, reason, "owner");
      notice = "Your order was cancelled by the shop. Send a new list any time.";
    } else if (action === "put_on_credit") {
      if (!order.customer_id) throw new HttpError(409, "Udhaar needs a customer on the order");
      const total = Number(order.total_paise);
      if (!(total > 0)) throw new HttpError(409, "This order has no amount to put on udhaar");
      if (order.status === "awaiting_payment_choice") await takeStock(client, order);
      // upi_link is only allowed on a UPI draft.
      await client.query(`UPDATE orders SET status = 'on_credit', upi_link = NULL WHERE id = $1`, [order.id]);
      await addCredit(order.shop_id, order.customer_id, total, {
        client,
        orderId: order.id,
        note: "Order on udhaar",
        createdBy: "owner",
      });
      await logAction(client, order.shop_id, "order_put_on_credit", { order_id: order.id, from: order.status, amount_paise: total }, "owner");
      notice = "Your order is on udhaar (credit). Please pay the shop when you can.";
    } else if (action === "mark_paid") {
      if (order.status === "on_credit") {
        // Capped at what the customer still owes, so earlier payments are not counted twice.
        await recordOrderPayment(order.shop_id, order.customer_id as string, Number(order.total_paise), options.method ?? "cash", {
          client,
          orderId: order.id,
          note: "Order paid",
          createdBy: "owner",
        });
      }
      await client.query(`UPDATE orders SET status = 'paid', upi_link = NULL, paid_at = clock_timestamp() WHERE id = $1`, [order.id]);
      await logAction(client, order.shop_id, "order_marked_paid", { order_id: order.id, from: order.status }, "owner");
      notice = "Payment received. Thank you!";
    } else {
      await client.query(`UPDATE orders SET status = 'confirmed', upi_link = NULL WHERE id = $1`, [order.id]);
      await logAction(client, order.shop_id, "order_confirmed", { order_id: order.id }, "owner");
      notice = "Your order is confirmed and being packed.";
    }
    const sent = notice ? await postCustomerMessage(client, order, notice, `order_${action}`) : false;
    return { id: order.id, status: ownerActionTarget(action), message_sent: sent };
  });
  // Mark paid is one of the moments the one-time welcome email can go (it never throws and sends once).
  if (action === "mark_paid") await sendWelcomeEmailIfDue(outcome.id);
  return outcome;
}

/** Owner free-text note into the customer's chat thread for this order. */
export async function messageCustomerAboutOrder(orderId: string, text: unknown): Promise<{ id: string; message_sent: true }> {
  assertUuid(orderId, "order id");
  const body = typeof text === "string" ? text.trim() : "";
  if (!body) throw new HttpError(400, "message is required");
  if (body.length > MESSAGE_MAX) throw new HttpError(400, `message must be at most ${MESSAGE_MAX} characters`);
  return inTransaction(async (client) => {
    const order = await lockOrder(client, orderId);
    const sent = await postCustomerMessage(client, order, body, "owner_note");
    if (!sent) throw new HttpError(409, "This order has no customer chat to message");
    await logAction(client, order.shop_id, "order_customer_messaged", { order_id: order.id }, "owner");
    return { id: order.id, message_sent: true as const };
  });
}

/**
 * Lazy job run when the owner order list loads. Orders sitting at "Choose payment" get one
 * reminder at half the TTL and are cancelled at the TTL. These orders have not taken stock yet
 * (stock moves at payment), so cancelling releases nothing, but the shared cancel path would.
 */
export async function expireStalePaymentChoices(
  shopId: string,
  ttlMinutes = paymentChoiceTtlMinutes(),
): Promise<{ reminded: number; cancelled: number }> {
  assertUuid(shopId, "shop_id");
  const pool = getPool();
  const stale = await pool.query(
    `SELECT id FROM orders
     WHERE shop_id = $1 AND status = 'awaiting_payment_choice'
       AND created_at <= clock_timestamp() - make_interval(mins => $2::int)
     ORDER BY created_at LIMIT 100`,
    [shopId, ttlMinutes],
  );
  let cancelled = 0;
  for (const row of stale.rows) {
    try {
      await inTransaction(async (client) => {
        const order = await lockOrder(client, String(row.id));
        if (order.status !== "awaiting_payment_choice") return;
        await cancelLocked(client, order, "payment_timeout", "agent");
        await postCustomerMessage(client, order, "This order was cancelled because payment was not chosen in time. Send your list again to restart.", "payment_timeout");
        cancelled += 1;
      });
    } catch (err) {
      console.error("expire stale order failed", err instanceof Error ? err.message : err);
    }
  }
  const due = await pool.query(
    `SELECT id FROM orders
     WHERE shop_id = $1 AND status = 'awaiting_payment_choice' AND payment_reminded_at IS NULL
       AND created_at <= clock_timestamp() - make_interval(secs => $2::int * 30)
     ORDER BY created_at LIMIT 100`,
    [shopId, ttlMinutes],
  );
  let reminded = 0;
  for (const row of due.rows) {
    try {
      await inTransaction(async (client) => {
        const order = await lockOrder(client, String(row.id));
        if (order.status !== "awaiting_payment_choice") return;
        await client.query(`UPDATE orders SET payment_reminded_at = clock_timestamp() WHERE id = $1`, [order.id]);
        if (await postCustomerMessage(client, order, "Reminder: choose how to pay (counter or UPI) to finish your order.", "payment_reminder")) {
          reminded += 1;
        }
      });
    } catch (err) {
      console.error("payment reminder failed", err instanceof Error ? err.message : err);
    }
  }
  return { reminded, cancelled };
}
