/** Every order creation path stores where the order came from (orders.source). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { SHOP_ID, database, resetOrders, sql, startChat } from "./helpers/transcript";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => true,
}));

type Inbound = Parameters<typeof startChat>[0];
async function inbound(source?: "telegram" | "whatsapp"): Promise<Inbound> {
  const { handleInbound } = (await import("../lib/orders")) as unknown as { handleInbound: Inbound };
  return source ? (input) => handleInbound({ ...input, source } as never) : handleInbound;
}

beforeEach(resetOrders);

describe("orders.source", () => {
  it("defaults to web for the Counter", async () => {
    const chat = await startChat(await inbound());
    await chat.say("2 parle g");
    const [row] = await sql(`SELECT source FROM orders WHERE id = $1`, [chat.orderId]);
    expect(row!.source).toBe("web");
  });

  it("stores the bot channel", async () => {
    for (const channel of ["telegram", "whatsapp"] as const) {
      const chat = await startChat(await inbound(channel));
      await chat.say("2 parle g");
      const [row] = await sql(`SELECT source FROM orders WHERE id = $1`, [chat.orderId]);
      expect(row!.source).toBe(channel);
    }
  });

  it("rejects an unknown source value", async () => {
    await expect(
      sql(
        `INSERT INTO orders (shop_id, status, subtotal_paise, total_paise, input_format, raw_text, source)
         VALUES ($1, 'rejected', 0, 0, 'text', 'x', 'fax')`,
        [SHOP_ID],
      ),
    ).rejects.toThrow();
  });

  it("migration 034 is idempotent and backfills bot orders from tagged messages", async () => {
    const [order] = await sql(
      `INSERT INTO orders (shop_id, status, subtotal_paise, total_paise, input_format, raw_text)
       VALUES ($1, 'rejected', 0, 0, 'text', 'x') RETURNING id, source`,
      [SHOP_ID],
    );
    expect(order!.source).toBe("unknown");
    await sql(
      `INSERT INTO messages (shop_id, order_id, direction, audience, body, blocked, payload)
       VALUES ($1, $2, 'in', 'owner', 'x', false, '{"channel":"whatsapp","remote_id":"9"}'::jsonb)`,
      [SHOP_ID, order!.id],
    );
    const migration = readFileSync(path.join(__dirname, "..", "db", "migrations", "034_orders_source.sql"), "utf8");
    const db = await database();
    await db.exec(migration);
    await db.exec(migration);
    const [row] = await sql(`SELECT source FROM orders WHERE id = $1`, [order!.id]);
    expect(row!.source).toBe("whatsapp");
  });

  it("analytics charts route returns both payment and channel breakdowns", async () => {
    await sql(
      `INSERT INTO orders (shop_id, status, pay_method, subtotal_paise, total_paise, input_format, raw_text, source)
       VALUES ($1, 'held_for_counter', 'counter', 0, 0, 'text', 'x', 'whatsapp')`,
      [SHOP_ID],
    );
    const { GET } = await import("../app/api/owner/analytics-charts/route");
    const res = await GET(new Request(`http://localhost/x?shop_id=${SHOP_ID}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, Array<{ label: string; count: number }>>;
    expect(body.orders_by_channel).toEqual([{ label: "WhatsApp", count: 1 }]);
    expect(body.orders_by_payment).toEqual([{ label: "counter", count: 1 }]);
  });
});
