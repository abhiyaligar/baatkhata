import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ query: vi.fn(), handle: vi.fn(), send: vi.fn() }));
vi.mock("../lib/db", () => ({ getPool: () => ({ query: m.query }) }));
vi.mock("../lib/telegram-config", () => ({ loadTelegramConfig: vi.fn() }));
vi.mock("../lib/whatsapp-config", () => ({ loadWhatsAppConfig: vi.fn() }));
vi.mock("../lib/channels", () => ({ missingBotEnv: () => null }));
vi.mock("../lib/telegram-customer-commands", () => ({ handleTelegramCustomerInput: vi.fn().mockResolvedValue(null) }));
vi.mock("../lib/webhooks/telegram", () => ({ sendTelegramText: m.send }));
vi.mock("../lib/webhooks/whatsapp", () => ({ sendWhatsAppText: vi.fn() }));
vi.mock("../lib/chats", () => ({
  resolveBotPeer: vi.fn().mockResolvedValue({ customerId: "cust-new", chatThreadId: "thread-new" }),
}));
vi.mock("../lib/peer-language", () => ({ peerReplyLanguage: vi.fn().mockResolvedValue("hinglish") }));
vi.mock("../lib/orders", async () => {
  const { HttpError } = await import("../lib/http-error");
  return { HttpError, getShop: vi.fn().mockResolvedValue({ id: "shop-1" }), handleInbound: m.handle };
});

import { processBotInbound } from "../lib/bot-inbound";
import { HttpError } from "../lib/http-error";

const image = { bytes: Buffer.from([1, 2]), filename: "a.jpg", mime: "image/jpeg" };
const photo = () => processBotInbound({ channel: "telegram", remoteId: "7", text: null, audio: null, image });

/** Orders still tagged with chat 7, as the database would return them for the peer lookup. */
function stored(order: { id: string; customer_id: string | null; chat_thread_id: string | null } | null) {
  m.query.mockImplementation(async (sql: string, params: unknown[]) => {
    if (!order || !sql.includes("FROM orders")) return { rows: [] };
    const byPeer = sql.includes("payload->>'channel'");
    const scoped = sql.includes("o.customer_id = $5");
    if (byPeer && scoped) {
      const [, , , , customer, thread] = params as string[];
      const ok =
        (!order.customer_id || order.customer_id === customer) &&
        (!thread || !order.chat_thread_id || order.chat_thread_id === thread);
      return { rows: ok ? [{ id: order.id, status: "needs_name", language: "hinglish" }] : [] };
    }
    if (byPeer) return { rows: [{ id: order.id, status: "needs_name", language: "hinglish" }] };
    return { rows: [] };
  });
  // Mirrors assertOrderInChatScope: foreign order ids answer 404.
  m.handle.mockImplementation(async (a: { orderId: string | null; customerId: string }) => {
    if (a.orderId && order && (order.id !== a.orderId || (order.customer_id && order.customer_id !== a.customerId))) {
      throw new HttpError(404, "Order not found");
    }
    return { order_id: "new-order", status: "needs_name", message: "Naam bataiye" };
  });
}

beforeEach(() => {
  m.query.mockReset();
  m.handle.mockReset();
  m.send.mockReset();
});

describe("Telegram photo with a stale remembered order", () => {
  it("starts a new draft when the remembered order belongs to another customer row (after /login)", async () => {
    stored({ id: "old-order", customer_id: "cust-old", chat_thread_id: "thread-old" });
    const out = await photo();
    expect(out.order_id).toBe("new-order");
    expect(m.handle).toHaveBeenCalledTimes(1);
    expect(m.handle.mock.calls[0][0].orderId).toBeNull();
    expect(m.send).toHaveBeenCalledWith("7", "Naam bataiye");
  });

  it("passes the bot channel as the order source", async () => {
    stored(null);
    await photo();
    expect(m.handle.mock.calls[0][0].source).toBe("telegram");
  });

  it("starts a new draft when the remembered order is in another thread", async () => {
    stored({ id: "old-order", customer_id: "cust-new", chat_thread_id: "thread-old" });
    await photo();
    expect(m.handle.mock.calls[0][0].orderId).toBeNull();
  });

  it("falls back to a new draft when the order disappears before use", async () => {
    m.query.mockImplementation(async (sql: string) => ({
      rows: sql.includes("payload->>'channel'") ? [{ id: "gone", status: "needs_name", language: "hinglish" }] : [],
    }));
    m.handle.mockImplementation(async (a: { orderId: string | null }) => {
      if (a.orderId) throw new HttpError(404, "Order not found");
      return { order_id: "new-order", message: "ok" };
    });
    const out = await photo();
    expect(out.order_id).toBe("new-order");
    expect(m.handle).toHaveBeenCalledTimes(2);
  });

  it("keeps using the open order that belongs to this customer", async () => {
    stored({ id: "mine", customer_id: "cust-new", chat_thread_id: "thread-new" });
    m.handle.mockResolvedValue({ order_id: "mine", message: "ok" });
    await photo();
    expect(m.handle.mock.calls[0][0].orderId).toBe("mine");
  });

  it("does not swallow non-404 errors", async () => {
    stored(null);
    m.handle.mockRejectedValue(new HttpError(500, "boom"));
    await expect(photo()).rejects.toThrow("boom");
  });
});
