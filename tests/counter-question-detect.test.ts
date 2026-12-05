/**
 * Counter read-only questions: rule detection in the 11 chat languages (Latin and native script),
 * negatives that must stay orders, mixed messages, template completeness and the model classifier.
 * No database: the chat model is mocked.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { chat } = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock("../lib/sie", async () => {
  const actual = await vi.importActual<typeof import("../lib/sie")>("../lib/sie");
  return { ...actual, chat };
});

import { classifyQuestionWithModel } from "../lib/agent/question-model";
import { detectQuestion, splitMixed, type QuestionIntent } from "../lib/agent/question";
import { renderQuestionAnswer, type QuestionFacts } from "../lib/agent/question-answer";
import { templatesFor, type TemplateLanguage } from "../lib/reply-templates";
import { SieRequestError } from "../lib/sie";

const q = (intent: QuestionIntent, phrase: string | null) => ({ verdict: "question", intent, phrase });

describe("detectQuestion: stock", () => {
  const cases: Array<[string, string]> = [
    ["bread hai kya?", "bread"],
    ["maggi hai?", "maggi"],
    ["is dove soap available", "dove soap"],
    ["do you have maggi", "maggi"],
    ["maggi in stock?", "maggi"],
    ["atta milega?", "atta"],
    ["दूध है क्या?", "दूध"],
    ["मैगी उपलब्ध है", "मैगी"],
    ["ಮ್ಯಾಗಿ ಇದೆಯಾ?", "ಮ್ಯಾಗಿ"],
    ["ಹಾಲು ಇದೆಯೇ", "ಹಾಲು"],
    ["maggi ide ya?", "maggi"],
    ["maggi ide?", "maggi"],
    ["பால் இருக்கா?", "பால்"],
    ["பால் இருக்கிறதா", "பால்"],
    ["paal irukka?", "paal"],
    ["పాలు ఉన్నాయా?", "పాలు"],
    ["paalu unnaya?", "paalu"],
    ["പാൽ ഉണ്ടോ?", "പാൽ"],
    ["paal undo?", "paal"],
    ["Maggi hai kya bhaiya", "maggi"],
  ];
  for (const [text, phrase] of cases) {
    it(`${text} -> stock ${phrase}`, () => expect(detectQuestion(text)).toEqual(q("stock", phrase)));
  }
});

describe("detectQuestion: price", () => {
  const cases: Array<[string, string]> = [
    ["maggi kitne ka hai?", "maggi"],
    ["atta ka rate", "atta"],
    ["how much is lux", "lux"],
    ["dove soap price", "dove soap"],
    ["मैगी कितने का है", "मैगी"],
    ["ಮ್ಯಾಗಿ ಎಷ್ಟು", "ಮ್ಯಾಗಿ"],
    ["maggi eshtu", "maggi"],
    ["மேகி எவ்வளவு", "மேகி"],
    ["maggi evvalavu", "maggi"],
    ["மேகி எத்தனை ரூபாய்", "மேகி"],
    ["మ్యాగి ఎంత", "మ్యాగి"],
    ["maggi enta", "maggi"],
    ["മാഗി എത്ര", "മാഗി"],
    ["maggi ethra", "maggi"],
    ["maggi vila", "maggi"],
    ["மேகி விலை", "மேகி"],
  ];
  for (const [text, phrase] of cases) {
    it(`${text} -> price ${phrase}`, () => expect(detectQuestion(text)).toEqual(q("price", phrase)));
  }
});

describe("detectQuestion: order status, bill total, shop hours", () => {
  const status = [
    "mera order kahan hai?", "order status", "order kab aayega", "where is my order", "मेरा ऑर्डर कहाँ है", "ನನ್ನ ಆರ್ಡರ್ ಎಲ್ಲಿ",
    "என் ஆர்டர் எங்கே", "నా ఆర్డర్ ఎక్కడ", "എന്റെ ഓർഡർ എവിടെ", "my order status",
  ];
  for (const text of status) it(`${text} -> order_status`, () => expect(detectQuestion(text)).toEqual(q("order_status", null)));
  const bill = ["bill kitna hua?", "total kitna", "how much is my bill", "bill kitna", "बिल कितना हुआ", "ಬಿಲ್ ಎಷ್ಟು", "bill ethra"];
  for (const text of bill) it(`${text} -> bill_total`, () => expect(detectQuestion(text)).toEqual(q("bill_total", null)));
  const hours = ["kab tak khula hai", "timing", "open till", "shop hours", "कब तक खुला है", "ದುಕಾನ್ ಸಮಯ", "கடை நேரம்", "దుకాణం సమయం", "കട സമയം", "dukan ka time"];
  for (const text of hours) it(`${text} -> shop_hours`, () => expect(detectQuestion(text)).toEqual(q("shop_hours", null)));
});

describe("detectQuestion: never a question", () => {
  const orders = [
    "2 maggi", "maggi chahiye", "2 maggi hai?", "atta", "milk", "haan", "no", "bill", "nahi bas", "ho gaya", "that's all",
    "payment kar diya", "paid", "maggi hata do", "2 kar do", "make it 2", "ek aur", "dove ka doosra naam sabun", "maggi?", "atta?",
    "1 bread aur 1 atta", "2 maggi aur 1 milk", "mujhe do maggi chahiye", "bhai atta bhej do aur chini bhi chahiye",
    "please send me two maggi", "I want the atta and also milk", "ಎರಡು ಮ್ಯಾಗಿ ಬೇಕು", "ಒಂದು ಆಟಾ ಮತ್ತು ಹಾಲು", "eradu maggi beku",
    "मुझे दो मैगी चाहिए", "आटा और चीनी भेज दो", "बस", "nange ondu atta beku matte sakkare", "ಸಾಕು", "இரண்டு மேகி வேண்டும்", "రెండు మ్యాగి కావాలి",
    "രണ്ട് മാഗി വേണം", "rendu maggi oru paal venum", "bill madi", "UPI",
  ];
  for (const text of orders) it(`${text} -> order`, () => expect(detectQuestion(text)).toEqual({ verdict: "order" }));

  it("a mixed order and question is an order for detectQuestion (splitMixed separates it)", () => {
    expect(detectQuestion("2 maggi aur dove hai kya?")).toEqual({ verdict: "order" });
  });
});

describe("detectQuestion: maybe", () => {
  for (const text of ["kya aap delivery karte ho", "price?", "what is the offer today", "ye kya hai?"]) {
    it(`${text} -> maybe`, () => expect(detectQuestion(text).verdict).toBe("maybe"));
  }
});

describe("splitMixed", () => {
  it("takes the question out of the order", () => {
    expect(splitMixed("2 maggi aur dove hai kya?")).toEqual({
      orderText: "2 maggi",
      questions: [{ intent: "stock", phrase: "dove", fragment: "dove hai kya?" }],
    });
  });
  it("leaves a plain order alone", () => {
    expect(splitMixed("2 maggi aur 1 milk")).toEqual({ orderText: "2 maggi, 1 milk", questions: [] });
  });
  it("a pure question has no order text", () => {
    const out = splitMixed("atta ka rate");
    expect(out.orderText).toBe("");
    expect(out.questions).toEqual([{ intent: "price", phrase: "atta", fragment: "atta ka rate" }]);
  });
});

describe("question templates", () => {
  const LANGUAGES: TemplateLanguage[] = ["en", "hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"];
  const SCRIPT: Partial<Record<TemplateLanguage, RegExp>> = {
    hi: /[\u0900-\u097f]/,
    kn: /[\u0c80-\u0cff]/,
    ta: /[\u0b80-\u0bff]/,
    te: /[\u0c00-\u0c7f]/,
    ml: /[\u0d00-\u0d7f]/,
  };
  const facts: QuestionFacts[] = [
    { kind: "stock", product: { sku: "A", name: "Maggi", pricePaise: 4800, onHand: 5, unit: "box" }, state: "in", substitutes: [], offerAdd: true },
    { kind: "stock", product: { sku: "A", name: "Maggi", pricePaise: 4800, onHand: 0, unit: "box" }, state: "out", substitutes: ["Yippee"], offerAdd: false },
    { kind: "stock_options", options: [{ name: "Atta A", pricePaise: 100, onHand: 1 }] },
    { kind: "price_options", options: [{ name: "Atta A", pricePaise: 100, onHand: 1 }] },
    { kind: "price", product: { sku: "A", name: "Maggi", pricePaise: 4800, onHand: 5, unit: "box" } },
    { kind: "not_found", phrase: "xyz" },
    { kind: "no_order" },
    { kind: "hours", hours: "9 to 9" },
    { kind: "hours", hours: null },
    ...(["open", "bill", "held", "upi", "confirmed", "paid", "rejected", "cancelled"] as const).map(
      (status): QuestionFacts => ({ kind: "order", status, totalPaise: 12300, itemCount: 2, lines: [] }),
    ),
  ];

  it("every language renders every fact with the numbers and no em dash", () => {
    for (const language of LANGUAGES) {
      const t = templatesFor(language);
      for (const key of ["qStockIn", "qStockOut", "qNotFound", "qPrice", "qOptions", "qOfferAdd", "qOrderStatus", "qNoOrder", "qHours", "qHoursUnknown"] as const) {
        expect(t[key], `${language}.${key}`).toBeTruthy();
      }
      for (const fact of facts) {
        const text = renderQuestionAnswer(language, fact);
        expect(text.length, `${language} ${fact.kind}`).toBeGreaterThan(5);
        expect(text).not.toMatch(/\u2014|undefined/);
        if (fact.kind === "order") expect(text).toMatch(fact.status === "rejected" ? /./ : /123\.00/);
        if (fact.kind === "price") expect(text).toContain("48.00");
        if (fact.kind === "hours" && fact.hours) expect(text).toContain("9 to 9");
      }
      const script = SCRIPT[language];
      if (script) {
        expect(t.qStockIn("Maggi", "5", "₹1.00")).toMatch(script);
        expect(t.qNoOrder).toMatch(script);
        expect(t.qHoursUnknown).toMatch(script);
        expect(t.qOfferAdd).toMatch(script);
        expect(t.qOrderStatus("paid", "₹1.00")).toMatch(script);
      }
    }
  });

  it("the source file keeps each Latin-script table free of native script in the new keys", () => {
    for (const language of ["hinglish", "kanglish", "tanglish", "telgish", "malayalish"] as const) {
      const t = templatesFor(language);
      const text = [t.qStockIn("M", "1", "p"), t.qStockOut("M", ["N"]), t.qNoOrder, t.qHoursUnknown, t.qOfferAdd, t.qOrderStatus("open", "t")].join(" ");
      expect(text).not.toMatch(/[\u0900-\u0dff]/);
    }
    expect(readFileSync(path.join(process.cwd(), "lib/reply-templates.ts"), "utf8").includes("qHoursUnknown")).toBe(true);
  });
});

describe("classifyQuestionWithModel", () => {
  beforeEach(() => {
    chat.mockClear();
  });
  const reply = (content: string) => chat.mockResolvedValue({ content, finishReason: "stop", toolCalls: [], message: {}, raw: {} });

  it("returns a stock question with the typed phrase", async () => {
    reply(JSON.stringify({ intent: "stock", product_phrase: "dove wala sabun" }));
    expect(await classifyQuestionWithModel("woh dove wala sabun mil sakta hai kya")).toEqual({
      verdict: "question",
      intent: "stock",
      phrase: "dove wala sabun",
    });
    const body = chat.mock.calls[0]![0];
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.tools).toBeUndefined();
  });
  it("shop_hours needs no phrase", async () => {
    reply(JSON.stringify({ intent: "shop_hours", product_phrase: null }));
    expect(await classifyQuestionWithModel("aaj dukaan khuli hai")).toEqual({ verdict: "question", intent: "shop_hours", phrase: null });
  });
  it("other, order and missing phrase fall back to order", async () => {
    for (const body of [{ intent: "other", product_phrase: null }, { intent: "order", product_phrase: "maggi" }, { intent: "stock", product_phrase: null }, { intent: "price", product_phrase: "SKU12345" }, { intent: "bogus", product_phrase: "x" }]) {
      reply(JSON.stringify(body));
      expect(await classifyQuestionWithModel("something")).toEqual({ verdict: "order" });
    }
  });
  it("a 503 outage returns order", async () => {
    chat.mockImplementation(() => {
      throw new SieRequestError("down", 503);
    });
    expect(await classifyQuestionWithModel("kuch bhi kya")).toEqual({ verdict: "order" });
  });
  it("malformed JSON returns order", async () => {
    reply("not json {");
    expect(await classifyQuestionWithModel("kuch bhi kya")).toEqual({ verdict: "order" });
  });
  it("is never called for question or order verdicts (callers gate on maybe)", async () => {
    const gate = async (text: string) => {
      const verdict = detectQuestion(text);
      return verdict.verdict === "maybe" ? classifyQuestionWithModel(text) : verdict;
    };
    reply(JSON.stringify({ intent: "stock", product_phrase: "x" }));
    await gate("maggi hai kya?");
    await gate("2 maggi");
    await gate("atta ka rate");
    expect(chat).not.toHaveBeenCalled();
    await gate("kya aap delivery karte ho");
    expect(chat).toHaveBeenCalledTimes(1);
  });
});
