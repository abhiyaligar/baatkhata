import { beforeEach, describe, expect, it, vi } from "vitest";

const { chat, encode, score } = vi.hoisted(() => ({ chat: vi.fn(), encode: vi.fn(), score: vi.fn() }));

vi.mock("../lib/sie", async () => {
  const actual = await vi.importActual<typeof import("../lib/sie")>("../lib/sie");
  return { ...actual, chat, encode, score };
});

import { extractOrder, normalizeSpokenList } from "../lib/agent/extract";
import { matchPhraseInputs } from "../lib/agent/match";
import { parseListByRules } from "../lib/agent/rule-parse";
import { detectLanguage, nativeTag } from "../lib/languages";
import { decideClarificationAction } from "../lib/orders";
import { isNonNameAnswer } from "../lib/customer-contact";
import { isDoneOrderingText, isFinishPhrase } from "../lib/payment-choice";
import { detectMessageLanguage, resolveReplyLanguage } from "../lib/reply-language";
import { isTemplateLanguage, templatesFor, type TemplateLanguage } from "../lib/reply-templates";
import { SieRequestError } from "../lib/sie";

type Row = {
  language: TemplateLanguage;
  /** Messages that must detect as this language. */
  detect: string[];
  finish: string[];
  /** Spoken count word and its digit, in front of "parle g". */
  qty: Array<[string, number]>;
};

const ROWS: Row[] = [
  {
    language: "en",
    detect: ["please send me two maggi", "I want the atta and also milk"],
    finish: ["that's all", "done", "no"],
    qty: [["two", 2], ["five", 5]],
  },
  {
    language: "hinglish",
    detect: ["mujhe do maggi chahiye", "bhai atta bhej do aur chini bhi chahiye"],
    finish: ["nahi bas", "bas itna hi", "ho gaya"],
    qty: [["ek", 1], ["teen", 3], ["paanch", 5]],
  },
  {
    language: "hi",
    detect: ["मुझे दो मैगी चाहिए", "आटा और चीनी भेज दो"],
    finish: ["बस", "नहीं बस", "हो गया"],
    qty: [["एक", 1], ["दो", 2], ["तीन", 3], ["चार", 4], ["पांच", 5]],
  },
  {
    language: "kanglish",
    detect: ["eradu maggi beku", "nange ondu atta beku matte sakkare"],
    finish: ["saaku", "bill madi", "aytu"],
    qty: [["ondu", 1], ["eradu", 2], ["mooru", 3], ["naalku", 4], ["aidu", 5]],
  },
  {
    language: "kn",
    detect: ["ಎರಡು ಮ್ಯಾಗಿ ಬೇಕು", "ಒಂದು ಆಟಾ ಮತ್ತು ಹಾಲು"],
    finish: ["ಸಾಕು", "ಬಿಲ್ ಮಾಡಿ", "ಆಯ್ತು"],
    qty: [["ಒಂದು", 1], ["ಎರಡು", 2], ["ಮೂರು", 3], ["ನಾಲ್ಕು", 4], ["ಐದು", 5]],
  },
  {
    language: "tanglish",
    detect: ["vanakkam bro", "oru colgate red venum appuram atta", "irandu maggi venumna sollunga"],
    finish: ["podhum", "mudinjathu", "bill podunga", "illai"],
    qty: [["ondru", 1], ["irandu", 2], ["moonu", 3], ["naalu", 4], ["anju", 5]],
  },
  {
    language: "ta",
    detect: ["டூத் பிரஷ்", "இரண்டு மேகி வேண்டும்"],
    finish: ["போதும்", "முடிந்தது", "பில் போடுங்க"],
    qty: [["ஒன்று", 1], ["இரண்டு", 2], ["மூன்று", 3], ["நான்கு", 4], ["ஐந்து", 5]],
  },
  {
    language: "telgish",
    detect: ["okati colgate red kavali inko atta", "rendu maggi kavali cheppandi"],
    finish: ["chalu", "saripoyindi", "bill veyyandi", "ledu"],
    qty: [["okati", 1], ["rendu", 2], ["moodu", 3], ["nalugu", 4], ["aidu", 5]],
  },
  {
    language: "te",
    detect: ["రెండు మ్యాగీ కావాలి", "ఒకటి కోల్గేట్ మరియు ఆటా"],
    finish: ["చాలు", "అయిపోయింది", "బిల్ వేయండి"],
    qty: [["ఒకటి", 1], ["రెండు", 2], ["మూడు", 3], ["నాలుగు", 4], ["ఐదు", 5]],
  },
  {
    language: "malayalish",
    detect: ["oru colgate red venam pinne atta", "randu maggi venam koode parayu"],
    finish: ["mathi", "mathiyayi", "bill cheyyu", "venda"],
    qty: [["onnu", 1], ["randu", 2], ["moonnu", 3], ["naalu", 4], ["anchu", 5]],
  },
  {
    language: "ml",
    detect: ["രണ്ട് മാഗി വേണം", "ഒരു കോൾഗേറ്റ് ഒപ്പം ആട്ട"],
    finish: ["മതി", "മതിയായി", "ബിൽ ചെയ്യൂ"],
    qty: [["ഒന്ന്", 1], ["രണ്ട്", 2], ["മൂന്ന്", 3], ["നാല്", 4], ["അഞ്ച്", 5]],
  },
];

