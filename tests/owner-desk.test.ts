import { describe, expect, it } from "vitest";
import {
  channelGap,
  formatVendorPoMessage,
  parseChannel,
  parseTelegramChatId,
  vendorNotifyGap,
} from "../lib/channels";
import { parseVendor } from "../lib/vendors";

describe("owner channel and vendor input", () => {
  it("accepts the three channel choices", () => {
    expect(parseChannel("none")).toBe("none");
    expect(parseChannel("whatsapp")).toBe("whatsapp");
    expect(parseChannel("telegram")).toBe("telegram");
    expect(() => parseChannel("sms")).toThrow(/channel/);
  });

  it("keeps a telegram chat id numeric", () => {
    expect(parseTelegramChatId("")).toBeNull();
    expect(parseTelegramChatId("-100123")).toBe("-100123");
    expect(() => parseTelegramChatId("abc")).toThrow(/chat id/);
  });

  it("names the missing server secret without echoing a token", () => {
    const previous = process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(channelGap("telegram")).toMatch(/TELEGRAM_BOT_TOKEN/);
    expect(channelGap("telegram")).not.toMatch(/bot\d+:/);
    if (previous == null) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  });

  it("requires a vendor name and a whole-number lead time", () => {
    expect(parseVendor({ name: "Sharma Wholesale", lead_time_days: 2, phone: " 9198 ", notes: "" }, false)).toMatchObject({
      name: "Sharma Wholesale",
      leadTimeDays: 2,
      phone: "9198",
      notes: null,
      active: true,
      preferredChannel: "none",
      telegramChatId: null,
    });
    expect(() => parseVendor({ name: "", lead_time_days: 2 }, false)).toThrow(/name/);
    expect(() => parseVendor({ name: "A", lead_time_days: 1.5 }, false)).toThrow(/lead_time_days/);
  });

  it("accepts preferred channel and telegram chat id on a vendor", () => {
    expect(
      parseVendor(
        {
          name: "Sharma Wholesale",
          lead_time_days: 2,
          preferred_channel: "telegram",
          telegram_chat_id: "12345",
        },
        false,
      ),
    ).toMatchObject({
      preferredChannel: "telegram",
      telegramChatId: "12345",
    });
    expect(() => parseVendor({ preferred_channel: "sms" }, true)).toThrow(/preferred_channel/);
  });

  it("formats a clear purchase-order message", () => {
    const text = formatVendorPoMessage({
      shopName: "BaatKhata Demo",
      vendorName: "Sharma Wholesale",
      sku: "BRUSH",
      productName: "Toothbrush",
      qty: 12,
      unit: "pcs",
      lineCostDisplay: "₹240.00",
      reorderId: "11111111-1111-4111-8111-111111111111",
    });
    expect(text).toContain("Purchase order from BaatKhata Demo");
    expect(text).toContain("SKU: BRUSH");
    expect(text).toContain("Qty: 12 pcs");
    expect(text).toContain("PO ref:");
  });

  it("explains missing vendor contact or token before send", () => {
    const previous = process.env.TELEGRAM_BOT_TOKEN;
    process.env.TELEGRAM_BOT_TOKEN = "bot-token-for-test";
    expect(
      vendorNotifyGap({ preferredChannel: "telegram", phone: null, telegramChatId: null }),
    ).toMatch(/Telegram chat id/);
    expect(
      vendorNotifyGap({ preferredChannel: "whatsapp", phone: null, telegramChatId: null }),
    ).toMatch(/WHATSAPP_TOKEN|phone|PHONE_NUMBER/);
    expect(
      vendorNotifyGap({ preferredChannel: "none", phone: "9198", telegramChatId: null }),
    ).toMatch(/preferred channel/);
    if (previous == null) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  });
});
