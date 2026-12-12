import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isResendOnboardingFrom,
  mailConfigured,
  mailEnv,
  mailStatus,
  RESEND_ONBOARDING_FROM_GAP,
  sendMail,
} from "../lib/mail";
import { buildOrderReceiptMessage, buildPasswordResetNotice } from "../lib/trust-email";
import { formatActivityDetail } from "../lib/activity-format";

const ENV_KEYS = ["MAIL_FROM", "EMAIL_FROM", "RESEND_API_KEY", "SENDGRID_API_KEY"] as const;
const saved: Record<string, string | undefined> = {};

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function clearMailEnv() {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
}

describe("mail config", () => {
  it("reports not configured when secrets are missing", () => {
    clearMailEnv();
    expect(mailConfigured()).toBe(false);
    expect(mailStatus().gap).toMatch(/MAIL_FROM|RESEND|SENDGRID/);
    expect(mailStatus().onboarding_from).toBe(false);
  });

  it("is configured with MAIL_FROM + RESEND_API_KEY", () => {
    clearMailEnv();
    process.env.MAIL_FROM = "BaatKhata <orders@example.com>";
    process.env.RESEND_API_KEY = "re_test_key";
    expect(mailConfigured()).toBe(true);
    expect(mailStatus()).toMatchObject({
      configured: true,
      resend: true,
      onboarding_from: false,
      gap: null,
    });
  });

  it("detects Resend onboarding From and surfaces mail.gap without blocking config", () => {
    clearMailEnv();
    process.env.MAIL_FROM = "BaatKhata <onboarding@resend.dev>";
    process.env.RESEND_API_KEY = "re_test_key";
    expect(isResendOnboardingFrom(process.env.MAIL_FROM)).toBe(true);
    expect(isResendOnboardingFrom("orders@shop.example")).toBe(false);
    expect(mailConfigured()).toBe(true);
    expect(mailStatus()).toMatchObject({
      configured: true,
      onboarding_from: true,
      gap: RESEND_ONBOARDING_FROM_GAP,
    });
    expect(mailEnv()).toMatchObject({
      outboundReady: true,
      onboardingFrom: true,
      gap: RESEND_ONBOARDING_FROM_GAP,
    });
    expect(RESEND_ONBOARDING_FROM_GAP).toMatch(/Verify a domain/i);
    expect(RESEND_ONBOARDING_FROM_GAP).toMatch(/MAIL_FROM/);
  });

  it("soft-fails sendMail when unset", async () => {
    clearMailEnv();
    const result = await sendMail({
      to: "ada@shop.example",
      subject: "Hi",
      text: "Hello",
    });
    expect(result).toEqual({ ok: false, reason: "not_configured" });
  });

  it("still attempts Resend send when From is onboarding (soft-fail at provider)", async () => {
    clearMailEnv();
    process.env.MAIL_FROM = "BaatKhata <onboarding@resend.dev>";
    process.env.RESEND_API_KEY = "re_test_key";
    const fetchMock = vi.fn(async () => Response.json({ id: "msg_onboard" }, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendMail({
      to: "delivered@resend.dev",
      subject: "Receipt",
      text: "Thanks",
    });
    expect(result).toEqual({ ok: true, provider: "resend", id: "msg_onboard" });
    expect(mailStatus().gap).toBe(RESEND_ONBOARDING_FROM_GAP);
  });

  it("posts to Resend when configured", async () => {
    clearMailEnv();
    process.env.MAIL_FROM = "BaatKhata <orders@example.com>";
    process.env.RESEND_API_KEY = "re_test_key";
    const fetchMock = vi.fn(async () => Response.json({ id: "msg_1" }, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendMail({
      to: "ada@shop.example",
      subject: "Receipt",
      text: "Thanks",
      html: "<p>Thanks</p>",
    });
    expect(result).toEqual({ ok: true, provider: "resend", id: "msg_1" });
    expect(fetchMock).toHaveBeenCalledOnce();
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("https://api.resend.com/emails");
    const headers = call[1].headers as Record<string, string>;
    expect(headers.Authorization).toContain("re_test_key");
  });
});

describe("receipt and reset copy", () => {
  it("builds a counter receipt with total and lines", () => {
    const message = buildOrderReceiptMessage({
      shopId: "11111111-1111-4111-8111-111111111111",
      shopName: "BaatKhata Demo",
      orderId: "22222222-2222-4222-8222-222222222222",
      customerId: "33333333-3333-4333-8333-333333333333",
      customerName: "Ada",
      customerEmail: "ada@shop.example",
      payMethod: "counter",
      totalPaise: 4800,
      upiLink: null,
      lines: [{ name: "Maggi", qty: 1, lineTotalPaise: 4800 }],
    });
    expect(message.subject).toContain("receipt");
    expect(message.text).toContain("Cash on delivery");
    expect(message.text).toContain("₹48.00");
    expect(message.text).toContain("Maggi");
    expect(message.html).toContain("Maggi");
  });

  it("builds a password-changed notice without promising SMS", () => {
    const message = buildPasswordResetNotice({
      shopId: "11111111-1111-4111-8111-111111111111",
      shopName: "BaatKhata Demo",
      customerId: "33333333-3333-4333-8333-333333333333",
      customerEmail: "ada@shop.example",
      customerName: "Ada",
    });
    expect(message.subject).toMatch(/password changed/i);
    expect(message.text).toMatch(/never sends passwords or OTPs by SMS/i);
  });
});

describe("activity detail formatting", () => {
  it("summarizes catalogue stock adjust and trust email rows", () => {
    expect(
      formatActivityDetail(
        JSON.stringify({
          sku: "MILK-1L",
          delta: -2,
          on_hand: 8,
          reason: "owner_adjust",
          source: "manual",
        }),
      ),
    ).toContain("sku MILK-1L");

    expect(
      formatActivityDetail(
        JSON.stringify({
          sku: "ATTA",
          next_sku: "ATTA-5KG",
          patch: { name: "Atta 5kg", price_paise: 25000 },
          source: "catalogue_ai",
        }),
      ),
    ).toMatch(/changed name=Atta 5kg/);

    expect(
      formatActivityDetail(
        JSON.stringify({
          order_id: "22222222-2222-4222-8222-222222222222",
          email: "ada@shop.example",
          pay_method: "counter",
          sent: true,
          provider: "resend",
        }),
      ),
    ).toMatch(/ada@shop\.example/);
  });
});