describe.each(ROWS)("$language", (row) => {
  it.each(row.detect)("detects %s", (text) => {
    expect(detectMessageLanguage(text)).toEqual({ language: row.language, confident: true });
  });

  it("has a full, non-empty template table", () => {
    expect(isTemplateLanguage(row.language)).toBe(true);
    const t = templatesFor(row.language);
    for (const [key, value] of Object.entries(t)) {
      const sample =
        typeof value === "function"
          ? (value as (...args: never[]) => string)(...([
              ...Array(Math.max(value.length, 1)).fill("X"),
            ].map((_, i) => (key === "askListHints" || (key === "askWhich" && i === 1) || (key === "lineHold" && i === 2) || (key === "qStockOut" && i === 1) || (key === "qOptions" && i === 1) ? ["A", "B"] : key === "botCancelDone" ? 2 : key === "qOptions" && i === 0 ? "stock" : key === "qOrderStatus" && i === 0 ? "open" : "X")) as never[]))
          : value;
      expect(typeof sample, key).toBe("string");
      expect((sample as string).trim().length, key).toBeGreaterThan(0);
    }
    // Product names pass through untranslated.
    expect(t.askQty("Parle-G")).toContain("Parle-G");
    expect(t.lineAccept("2", "Maggi", "Rs 14", "Rs 28")).toContain("Maggi");
  });

  it.each(row.finish)("closes the bill with %s", (text) => {
    expect(isFinishPhrase(text)).toBe(true);
    expect(isDoneOrderingText(text)).toBe(true);
  });

  it.each(row.qty)("quantity word %s becomes %i", (word, qty) => {
    // English counts ("two") are read by the rule parser itself, not rewritten.
    if (row.language !== "en") expect(normalizeSpokenList(`${word} parle g`)).toBe(`${qty} parle g`);
    const parsed = parseListByRules(normalizeSpokenList(`${word} parle g`));
    expect(parsed.lines[0]).toMatchObject({ qty, phrase: "parle g" });
  });
});

describe("new templates", () => {
  it("Counter / UPI question reaches the payment prompt through nativeTag", () => {
    for (const language of ["ta", "tanglish", "te", "telgish", "ml", "malayalish"] as const) {
      expect(nativeTag(language).length).toBeGreaterThan(0);
    }
  });
});

describe("script detection in languages.ts", () => {
  it.each([
    ["இரண்டு மேகி வேண்டும்", "ta"],
    ["రెండు మ్యాగీ కావాలి", "te"],
    ["രണ്ട് മാഗി വേണം", "ml"],
    ["vanakkam podhum", "tanglish"],
    ["okati colgate kavali", "telgish"],
    ["oru colgate venam pinne atta", "malayalish"],
  ])("%s is %s", (text, language) => {
    expect(detectLanguage(text)).toBe(language);
  });
});

describe("reply language across turns", () => {
  it("a neutral message keeps the last confident southern language", () => {
    expect(resolveReplyLanguage({ latest: "ok", recent: ["okati colgate red kavali inko atta"] })).toBe("telgish");
    expect(resolveReplyLanguage({ latest: "2", recent: ["oru colgate red venam pinne atta"] })).toBe("malayalish");
    expect(resolveReplyLanguage({ latest: "bill", recent: ["vanakkam bro"] })).toBe("tanglish");
  });

  it("shared words alone are not confident", () => {
    expect(detectMessageLanguage("rendu maggi")).toEqual({ language: null, confident: false });
    expect(detectMessageLanguage("oru maggi")).toEqual({ language: null, confident: false });
  });

  it("a Latin switch inside a Tamil turn still wins on the newest message", () => {
    expect(resolveReplyLanguage({ latest: "okati maggi kavali", recent: ["இரண்டு மேகி வேண்டும்"] })).toBe("telgish");
  });
});

