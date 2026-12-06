/**
 * Customer-side udhaar: balance question in all 11 languages (detection), balance + recent entries + UPI pay
 * link on web, Telegram and WhatsApp scopes, guest privacy, placeholder UPI ID, and "I paid" notifying the
 * owner without touching the ledger or creating an order. PGlite harness, SIE mocked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, sql, startChat, SHOP_ID } from "./helpers/transcript";
import { detectQuestion } from "../lib/agent/question";
import { detectUdhaarPaidClaim } from "../lib/customer-udhaar";
import { templatesFor } from "../lib/reply-templates";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

type Inbound = Parameters<typeof startChat>[0];
async function handleInbound(): Promise<Inbound> {
  return ((await import("../lib/orders")) as unknown as { handleInbound: Inbound }).handleInbound;
}

async function ledger(customerId: string, paise: number, kind: "credit" | "payment" = "credit"): Promise<void> {
  await sql(
    `INSERT INTO customer_ledger (shop_id, customer_id, kind, sign, amount_paise, created_by)
     VALUES ($1, $2, $3, $4, $5, 'owner')`,
    [SHOP_ID, customerId, kind, kind === "credit" ? 1 : -1, paise],
  );
}

async function setVpa(vpa: string): Promise<void> {
  await sql(`UPDATE shops SET upi_vpa = $2 WHERE id = $1`, [SHOP_ID, vpa]);
}

beforeEach(async () => {
  await resetOrders();
  await setVpa("ramesh@okaxis");
});

const BALANCE_BY_LANGUAGE: Record<string, string[]> = {
  en: ["how much do I owe", "how much do I owe?", "what is my balance", "my udhaar balance"],
  hinglish: ["mera udhaar kitna hai", "mera khata dikhao", "kitna dena hai?"],
  hi: ["मेरा उधार कितना है", "मेरा खाता"],
  kn: ["ನನ್ನ ಉದ್ದಾರ್ ಎಷ್ಟು", "ನನ್ನ ಬಾಕಿ ಎಷ್ಟು"],
  kanglish: ["nanna baaki eshtu", "nanna udhaar eshtu ide"],
  ta: ["என் கணக்கு எவ்வளவு", "என் பாக்கி எவ்வளவு"],
  tanglish: ["en kadan evvalavu", "enaku baaki evlo"],
  te: ["నా ఖాతా ఎంత", "నా బాకీ ఎంత"],
  telgish: ["naa baaki entha", "naaku baaki entha undi"],
  ml: ["എന്റെ കണക്ക് എത്ര", "എന്റെ ബാക്കി എത്ര"],
  malayalish: ["ente baaki ethra", "ente kadam ethra"],
};

describe("balance question detection in 11 languages", () => {
  for (const [language, phrases] of Object.entries(BALANCE_BY_LANGUAGE)) {
    for (const phrase of phrases) {
      it(`${language}: ${phrase}`, () => {
        expect(detectQuestion(phrase)).toMatchObject({ verdict: "question", intent: "udhaar_balance" });
      });
    }
  }
  it("covers all eleven languages", () => {
    expect(Object.keys(BALANCE_BY_LANGUAGE)).toHaveLength(11);
  });
  it("an order that mentions owing stays an order", () => {
    expect(detectQuestion("I owe 2 maggi").verdict).not.toBe("question");
  });
});

const PAID_BY_LANGUAGE: Record<string, string> = {
  en: "I paid my udhaar 500",
  hinglish: "maine udhaar chuka diya 500",
  hi: "मैंने अपना उधार चुका दिया",
  kn: "ನನ್ನ ಉದ್ದಾರ್ ಕಟ್ಟಿದ್ದೇನೆ",
  kanglish: "nanna udhaar kattide 500",
  ta: "என் கடன் கட்டிவிட்டேன்",
  tanglish: "en kadan kattitten",
  te: "నా అప్పు చెల్లించాను",
  telgish: "naa baaki chellinchanu",
  ml: "എന്റെ കടം അടച്ചു",
  malayalish: "ente baaki adachu",
};

describe("udhaar paid claim detection in 11 languages", () => {
  for (const [language, phrase] of Object.entries(PAID_BY_LANGUAGE)) {
    it(`${language}: ${phrase}`, () => {
      expect(detectUdhaarPaidClaim(phrase)).not.toBeNull();
    });
  }
  it("reads the amount", () => {
    expect(detectUdhaarPaidClaim("I paid my udhaar 500")).toEqual({ amountPaise: 50000 });
    expect(detectUdhaarPaidClaim("maine udhaar chuka diya Rs 250.50")).toEqual({ amountPaise: 25050 });
    expect(detectUdhaarPaidClaim("maine udhaar chuka diya")).toEqual({ amountPaise: null });
  });
  it("is not a claim without a ledger word, or when it is a question or refusal", () => {
    for (const text of ["paid", "payment kar diya", "UPI kar diya", "mera udhaar kitna hai", "udhaar nahi diya", "did I pay my udhaar?", "2 maggi udhaar mein", ""]) {
      expect(detectUdhaarPaidClaim(text), text).toBeNull();
    }
  });
});

describe("balance reply: balance, recent entries and pay link", () => {
  it("web customer gets balance, entries and a UPI link for the balance", async () => {
    const send = await handleInbound();
    const a = await startChat(send, { name: "Asha" });
    await ledger(a.scope!.customerId, 30000);
    await ledger(a.scope!.customerId, 10000, "payment");
    const turn = await a.say("mera udhaar kitna hai?", { fresh: true });
    const t = templatesFor("hinglish");
    expect(turn.reply).toContain(t.qUdhaar("₹200.00"));
    expect(turn.reply).toContain(t.qUdhaarRecent);
    expect(turn.reply).toContain("+₹300.00");
    expect(turn.reply).toContain("-₹100.00");
    expect(turn.reply).toContain("upi://pay?pa=ramesh@okaxis");
    expect(turn.reply).toContain("am=200");
  });

  it("shows entry dates on the India calendar, not UTC", async () => {
    const send = await handleInbound();
    const a = await startChat(send, { name: "Asha" });
    // 19:00 UTC on the 4th is 00:30 IST on the 5th.
    await sql(
      `INSERT INTO customer_ledger (shop_id, customer_id, kind, sign, amount_paise, created_by, created_at)
       VALUES ($1, $2, 'credit', 1, 30000, 'owner', '2026-05-04T19:00:00Z')`,
      [SHOP_ID, a.scope!.customerId],
    );
    const turn = await a.say("khata", { fresh: true });
    expect(turn.reply).toContain("+₹300.00 2026-05-05");
    expect(turn.reply).not.toContain("2026-05-04");
  });

  it("keeps only the last five entries and skips reversed ones", async () => {
    const send = await handleInbound();
    const a = await startChat(send, { name: "Asha" });
    for (let i = 1; i <= 7; i += 1) await ledger(a.scope!.customerId, i * 1000);
    const turn = await a.say("khata", { fresh: true });
    expect(turn.reply.split("\n").filter((line) => /^[+-]₹/.test(line))).toHaveLength(5);
  });

  it("replies in each of the 11 template languages with the link", async () => {
    const { renderQuestionAnswer } = await import("../lib/agent/question-answer");
    for (const language of ["en", "hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"] as const) {
      const text = renderQuestionAnswer(language, {
        kind: "udhaar",
        balancePaise: 20000,
        entries: [{ sign: 1, amountPaise: 20000, date: "2026-12-01" }],
        payLink: "upi://pay?pa=x@y&am=200",
      });
      expect(text, language).toContain("upi://pay?pa=x@y&am=200");
      expect(text, language).toContain("+₹200.00 2026-12-01");
      expect(text, language).not.toMatch(/\u2014|undefined/);
      const later = renderQuestionAnswer(language, { kind: "udhaar", balancePaise: 20000, entries: [], payLater: true });
      expect(later, language).toContain(templatesFor(language).qUdhaarPayLater);
    }
  });

  it("placeholder or empty UPI ID: no link, the shop will share details", async () => {
    const send = await handleInbound();
    const a = await startChat(send, { name: "Asha" });
    await ledger(a.scope!.customerId, 20000);
    for (const vpa of ["shop@upi", ""]) {
      await setVpa(vpa);
      const turn = await a.say("my balance", { fresh: true });
      expect(turn.reply).not.toContain("upi://");
      expect(turn.reply).toContain(templatesFor("en").qUdhaarPayLater);
    }
  });

  it("zero balance says nothing is due and has no link", async () => {
    const send = await handleInbound();
    const a = await startChat(send, { name: "Asha" });
    const turn = await a.say("khata", { fresh: true });
    expect(turn.reply).toBe(templatesFor("hinglish").qUdhaarClear);
  });

  for (const channel of ["telegram", "whatsapp"] as const) {
    it(`${channel} peer sees only its own balance and gets no order`, async () => {
      const send = await handleInbound();
      const a = await startChat(send, { name: "Asha" });
      const b = await startChat(send, { name: "Bala" });
      await ledger(a.scope!.customerId, 25000);
      await ledger(b.scope!.customerId, 99900);
      const result = await send({
        shopId: SHOP_ID,
        text: "how much do I owe",
        audio: null,
        image: null,
        orderId: null,
        customerId: a.scope!.customerId,
        chatThreadId: a.scope!.chatThreadId,
        source: channel,
      });
      expect(String(result.message)).toContain("250.00");
      expect(String(result.message)).not.toContain("999");
      expect(await sql(`SELECT count(*)::int AS n FROM orders`)).toEqual([{ n: 0 }]);
    });
  }
});

describe("guest privacy", () => {
  it("a guest (no customer scope) gets the login prompt only", async () => {
    const send = await handleInbound();
    const a = await startChat(send, { name: "Asha" });
    await ledger(a.scope!.customerId, 25000);
    const { answerQuestion, renderQuestionAnswer } = await import("../lib/agent/question-answer");
    const facts = await answerQuestion({
      shopId: SHOP_ID,
      intent: "udhaar_balance",
      phrase: "asha",
      language: "en",
      scope: { customerId: null },
      query: async (text, params) => sql(text, params as unknown[]),
    });
    expect(facts).toEqual({ kind: "udhaar_login" });
    expect(renderQuestionAnswer("en", facts)).not.toMatch(/\d/);
  });

  it("a guest paid claim stores nothing and shows no private data", async () => {
    const send = await handleInbound();
    const result = await send({ shopId: SHOP_ID, text: "maine udhaar chuka diya 500", audio: null, image: null, orderId: null });
    expect(String(result.message)).toBe(templatesFor("hinglish").qUdhaarLogin);
    expect(await sql(`SELECT count(*)::int AS n FROM messages WHERE audience = 'owner'`)).toEqual([{ n: 0 }]);
  });
});

describe("I paid", () => {
  it("notifies the owner, leaves the ledger and balance alone and creates no order", async () => {
    const send = await handleInbound();
    const a = await startChat(send, { name: "Asha" });
    await ledger(a.scope!.customerId, 30000);
    const before = await sql(`SELECT count(*)::int AS n, coalesce(sum(sign * amount_paise), 0)::int AS bal FROM customer_ledger`);
    const result = await send({
      shopId: SHOP_ID,
      text: "maine udhaar chuka diya 500",
      audio: null,
      image: null,
      orderId: null,
      customerId: a.scope!.customerId,
      chatThreadId: a.scope!.chatThreadId,
      source: "telegram",
    });
    expect(String(result.message)).toContain(templatesFor("hinglish").qUdhaarPaid("₹500.00"));
    expect(await sql(`SELECT count(*)::int AS n, coalesce(sum(sign * amount_paise), 0)::int AS bal FROM customer_ledger`)).toEqual(before);
    expect(await sql(`SELECT count(*)::int AS n FROM orders`)).toEqual([{ n: 0 }]);
    const owner = await sql(`SELECT body, payload FROM messages WHERE audience = 'owner'`);
    expect(owner).toHaveLength(1);
    expect(String(owner[0]!.body)).toContain("Asha");
    expect(String(owner[0]!.body)).toContain("₹500.00");
    expect(String(owner[0]!.body)).toContain("telegram");
    expect(await sql(`SELECT action FROM action_log WHERE action = 'udhaar_paid_claimed'`)).toHaveLength(1);
  });

  it("repeated claims from one customer alert the owner once", async () => {
    const send = await handleInbound();
    const a = await startChat(send, { name: "Asha" });
    for (let i = 0; i < 3; i += 1) {
      const result = await send({
        shopId: SHOP_ID, text: "maine udhaar chuka diya 500", audio: null, image: null, orderId: null,
        customerId: a.scope!.customerId, chatThreadId: a.scope!.chatThreadId,
      });
      expect(String(result.message)).toContain(templatesFor("hinglish").qUdhaarPaid("₹500.00"));
    }
    expect(await sql(`SELECT count(*)::int AS n FROM messages WHERE audience = 'owner'`)).toEqual([{ n: 1 }]);
    expect(await sql(`SELECT action FROM action_log WHERE action = 'udhaar_paid_claimed' AND detail->>'customer_id' = $1`, [a.scope!.customerId])).toHaveLength(1);
  });

  it("a bare 'paid' is still the order payment claim, not an udhaar claim", async () => {
    const send = await handleInbound();
    const a = await startChat(send, { name: "Asha" });
    await a.say("paid", { fresh: true });
    expect(await sql(`SELECT count(*)::int AS n FROM messages WHERE audience = 'owner'`)).toEqual([{ n: 0 }]);
  });
});
