/**
 * Counter udhaar balance question: a signed-in customer sees their own balance only, a guest gets a login
 * prompt, every language has copy (non-English copy NEEDS NATIVE-SPEAKER REVIEW), and unrelated questions
 * and orders are unaffected. PGlite harness, SIE mocked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, sql, startChat, SHOP_ID } from "./helpers/transcript";
import { renderQuestionAnswer, answerQuestion, type AnswerInput } from "../lib/agent/question-answer";
import { detectQuestion, splitMixed } from "../lib/agent/question";
import { templatesFor, type TemplateLanguage } from "../lib/reply-templates";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

async function orders() {
  return (await import("../lib/orders")) as unknown as { handleInbound: Parameters<typeof startChat>[0] };
}

const seen: string[] = [];
const query: AnswerInput["query"] = async (text, params) => {
  seen.push(text);
  expect(text.trim().toUpperCase()).toMatch(/^SELECT/);
  return sql(text, params as unknown[]);
};

async function credit(customerId: string, paise: number, kind: "credit" | "payment" = "credit"): Promise<void> {
  await sql(
    `INSERT INTO customer_ledger (shop_id, customer_id, kind, sign, amount_paise, created_by)
     VALUES ($1, $2, $3, $4, $5, 'owner')`,
    [SHOP_ID, customerId, kind, kind === "credit" ? 1 : -1, paise],
  );
}

beforeEach(async () => {
  await resetOrders();
  seen.length = 0;
});

describe("detectQuestion: udhaar balance", () => {
  const yes = [
    "mera udhaar kitna hai",
    "mera udhaar kitna hai?",
    "udhaar kitna baaki hai",
    "my balance",
    "my udhaar balance?",
    "what is my balance",
    "khata",
    "mera khata dikhao",
    "how much udhaar do I have",
    "kitna dena hai?",
    "मेरा उधार कितना है",
    "मेरा खाता",
    "ನನ್ನ ಉದ್ದಾರ್ ಎಷ್ಟು",
    "என் கணக்கு எவ்வளவு",
    "నా ఖాతా ఎంత",
    "എന്റെ കണക്ക് എത്ര",
    "ramesh ka udhaar kitna hai",
  ];
  for (const text of yes) {
    it(`question: ${text}`, () => {
      expect(detectQuestion(text)).toEqual({ verdict: "question", intent: "udhaar_balance", phrase: null });
    });
  }

  const no = [
    "2 atta udhaar mein",
    "udhaar pe 2 maggi de do",
    "ek maggi udhaar chahiye",
    "atta udhaar mein milega?",
    "baaki saman kal dena",
    "baaki order bhej do",
    "2 maggi",
    "maggi hai kya?",
    "atta ka rate",
    "mera order kahan hai?",
    "bill kitna hua?",
    "dukaan kab tak khula hai?",
    "haan",
    "cash",
    "paid",
  ];
  for (const text of no) {
    it(`not a balance question: ${text}`, () => {
      const verdict = detectQuestion(text);
      expect(verdict.verdict === "question" && verdict.intent === "udhaar_balance", text).toBe(false);
    });
  }

  it("existing intents keep their meaning", () => {
    expect(detectQuestion("maggi hai kya?")).toMatchObject({ verdict: "question", intent: "stock", phrase: "maggi" });
    expect(detectQuestion("atta ka rate")).toMatchObject({ intent: "price", phrase: "atta" });
    expect(detectQuestion("mera order kahan hai?")).toMatchObject({ intent: "order_status" });
    expect(detectQuestion("bill kitna hua?")).toMatchObject({ intent: "bill_total" });
  });

  it("splits a balance question out of a mixed message", () => {
    const out = splitMixed("2 maggi aur mera udhaar kitna hai");
    expect(out.questions.map((row) => row.intent)).toEqual(["udhaar_balance"]);
    expect(out.orderText).toBe("2 maggi");
  });
});

describe("answerQuestion: udhaar balance", () => {
  it("reads only the scoped customer, only with SELECT", async () => {
    const a = await startChat((await orders()).handleInbound, { name: "Asha" });
    const b = await startChat((await orders()).handleInbound, { name: "Bala" });
    await credit(a.scope!.customerId, 25000);
    await credit(b.scope!.customerId, 99900);
    const facts = await answerQuestion({ shopId: SHOP_ID, intent: "udhaar_balance", phrase: "bala", language: "hinglish", scope: { customerId: a.scope!.customerId }, query });
    expect(facts).toEqual({ kind: "udhaar", balancePaise: 25000 });
    expect(seen.length).toBeGreaterThan(0);
  });

  it("no scope or a bad id reads nothing", async () => {
    for (const scope of [{}, { customerId: null }, { customerId: "not-a-uuid" }, { orderId: "11111111-1111-4111-8111-111111111111" }]) {
      const facts = await answerQuestion({ shopId: SHOP_ID, intent: "udhaar_balance", phrase: null, language: "en", scope, query });
      expect(facts).toEqual({ kind: "udhaar_login" });
    }
    expect(seen).toEqual([]);
  });

  it("includes merged customers and nets payments", async () => {
    const a = await startChat((await orders()).handleInbound, { name: "Asha" });
    const dup = await startChat((await orders()).handleInbound, { name: "Asha dup" });
    await credit(a.scope!.customerId, 50000);
    await credit(dup.scope!.customerId, 10000);
    await credit(a.scope!.customerId, 20000, "payment");
    await sql(`UPDATE customers SET merged_into = $2 WHERE id = $1`, [dup.scope!.customerId, a.scope!.customerId]);
    const ask = (customerId: string) =>
      answerQuestion({ shopId: SHOP_ID, intent: "udhaar_balance", phrase: null, language: "en", scope: { customerId }, query });
    expect(await ask(a.scope!.customerId)).toEqual({ kind: "udhaar", balancePaise: 40000 });
    // Signing in as the merged duplicate shows the kept customer's combined balance.
    expect(await ask(dup.scope!.customerId)).toEqual({ kind: "udhaar", balancePaise: 40000 });
  });
});

describe("counter chat: udhaar balance", () => {
  it("signed-in customer gets their own balance, even when naming another customer", async () => {
    const { handleInbound } = await orders();
    const a = await startChat(handleInbound, { name: "Asha" });
    const b = await startChat(handleInbound, { name: "Bala" });
    await credit(a.scope!.customerId, 25000);
    await credit(b.scope!.customerId, 99900);
    const t = templatesFor("hinglish");
    const own = await a.say("mera udhaar kitna hai?", { fresh: true });
    expect(own.reply).toBe(t.qUdhaar("₹250.00"));
    const named = await a.say("Bala ka udhaar kitna hai?", { fresh: true });
    expect(named.reply).toBe(t.qUdhaar("₹250.00"));
    expect(named.reply).not.toContain("999");
    const other = await b.say("my balance", { fresh: true });
    expect(other.reply).toContain("999.00");
    expect(other.reply).not.toContain("250");
  });

  it("zero balance says nothing is due", async () => {
    const { handleInbound } = await orders();
    const a = await startChat(handleInbound, { name: "Asha" });
    const reply = await a.say("khata", { fresh: true });
    expect(reply.reply).toBe(templatesFor("hinglish").qUdhaarClear);
  });

  it("is read-only: no order, no ledger change", async () => {
    const { handleInbound } = await orders();
    const a = await startChat(handleInbound, { name: "Asha" });
    await credit(a.scope!.customerId, 25000);
    const before = await sql(`SELECT count(*)::int AS n FROM customer_ledger`);
    const orderCount = await sql(`SELECT count(*)::int AS n FROM orders`);
    await a.say("mera udhaar kitna hai?", { fresh: true });
    expect(await sql(`SELECT count(*)::int AS n FROM customer_ledger`)).toEqual(before);
    expect(await sql(`SELECT count(*)::int AS n FROM orders`)).toEqual(orderCount);
  });

  it("a guest gets the login prompt and no balance (the chat itself needs a thread, so this is the answer layer)", async () => {
    const { handleInbound } = await orders();
    const a = await startChat(handleInbound, { name: "Asha" });
    await credit(a.scope!.customerId, 25000);
    const facts = await answerQuestion({ shopId: SHOP_ID, intent: "udhaar_balance", phrase: "asha", language: "hinglish", scope: { customerId: null }, query });
    expect(facts).toEqual({ kind: "udhaar_login" });
    const text = renderQuestionAnswer("hinglish", facts);
    expect(text).toBe(templatesFor("hinglish").qUdhaarLogin);
    expect(text).not.toMatch(/\d/);
  });

  it("the shop setting does not gate or leak: answer is the same off and on", async () => {
    const { handleInbound } = await orders();
    const a = await startChat(handleInbound, { name: "Asha" });
    await credit(a.scope!.customerId, 25000);
    const off = await a.say("mera udhaar kitna hai?", { fresh: true });
    await sql(`UPDATE shops SET udhaar_customer_enabled = true WHERE id = $1`, [SHOP_ID]);
    const on = await a.say("mera udhaar kitna hai?", { fresh: true });
    expect(on.reply).toBe(off.reply);
    await sql(`UPDATE shops SET udhaar_customer_enabled = false WHERE id = $1`, [SHOP_ID]);
  });

  it("unrelated questions and orders are unaffected", async () => {
    const { handleInbound } = await orders();
    const a = await startChat(handleInbound, { name: "Asha" });
    await credit(a.scope!.customerId, 25000);
    const stock = await a.say("maggi hai kya?", { fresh: true });
    expect(stock.reply).not.toContain("250.00");
    const order = await a.say("2 colgate", { fresh: true });
    expect(order.cart.length).toBeGreaterThan(0);
  });
});

describe("udhaar templates in 11 languages", () => {
  const LANGUAGES: TemplateLanguage[] = ["en", "hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"];
  const SCRIPT: Partial<Record<TemplateLanguage, RegExp>> = {
    hi: /[\u0900-\u097f]/,
    kn: /[\u0c80-\u0cff]/,
    ta: /[\u0b80-\u0bff]/,
    te: /[\u0c00-\u0c7f]/,
    ml: /[\u0d00-\u0d7f]/,
  };

  it("every language renders balance, clear and login with the amount and no em dash", () => {
    for (const language of LANGUAGES) {
      const owing = renderQuestionAnswer(language, { kind: "udhaar", balancePaise: 123450 });
      const clear = renderQuestionAnswer(language, { kind: "udhaar", balancePaise: 0 });
      const login = renderQuestionAnswer(language, { kind: "udhaar_login" });
      expect(owing, language).toContain("1234.50");
      for (const text of [owing, clear, login]) {
        expect(text.length, language).toBeGreaterThan(5);
        expect(text).not.toMatch(/\u2014|undefined/);
        if (SCRIPT[language]) expect(text).toMatch(SCRIPT[language]!);
      }
      expect(clear).not.toMatch(/\d/);
      expect(login).not.toMatch(/\d/);
    }
  });
});
