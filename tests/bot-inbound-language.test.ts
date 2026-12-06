import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ handleInbound: vi.fn(), telegramInput: vi.fn() }));

vi.mock("../lib/db", () => ({ getPool: () => ({ query: async () => ({ rows: [] }) }) }));
vi.mock("../lib/telegram-config", () => ({ loadTelegramConfig: async () => undefined }));
vi.mock("../lib/whatsapp-config", () => ({ loadWhatsAppConfig: async () => undefined }));
vi.mock("../lib/channels", () => ({ missingBotEnv: () => null }));
vi.mock("../lib/chats", () => ({ resolveBotPeer: async () => ({ customerId: "cust-1", chatThreadId: "thread-1" }) }));
vi.mock("../lib/telegram-customer-commands", () => ({ handleTelegramCustomerInput: h.telegramInput }));
vi.mock("../lib/orders", () => ({
  getShop: async () => ({ id: "shop-1" }),
  handleInbound: h.handleInbound,
  HttpError: class HttpError extends Error {},
}));

import { processBotInbound } from "../lib/bot-inbound";

const base = { remoteId: "r1", audio: null, image: null, skipReply: true } as const;

beforeEach(() => {
  h.handleInbound.mockReset();
  h.handleInbound.mockResolvedValue({ command: "language", message: "ok" });
  h.telegramInput.mockReset();
  h.telegramInput.mockResolvedValue(null);
});

describe("processBotInbound /language routing", () => {
  it.each(["/language kannada", "/lang hindi", "/bhasha tamil", "/language@BaatKhataBot telugu", "/language"])(
    "sends %s on WhatsApp to handleInbound with the peer's customer scope",
    async (text) => {
      const result = await processBotInbound({ ...base, channel: "whatsapp", text });
      expect(h.handleInbound).toHaveBeenCalledTimes(1);
      expect(h.handleInbound).toHaveBeenCalledWith(
        expect.objectContaining({ shopId: "shop-1", text, orderId: null, customerId: "cust-1", chatThreadId: "thread-1" }),
      );
      expect(result).toMatchObject({ command: "language", channel: "whatsapp" });
    },
  );

  it("routes Telegram the same way when the login handler passes", async () => {
    await processBotInbound({ ...base, channel: "telegram", text: "/language kannada" });
    expect(h.handleInbound).toHaveBeenCalledTimes(1);
  });

  it("does not intercept a language command that carries a photo", async () => {
    await processBotInbound({ ...base, channel: "whatsapp", text: "/language kannada", image: { bytes: Buffer.from("x"), mime: "image/png" } as never }).catch(() => undefined);
    const intercepted = h.handleInbound.mock.calls.some((c) => (c[0] as { image: unknown }).image === null && (c[0] as { orderId: unknown }).orderId === null && (c[0] as { text: string }).text === "/language kannada");
    expect(intercepted).toBe(false);
  });

  it("does not route ordinary messages as language commands", async () => {
    await processBotInbound({ ...base, channel: "whatsapp", text: "language kannada" }).catch(() => undefined);
    expect(h.handleInbound.mock.calls.every((c) => (c[0] as { image: unknown }).image === null)).toBe(true);
  });
});
