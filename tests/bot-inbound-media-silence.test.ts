import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ handled: vi.fn(), send: vi.fn() }));
vi.mock("../lib/db", () => ({ getPool: () => ({ query: vi.fn() }) }));
vi.mock("../lib/telegram-config", () => ({ loadTelegramConfig: vi.fn() }));
vi.mock("../lib/whatsapp-config", () => ({ loadWhatsAppConfig: vi.fn() }));
vi.mock("../lib/channels", () => ({ missingBotEnv: () => null }));
vi.mock("../lib/telegram-customer-commands", () => ({ handleTelegramCustomerInput: m.handled }));
vi.mock("../lib/webhooks/telegram", () => ({ sendTelegramText: m.send }));
vi.mock("../lib/webhooks/whatsapp", () => ({ sendWhatsAppText: vi.fn() }));

import { processBotInbound } from "../lib/bot-inbound";
import { templatesFor } from "../lib/reply-templates";

const image = { bytes: Buffer.from([1, 2]), filename: "a.jpg", mime: "image/jpeg" };

beforeEach(() => {
  m.handled.mockReset();
  m.send.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("processBotInbound never goes silent on media", () => {
  it("sends the unreadable template when a photo result has no message", async () => {
    m.handled.mockResolvedValue({ status: "ok" });
    await processBotInbound({ channel: "telegram", remoteId: "7", text: null, audio: null, image });
    expect(m.send).toHaveBeenCalledWith("7", templatesFor("hinglish").unreadable);
  });

  it("does not add a reply to a text result with no message", async () => {
    m.handled.mockResolvedValue({ status: "ok" });
    await processBotInbound({ channel: "telegram", remoteId: "7", text: "x", audio: null, image: null });
    expect(m.send).not.toHaveBeenCalled();
  });

  it("logs a failed Telegram send and records reply_error", async () => {
    m.handled.mockResolvedValue({ status: "ok", message: "hi" });
    m.send.mockRejectedValue(new Error("telegram down"));
    const out = await processBotInbound({ channel: "telegram", remoteId: "7", text: null, audio: null, image });
    expect(out.reply_error).toBe("telegram down");
    expect(console.warn).toHaveBeenCalled();
  });
});
