import { afterEach, describe, expect, it } from "vitest";
import { parseBotCommand, paymentMethodFromText } from "../lib/bot-inbound";
import {
  channelEnv,
  channelInboundReady,
  channelOutboundReady,
  missingBotEnv,
  providerFailureMessage,
  requireEnv,
  telegramInboundGap,
  whatsappInboundGap,
} from "../lib/channels";
import { describeTelegramUpdate, telegramSecretOk } from "../lib/webhooks/telegram";
import { createHmac } from "node:crypto";
import { describeWhatsAppPayload, verifyWhatsAppChallenge, verifyWhatsAppSignature } from "../lib/webhooks/whatsapp";

const ENV_KEYS = [
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_WEBHOOK_SECRET",
  "WHATSAPP_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_VERIFY_TOKEN",
  "WHATSAPP_APP_SECRET",
] as const;

const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

function stashEnv() {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
}

function restoreEnv() {
  for (const key of ENV_KEYS) {
    const value = saved[key];
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
}

afterEach(() => {
  restoreEnv();
});

describe("bot webhook parsing", () => {
  it("reads telegram text updates", () => {
    const parsed = describeTelegramUpdate({
      message: { chat: { id: 42 }, text: "  Maggi 2  " },
    });
    expect(parsed).toMatchObject({ remoteId: "42", text: "Maggi 2", voiceFileId: null, photoFileId: null });
  });

  it("reads the message id and private chat flag", () => {
    expect(describeTelegramUpdate({ message: { message_id: 9, chat: { id: 42, type: "private" }, text: "hi" } })).toMatchObject({
      messageId: 9,
      isPrivate: true,
    });
    expect(describeTelegramUpdate({ message: { message_id: 3, chat: { id: -5, type: "group" }, text: "hi" } })).toMatchObject({
      messageId: 3,
      isPrivate: false,
    });
  });

  it("keeps telegram photo captions with the image", () => {
    const parsed = describeTelegramUpdate({
      message: {
        chat: { id: -100 },
        caption: "  Maggi 2  ",
        photo: [
          { file_id: "small", file_size: 10 },
          { file_id: "large", file_size: 99 },
        ],
      },
    });
    expect(parsed).toMatchObject({ remoteId: "-100", text: "Maggi 2", photoFileId: "large" });
  });

  it("reads telegram image documents", () => {
    const parsed = describeTelegramUpdate({
      message: {
        chat: { id: 7 },
        document: { file_id: "doc-1", mime_type: "image/png", file_name: "list.png" },
      },
    });
    expect(parsed).toMatchObject({
      remoteId: "7",
      photoFileId: "doc-1",
      photoMime: "image/png",
      photoName: "list.png",
    });
  });

  it("reads whatsapp text and voice payloads", () => {
    expect(
      describeWhatsAppPayload({
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: { messages: [{ from: "919800000001", type: "text", text: { body: "atta 5kg" } }] },
              },
            ],
          },
        ],
      }),
    ).toMatchObject({ remoteId: "919800000001", text: "atta 5kg", mediaId: null });

    expect(
      describeWhatsAppPayload({
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [{ from: "9198", type: "voice", voice: { id: "media-1", mime_type: "audio/ogg" } }],
                },
              },
            ],
          },
        ],
      }),
    ).toMatchObject({ remoteId: "9198", mediaId: "media-1", mediaKind: "audio" });
  });

  it("keeps whatsapp image captions with the photo", () => {
    expect(
      describeWhatsAppPayload({
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [
                    {
                      from: "9198",
                      type: "image",
                      image: { id: "img-1", mime_type: "image/jpeg", caption: "  Maggi 2  " },
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    ).toMatchObject({ remoteId: "9198", text: "Maggi 2", mediaId: "img-1", mediaKind: "image" });
  });

  it("ignores delivery receipts", () => {
    expect(
      describeWhatsAppPayload({
        entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "wamid" }] } }] }],
      }),
    ).toBeNull();
    expect(describeTelegramUpdate({ update_id: 1 })).toBeNull();
  });
});

