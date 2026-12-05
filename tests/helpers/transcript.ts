/**
 * Transcript harness: drives lib/orders.ts handleInbound turn by turn against an in-memory
 * Postgres (PGlite, real migrations + db/seed.sql) with the SIE (chat, embeddings, rerank) mocked.
 *
 * Test files wire it up with:
 *   vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
 *   vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));
 *
 * Extraction: the chat model is unreachable by default (HTTP 503), so extractOrder uses its rule
 * parser, like the live path when rules are confident. `scriptExtraction(text, lines)` stands in
 * for a model answer for text the rules cannot read.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

export const SHOP_ID = "11111111-1111-4111-8111-111111111111";
const ROOT = path.join(__dirname, "..", "..");
const ZERO_VECTOR = `[${new Array(1024).fill(0).map((_, i) => (i === 0 ? 1 : 0)).join(",")}]`;

type Scripted = Array<{ phrase: string; qty: number | null; gloss?: string; normalized?: string }>;
const scripts = new Map<string, Scripted>();

export function scriptExtraction(text: string, lines: Scripted): void {
  scripts.set(text.trim(), lines);
}

type QuestionScript = () => { intent: string; product_phrase: string | null };
let questionScript: QuestionScript | null = null;
const questionCalls = { count: 0 };

/** Script the counter-question classifier call (json_schema name counter_question). Pass null to make it unreachable (503). */
export function scriptChat(fn: QuestionScript | null): { count: number } {
  questionScript = fn;
  questionCalls.count = 0;
  return questionCalls;
}

let dbPromise: Promise<PGlite> | null = null;
let stock = new Map<string, number>();

async function freshDb(): Promise<PGlite> {
  const db = new PGlite({ extensions: { vector, pgcrypto } });
  await db.waitReady;
  const dir = path.join(ROOT, "db", "migrations");
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(path.join(dir, file), "utf8"));
  }
  await db.exec(readFileSync(path.join(ROOT, "db", "seed.sql"), "utf8"));
  // Migrations run before the seed here, so the shop does not exist yet and the catalogue migrations insert
  // nothing. Production applies them to a seeded shop. Re-apply the expansion (idempotent) to match production.
  await db.exec(readFileSync(path.join(dir, "022_catalogue_expansion_150.sql"), "utf8"));
  await db.exec(readFileSync(path.join(dir, "023_rebase_catalogue_sales_history.sql"), "utf8"));
  // Same for the udhaar demo balances (they join the demo customers from 022).
  await db.exec(readFileSync(path.join(dir, "024_customer_udhaar.sql"), "utf8"));
  // And the vendor payables demo bills (they join the demo vendors from 022).
  await db.exec(readFileSync(path.join(dir, "025_vendor_payables.sql"), "utf8"));
  // Placeholder costs (85% of price) for SKUs without a cost, same as production after the seed.
  await db.exec(readFileSync(path.join(dir, "027_placeholder_costs.sql"), "utf8"));
  await db.query(`UPDATE products SET embedding = $1::vector`, [ZERO_VECTOR]);
  // The ledger is append-only and checked against on_hand at commit. Tests reset and set stock directly.
  await db.exec(`ALTER TABLE stock_ledger DISABLE TRIGGER ALL`);
  await db.exec(`ALTER TABLE products DISABLE TRIGGER products_on_hand_matches_ledger`);
  stock = new Map(
    ((await db.query(`SELECT sku, on_hand FROM products`)).rows as Array<{ sku: string; on_hand: string }>).map((row) => [row.sku, Number(row.on_hand)]),
  );
  return db;
}

export function database(): Promise<PGlite> {
  dbPromise ??= freshDb();
  return dbPromise;
}

/** Drop in-memory state between tests: orders, messages, customers and threads. */
export async function resetOrders(): Promise<void> {
  const db = await database();
  await db.exec(`
    DELETE FROM stock_ledger WHERE reason <> 'seed';
    DELETE FROM messages;
    ALTER TABLE customer_ledger DISABLE TRIGGER customer_ledger_append_only;
    DELETE FROM customer_ledger;
    ALTER TABLE customer_ledger ENABLE TRIGGER customer_ledger_append_only;
    DELETE FROM order_lines;
    DELETE FROM orders;
    DELETE FROM chat_threads;
    DELETE FROM customers;
  `);
  await db.exec(`UPDATE products SET active = true`);
  for (const [sku, onHand] of stock) await db.query(`UPDATE products SET on_hand = $2 WHERE sku = $1`, [sku, onHand]);
}

/** Set on-hand stock for one SKU (for example 0 to make it out of stock). */
export async function setStock(sku: string, onHand: number): Promise<void> {
  await (await database()).query(`UPDATE products SET on_hand = $2 WHERE sku = $1`, [sku, onHand]);
}

export async function sql(text: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
  const db = await database();
  return (await db.query(text, params)).rows as Array<Record<string, unknown>>;
}

