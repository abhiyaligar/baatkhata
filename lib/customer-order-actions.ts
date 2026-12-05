import { getPool } from "./db";
import {
  buildReorderText,
  fulfillmentEditable,
  parseDeliveryNote,
  parseFulfillment,
  type Fulfillment,
} from "./customer-orders";
import { HttpError } from "./http-error";
import { isLanguageId } from "./languages";
import { templatesFor } from "./reply-templates";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Orders worth repeating: the customer went through payment choice. */
const REORDERABLE_STATUSES = ["held_for_counter", "upi_draft", "confirmed", "paid"];

export type LastOrder = {
  orderId: string;
  text: string;
  lines: Array<{ name: string; qty: number }>;
};

/** The customer's most recent placed order, as text for the normal order parser. Null when none. */
export async function lastOrderForCustomer(shopId: string, customerId: string): Promise<LastOrder | null> {
  const orders = await getPool().query(
    `SELECT id FROM orders
     WHERE shop_id = $1 AND customer_id = $2 AND status = ANY($3::text[])
     ORDER BY created_at DESC LIMIT 1`,
    [shopId, customerId, REORDERABLE_STATUSES],
  );
  if (orders.rows.length === 0) return null;
  const orderId = String(orders.rows[0].id);
  const lines = await getPool().query(
    `SELECT p.name, l.qty
     FROM order_lines l JOIN products p ON p.id = l.product_id
     WHERE l.order_id = $1 AND l.decision IN ('accept', 'part_fill', 'hold') AND p.active = true
     ORDER BY l.id`,
    [orderId],
  );
  const parsed = lines.rows.map((row) => ({ name: String(row.name), qty: Number(row.qty) }));
  const text = buildReorderText(parsed);
  if (!text) return null;
  return { orderId, text, lines: parsed };
}

/** Set pickup or delivery on the customer's own order while it can still change. */
export async function setOrderFulfillment(input: {
  orderId: string;
  shopId: string;
  customerId: string;
  fulfillment: unknown;
  deliveryNote: unknown;
}): Promise<{ fulfillment: Fulfillment; delivery_note: string | null }> {
  if (!UUID_RE.test(input.orderId)) throw new HttpError(400, "order id must be a uuid");
  const fulfillment = parseFulfillment(input.fulfillment);
  const note = parseDeliveryNote(fulfillment, input.deliveryNote);
  const rows = await getPool().query(
    `SELECT status, language, chat_thread_id FROM orders WHERE id = $1 AND shop_id = $2 AND customer_id = $3`,
    [input.orderId, input.shopId, input.customerId],
  );
  if (rows.rows.length === 0) throw new HttpError(404, "Order not found");
  if (!fulfillmentEditable(String(rows.rows[0].status))) {
    throw new HttpError(409, "This order can no longer change between pickup and delivery");
  }
  await getPool().query(`UPDATE orders SET fulfillment = $2, delivery_note = $3 WHERE id = $1`, [
    input.orderId,
    fulfillment,
    note,
  ]);
  // The customer sees the choice in the chat, in their own language.
  const threadId = rows.rows[0].chat_thread_id;
  if (threadId) {
    const language = isLanguageId(String(rows.rows[0].language)) ? String(rows.rows[0].language) : "hinglish";
    const templates = templatesFor(language as Parameters<typeof templatesFor>[0]);
    const body = fulfillment === "delivery" ? templates.fulfilDelivery(note ?? "") : templates.fulfilPickup;
    await getPool().query(
      `INSERT INTO messages (
         shop_id, order_id, direction, audience, language, body, blocked, payload, customer_id, chat_thread_id, created_at
       ) VALUES ($1, $2, 'out', 'customer', $3, $4, false, $5::jsonb, $6, $7, clock_timestamp())`,
      [input.shopId, input.orderId, language, body, JSON.stringify({ kind: "fulfillment_saved", fulfillment }), input.customerId, threadId],
    );
  }
  return { fulfillment, delivery_note: note };
}