describe("webhook secrets and missing env", () => {
  it("names the missing telegram token", () => {
    stashEnv();
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(missingBotEnv("telegram")).toMatch(/TELEGRAM_USER_BOT_TOKEN/);
    expect(() => requireEnv("TELEGRAM_BOT_TOKEN")).toThrow(/TELEGRAM_BOT_TOKEN/);
  });

  it("names missing whatsapp secrets in order", () => {
    stashEnv();
    delete process.env.WHATSAPP_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    expect(missingBotEnv("whatsapp")).toMatch(/WHATSAPP_TOKEN/);
    process.env.WHATSAPP_TOKEN = "tok";
    expect(missingBotEnv("whatsapp")).toMatch(/WHATSAPP_PHONE_NUMBER_ID/);
  });

  it("verifies the whatsapp challenge against WHATSAPP_VERIFY_TOKEN", () => {
    stashEnv();
    delete process.env.WHATSAPP_VERIFY_TOKEN;
    expect(verifyWhatsAppChallenge(new URLSearchParams("hub.mode=subscribe&hub.challenge=abc&hub.verify_token=x")).ok).toBe(
      false,
    );
    process.env.WHATSAPP_VERIFY_TOKEN = "secret";
    const ok = verifyWhatsAppChallenge(
      new URLSearchParams("hub.mode=subscribe&hub.challenge=12345&hub.verify_token=secret"),
    );
    expect(ok).toEqual({ ok: true, challenge: "12345" });
    expect(
      verifyWhatsAppChallenge(new URLSearchParams("hub.mode=subscribe&hub.challenge=12345&hub.verify_token=wrong")).ok,
    ).toBe(false);
  });

  it("checks X-Hub-Signature-256 only when an app secret is configured", () => {
    stashEnv();
    delete process.env.WHATSAPP_APP_SECRET;
    expect(verifyWhatsAppSignature("{}", null)).toEqual({ ok: true, checked: false });
    process.env.WHATSAPP_APP_SECRET = "0123456789abcdef0123456789abcdef";
    const good = "sha256=" + createHmac("sha256", "0123456789abcdef0123456789abcdef").update("{\"a\":1}").digest("hex");
    expect(verifyWhatsAppSignature("{\"a\":1}", good)).toEqual({ ok: true, checked: true });
    expect(verifyWhatsAppSignature("{\"a\":1}", null)).toMatchObject({ ok: false, status: 403 });
    expect(verifyWhatsAppSignature("{\"a\":2}", good)).toMatchObject({ ok: false, status: 403 });
    expect(verifyWhatsAppSignature("{\"a\":1}", good.replace("sha256=", ""))).toMatchObject({ ok: false, status: 403 });
  });

  it("checks the telegram webhook secret only when configured", () => {
    stashEnv();
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    expect(telegramSecretOk(null)).toBe(true);
    process.env.TELEGRAM_WEBHOOK_SECRET = "hook-secret";
    expect(telegramSecretOk("hook-secret")).toBe(true);
    expect(telegramSecretOk("nope")).toBe(false);
  });

  it("exposes verify flags without returning secrets", () => {
    stashEnv();
    process.env.WHATSAPP_VERIFY_TOKEN = "v";
    process.env.TELEGRAM_WEBHOOK_SECRET = "s";
    const env = channelEnv();
    expect(env.whatsappVerify).toBe(true);
    expect(env.telegramWebhookSecret).toBe(true);
    expect(JSON.stringify(env)).not.toMatch(/hook-secret|\"v\"/);
  });

  it("treats WhatsApp inbound as optional until all Meta secrets exist", () => {
    stashEnv();
    delete process.env.WHATSAPP_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_VERIFY_TOKEN;
    expect(channelOutboundReady("whatsapp")).toBe(false);
    expect(channelInboundReady("whatsapp")).toBe(false);
    expect(whatsappInboundGap()).toMatch(/WHATSAPP_TOKEN/);
    process.env.WHATSAPP_TOKEN = "tok";
    expect(whatsappInboundGap()).toMatch(/WHATSAPP_PHONE_NUMBER_ID/);
    process.env.WHATSAPP_PHONE_NUMBER_ID = "123";
    expect(channelOutboundReady("whatsapp")).toBe(true);
    expect(channelInboundReady("whatsapp")).toBe(false);
    expect(whatsappInboundGap()).toMatch(/WHATSAPP_VERIFY_TOKEN/);
    process.env.WHATSAPP_VERIFY_TOKEN = "verify";
    expect(channelInboundReady("whatsapp")).toBe(true);
    expect(whatsappInboundGap()).toBeNull();
  });

  it("soft-fails Telegram inbound when the bot token is missing", () => {
    stashEnv();
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(channelInboundReady("telegram")).toBe(false);
    expect(telegramInboundGap()).toMatch(/TELEGRAM_USER_BOT_TOKEN/);
    process.env.TELEGRAM_BOT_TOKEN = "bot-token";
    expect(channelInboundReady("telegram")).toBe(true);
    expect(telegramInboundGap()).toBeNull();
  });

  it("surfaces provider errors without leaking tokens", () => {
    expect(
      providerFailureMessage("Telegram", { ok: false, description: "Bad Request: chat not found" }, "fallback"),
    ).toMatch(/chat not found/);
    expect(
      providerFailureMessage(
        "WhatsApp",
        { error: { message: "Invalid OAuth access token", error_user_msg: "Token invalid" } },
        "fallback",
      ),
    ).toMatch(/Token invalid/);
    expect(
      providerFailureMessage("WhatsApp", { error: { message: "Bearer EAA_fake_token_value_here" } }, "fallback"),
    ).toMatch(/\[redacted\]/);
  });
});

describe("paymentMethodFromText", () => {
  it("maps counter and upi answers", () => {
    expect(paymentMethodFromText("counter")).toBe("counter");
    expect(paymentMethodFromText("UPI")).toBe("upi");
    expect(paymentMethodFromText("gpay please")).toBe("upi");
    expect(paymentMethodFromText("Maggi 2")).toBeNull();
  });
});

describe("parseBotCommand", () => {
  it("reads telegram slash commands without creating shopping text", () => {
    expect(parseBotCommand("/start")).toEqual({ command: "start", args: "" });
    expect(parseBotCommand("/start@Baatkhatabot")).toEqual({ command: "start", args: "" });
    expect(parseBotCommand("/help please")).toEqual({ command: "help", args: "please" });
    expect(parseBotCommand("/cancel")).toEqual({ command: "cancel", args: "" });
    expect(parseBotCommand("Maggi 2")).toBeNull();
    expect(parseBotCommand("/")).toBeNull();
  });
});