describe("finish phrases do not close on product words", () => {
  it.each(["mathi maggi", "chalu 2 maggi", "podhum atta 2", "2 mathi biscuit", "colgate red"])("%s", (text) => {
    expect(isFinishPhrase(text)).toBe(false);
    expect(isDoneOrderingText(text)).toBe(false);
  });
});

describe("bare ambiguous finish words never close or become names", () => {
  const drafts = [
    { id: "a", decision: "accept" },
    { id: "b", decision: "ask" },
  ];
  it.each(["chalu", "venda", "ledu"])("%s answering a clarification drops the line instead of closing", (text) => {
    expect(decideClarificationAction(text, drafts, "b").kind).toBe("drop");
  });

  it("a multi-word finish phrase still closes the clarified order", () => {
    expect(decideClarificationAction("bill veyyandi", drafts, "b").kind).toBe("close");
  });

  it.each(["chalu", "venda", "ledu"])("%s is never taken as a customer name", (text) => {
    expect(isNonNameAnswer(text)).toBe(true);
  });
});

describe("owner-desk strings through extraction and matching", () => {
  const catalogue = [
    { id: "p1", sku: "PARLE-G", name: "Parle-G", aliases: ["parle g", "parle"], unit: "pack", price_paise: 1000, on_hand: 9, supplier_id: null },
    { id: "p2", sku: "MAGGI-12", name: "Maggi 12 pack", aliases: ["maggi"], unit: "pack", price_paise: 14000, on_hand: 9, supplier_id: null },
    { id: "p3", sku: "COLGATE-RED", name: "Colgate Red", aliases: ["colgate red", "colgate"], unit: "pack", price_paise: 9000, on_hand: 9, supplier_id: null },
    { id: "p4", sku: "ATTA-5KG", name: "Atta 5kg", aliases: ["atta"], unit: "bag", price_paise: 25000, on_hand: 9, supplier_id: null },
    { id: "p5", sku: "TOOTHBRUSH", name: "Toothbrush", aliases: ["toothbrush", "brush"], unit: "pack", price_paise: 3000, on_hand: 9, supplier_id: null },
  ];
  const query = vi.fn(async (sql: string) => {
    if (/count\(\*\)/.test(sql)) return [{ products: 5, embedded: 5 }];
    if (/embedding <=>/.test(sql)) return [];
    return catalogue;
  });

  beforeEach(() => {
    chat.mockReset();
    encode.mockReset();
    encode.mockRejectedValue(new SieRequestError("no embeddings in test", 503));
  });

  it.each([
    ["oru colgate red venam pinne atta", [1, 1], ["COLGATE-RED", "ATTA-5KG"]],
    ["okati colgate red kavali inko atta", [1, 1], ["COLGATE-RED", "ATTA-5KG"]],
  ] as const)("%s", async (text, qtys, skus) => {
    const result = await extractOrder(text);
    expect(result.lines.map((line) => line.qty)).toEqual(qtys);
    const matches = await matchPhraseInputs(
      "s",
      result.lines.map((line) => ({ phrase: line.phrase, normalized: line.normalized })),
      query as never,
    );
    expect(matches.map((row) => row.product?.sku)).toEqual(skus);
  });

  it("'vanakkam bro' is a greeting with no order line", () => {
    expect(parseListByRules(normalizeSpokenList("vanakkam bro")).lines).toEqual([]);
  });

  it("Tamil 'டூத் பிரஷ்' reaches the matcher as the toothbrush product via the model's Latin form", async () => {
    chat.mockResolvedValue({
      content: JSON.stringify({
        customer_name: null,
        lines: [{ phrase: "டூத் பிரஷ்", gloss: "toothbrush", normalized: "toothbrush", qty: 1, unit: null }],
      }),
      finishReason: "stop",
      raw: {},
    });
    const result = await extractOrder("டூத் பிரஷ்");
    const matches = await matchPhraseInputs(
      "s",
      result.lines.map((line) => ({ phrase: line.phrase, normalized: line.normalized })),
      query as never,
    );
    expect(matches[0]!.product?.sku).toBe("TOOTHBRUSH");
  });

  it.each([
    ["Maggi", "MAGGI-12"],
    ["Parle-G", "PARLE-G"],
    ["Colgate Red", "COLGATE-RED"],
    ["Atta", "ATTA-5KG"],
  ])("model-normalised Latin '%s' picks %s for a native-script phrase", async (normalized, sku) => {
    const matches = await matchPhraseInputs("s", [{ phrase: "மேகி", normalized }], query as never);
    expect(matches[0]!.product?.sku).toBe(sku);
  });
});
