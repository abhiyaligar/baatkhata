import { describe, expect, it } from "vitest";
import { generateWebhookSecret, isValidBotToken, isValidWebhookSecret, normalizeChatIds } from "../lib/telegram-config-input";

describe("telegram config input helpers", () => {
  it("generates 32 alphanumeric characters that differ per call", () => {
    const a = generateWebhookSecret();
    expect(a).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(generateWebhookSecret()).not.toBe(a);
  });
  it("skips biased bytes and refills", () => {
    let calls = 0;
    const secret = generateWebhookSecret(4, (b) => { b.fill(calls++ === 0 ? 255 : 1); return b; });
    expect(secret).toBe("BBBB");
  });
  it("validates tokens", () => {
    expect(isValidBotToken("123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw")).toBe(true);
    expect(isValidBotToken(" 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw ")).toBe(true);
    expect(isValidBotToken("abc")).toBe(false);
    expect(isValidBotToken("123:short")).toBe(false);
  });
  it("validates secrets", () => {
    expect(isValidWebhookSecret("abc_DEF-123")).toBe(true);
    expect(isValidWebhookSecret("has space")).toBe(false);
    expect(isValidWebhookSecret("")).toBe(false);
  });
  it("normalises chat ids", () => {
    expect(normalizeChatIds("123, -456,123")).toBe("123,-456");
    expect(normalizeChatIds("")).toBe("");
    expect(normalizeChatIds("12a")).toBeNull();
  });
});
