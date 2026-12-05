import { getPool } from "./db";
import { HttpError } from "./http-error";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;

function assertUuid(value: string, label: string): void {
  if (!UUID_RE.test(value)) throw new HttpError(400, `${label} must be a uuid`);
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export type ChatThread = {
  id: string;
  shop_id: string;
  customer_id: string;
  title: string;
  created_at: string;
  updated_at: string;
};

function mapThread(row: Row): ChatThread {
  return {
    id: String(row.id),
    shop_id: String(row.shop_id),
    customer_id: String(row.customer_id),
    title: String(row.title),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  };
}

export async function listChatThreads(customerId: string, shopId: string): Promise<ChatThread[]> {
  assertUuid(customerId, "customer_id");
  assertUuid(shopId, "shop_id");
  const result = await getPool().query(
    `SELECT id, shop_id, customer_id, title, created_at, updated_at
     FROM chat_threads
     WHERE customer_id = $1 AND shop_id = $2
     ORDER BY updated_at DESC, created_at DESC, id DESC`,
    [customerId, shopId],
  );
  return result.rows.map(mapThread);
}

export async function createChatThread(
  customerId: string,
  shopId: string,
  title = "New chat",
): Promise<ChatThread> {
  assertUuid(customerId, "customer_id");
  assertUuid(shopId, "shop_id");
  const trimmed = title.trim() || "New chat";
  const result = await getPool().query(
    `INSERT INTO chat_threads (shop_id, customer_id, title)
     VALUES ($1, $2, $3)
     RETURNING id, shop_id, customer_id, title, created_at, updated_at`,
    [shopId, customerId, trimmed.slice(0, 80)],
  );
  return mapThread(result.rows[0]);
}

export async function getChatThreadForCustomer(
  threadId: string,
  customerId: string,
  shopId: string,
): Promise<ChatThread | null> {
  assertUuid(threadId, "chat_id");
  assertUuid(customerId, "customer_id");
  assertUuid(shopId, "shop_id");
  const result = await getPool().query(
    `SELECT id, shop_id, customer_id, title, created_at, updated_at
     FROM chat_threads
     WHERE id = $1 AND customer_id = $2 AND shop_id = $3`,
    [threadId, customerId, shopId],
  );
  if (result.rows.length === 0) return null;
  return mapThread(result.rows[0]);
}

export async function touchChatThread(threadId: string): Promise<void> {
  assertUuid(threadId, "chat_id");
  await getPool().query(`UPDATE chat_threads SET updated_at = now() WHERE id = $1`, [threadId]);
}

/**
 * Delete a customer's chat thread. Messages for the thread are removed;
 * orders keep their history with chat_thread_id cleared. Always leaves at
 * least one remaining thread (creates "Chat 1" if the list would be empty).
 */
export async function deleteChatThread(
  threadId: string,
  customerId: string,
  shopId: string,
): Promise<{ deleted_id: string; chats: ChatThread[] }> {
  assertUuid(threadId, "chat_id");
  assertUuid(customerId, "customer_id");
  assertUuid(shopId, "shop_id");

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const owned = await client.query(
      `SELECT id FROM chat_threads
       WHERE id = $1 AND customer_id = $2 AND shop_id = $3
       FOR UPDATE`,
      [threadId, customerId, shopId],
    );
    if (owned.rows.length === 0) {
      throw new HttpError(404, "Chat not found");
    }

    await client.query(
      `DELETE FROM messages
       WHERE chat_thread_id = $1 AND customer_id = $2 AND shop_id = $3`,
      [threadId, customerId, shopId],
    );
    await client.query(
      `UPDATE orders SET chat_thread_id = NULL
       WHERE chat_thread_id = $1 AND shop_id = $2`,
      [threadId, shopId],
    );
    await client.query(
      `DELETE FROM chat_threads
       WHERE id = $1 AND customer_id = $2 AND shop_id = $3`,
      [threadId, customerId, shopId],
    );

    const remaining = await client.query(
      `SELECT id, shop_id, customer_id, title, created_at, updated_at
       FROM chat_threads
       WHERE customer_id = $1 AND shop_id = $2
       ORDER BY updated_at DESC, created_at DESC, id DESC`,
      [customerId, shopId],
    );

    let chats = remaining.rows.map(mapThread);
    if (chats.length === 0) {
      const inserted = await client.query(
        `INSERT INTO chat_threads (shop_id, customer_id, title)
         VALUES ($1, $2, $3)
         RETURNING id, shop_id, customer_id, title, created_at, updated_at`,
        [shopId, customerId, "Chat 1"],
      );
      chats = [mapThread(inserted.rows[0])];
    }

    await client.query("COMMIT");
    return { deleted_id: threadId, chats };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function ensureDefaultChat(customerId: string, shopId: string): Promise<ChatThread> {
  const existing = await listChatThreads(customerId, shopId);
  if (existing[0]) return existing[0];
  return createChatThread(customerId, shopId, "Chat 1");
}

/** Resolve or create a customer + thread for a Telegram/WhatsApp peer. */
export async function resolveBotPeer(input: {
  shopId: string;
  channel: "telegram" | "whatsapp";
  remoteId: string;
}): Promise<{ customerId: string; chatThreadId: string }> {
  assertUuid(input.shopId, "shop_id");
  const remoteId = input.remoteId.trim();
  if (!remoteId) throw new HttpError(400, "remote_id is required");

  const column = input.channel === "telegram" ? "telegram_chat_id" : "whatsapp_remote_id";
  const existing = await getPool().query(
    `SELECT id FROM customers WHERE shop_id = $1 AND ${column} = $2 LIMIT 1`,
    [input.shopId, remoteId],
  );

  let customerId: string;
  if (existing.rows.length > 0) {
    customerId = String(existing.rows[0].id);
  } else {
    const label = input.channel === "telegram" ? "Telegram" : "WhatsApp";
    const inserted = await getPool().query(
      `INSERT INTO customers (shop_id, name, language, ${column})
       VALUES ($1, $2, 'hinglish', $3)
       RETURNING id`,
      [input.shopId, `${label} customer`, remoteId],
    );
    customerId = String(inserted.rows[0].id);
  }

  const threads = await listChatThreads(customerId, input.shopId);
  if (threads[0]) return { customerId, chatThreadId: threads[0].id };

  const title = input.channel === "telegram" ? "Telegram" : "WhatsApp";
  const thread = await createChatThread(customerId, input.shopId, title);
  return { customerId, chatThreadId: thread.id };
}
