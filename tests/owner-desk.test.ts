import { describe, expect, it } from "vitest";
import { channelGap, parseChannel, parseTelegramChatId } from "../lib/channels";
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
    });
    expect(() => parseVendor({ name: "", lead_time_days: 2 }, false)).toThrow(/name/);
    expect(() => parseVendor({ name: "A", lead_time_days: 1.5 }, false)).toThrow(/lead_time_days/);
  });
});