/** The pg.Pool surface lib/orders.ts uses: query(), connect() -> client with query()/release(). */
export function dbMock() {
  const pool = {
    async query(text: string, params?: unknown[]) {
      const db = await database();
      return db.query(text, params as unknown[]);
    },
    async connect() {
      return {
        async query(text: string, params?: unknown[]) {
          const db = await database();
          const trimmed = text.trim().toUpperCase();
          if (trimmed === "BEGIN" || trimmed === "COMMIT" || trimmed === "ROLLBACK") {
            await db.exec(trimmed);
            return { rows: [] };
          }
          return db.query(text, params as unknown[]);
        },
        release() {},
      };
    },
  };
  return { getPool: () => pool };
}

export function sieMock(actual: Record<string, unknown>) {
  const SieRequestError = actual.SieRequestError as new (message: string, status: number) => Error;
  return {
    ...actual,
    async encode(_model: string, items: string[]) {
      return items.map(() => JSON.parse(ZERO_VECTOR) as number[]);
    },
    async score(_model: string, _query: string, items: Array<{ id: string }>) {
      return items.map((item, rank) => ({ itemId: item.id, score: 0.01, rank }));
    },
    async chat(body: { messages: Array<{ role: string; content: string }>; response_format?: { json_schema?: { name?: string } } }) {
      if (body.response_format?.json_schema?.name === "counter_question") {
        questionCalls.count += 1;
        if (questionScript) return { content: JSON.stringify(questionScript()), finishReason: "stop" };
        throw new SieRequestError("model unreachable in tests", 503);
      }
      const user = [...body.messages].reverse().find((m) => m.role === "user")?.content ?? "";
      const lines = scripts.get(user.trim());
      if (lines) {
        return {
          content: JSON.stringify({
            customer_name: null,
            lines: lines.map((line) => ({
              phrase: line.phrase,
              gloss: line.gloss ?? line.phrase,
              normalized: line.normalized ?? line.phrase,
              qty: line.qty,
              unit: null,
            })),
          }),
          finishReason: "stop",
        };
      }
      throw new SieRequestError("model unreachable in tests", 503);
    },
  };
}

export type Turn = {
  /** Customer text sent this turn. */
  said: string;
  /** Reply body the shop sent. */
  reply: string;
  status: string;
  orderId: string;
  /** Lines in the order after the turn: "qty x NAME (decision)". */
  cart: string[];
  total: number;
  raw: Record<string, unknown>;
};

type Inbound = (input: Record<string, unknown>, options?: Record<string, unknown>) => Promise<Record<string, unknown>>;

/**
 * One chat. `signedIn` creates a customer with a name (a Counter account), so the bot never asks
 * for a name, like a logged-in web customer.
 */
let chats = 0;
export async function startChat(handleInbound: Inbound, opts: { signedIn?: boolean; language?: string; name?: string; email?: boolean } = {}) {
  const signedIn = opts.signedIn !== false;
  let scope: { customerId: string; chatThreadId: string } | null = null;
  if (signedIn) {
    const customer = await sql(
      `INSERT INTO customers (shop_id, name, language, email, password_hash)
       VALUES ($1, $4, $2, $3, CASE WHEN $3::text IS NULL THEN NULL ELSE 'x' END) RETURNING id`,
      [SHOP_ID, opts.language ?? "hinglish", opts.email === false ? null : `c${(chats += 1)}@example.com`, opts.name ?? "Test Customer"],
    );
    const thread = await sql(
      `INSERT INTO chat_threads (shop_id, customer_id) VALUES ($1, $2) RETURNING id`,
      [SHOP_ID, customer[0]!.id],
    );
    scope = { customerId: String(customer[0]!.id), chatThreadId: String(thread[0]!.id) };
  }
  let orderId: string | null = null;
  const turns: Turn[] = [];

  /** `fresh` sends no order id, like the Counter UI after a bill is held or paid. */
  async function say(text: string, opts: { fresh?: boolean } = {}): Promise<Turn> {
    const result = await handleInbound({
      shopId: SHOP_ID,
      text,
      audio: null,
      image: null,
      orderId: opts.fresh ? null : orderId,
      customerId: scope?.customerId ?? null,
      chatThreadId: scope?.chatThreadId ?? null,
    });
    const order = (result.order ?? null) as Record<string, unknown> | null;
    const id = String(order?.id ?? orderId ?? "");
    const lines = (Array.isArray(order?.lines) ? order!.lines : []) as Array<Record<string, unknown>>;
    orderId = id || orderId;
    const turn: Turn = {
      said: text,
      reply: String(result.message ?? ""),
      status: String(order?.status ?? ""),
      orderId: id,
      cart: lines.map((row) => `${row.qty} x ${row.name ?? row.raw_phrase} (${row.decision})`),
      total: Number(order?.total_paise ?? 0) / 100,
      raw: result,
    };
    turns.push(turn);
    return turn;
  }

  return { say, turns, get orderId() { return orderId; }, scope };
}
