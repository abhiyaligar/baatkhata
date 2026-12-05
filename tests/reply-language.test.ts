import { describe, expect, it } from "vitest";
import { fallbackBody, languageMatches, proseAgrees, type ReplyFacts, type ReplyPurpose } from "../lib/agent/reply";
import { detectMessageLanguage, resolveReplyLanguage } from "../lib/reply-language";
import { templatesFor } from "../lib/reply-templates";

function lang(text: string) {
  return detectMessageLanguage(text).language;
}

describe("detectMessageLanguage", () => {
  it("detects each language", () => {
    expect(lang("Onda Parle - G")).toBe("kanglish");
    expect(lang("ಒಂದು ಪಾರ್ಲೆ ಜಿ ಬೇಕು")).toBe("kn");
    expect(lang("एक पारले जी चाहिए")).toBe("hi");
    expect(lang("ek Parle-G chahiye aur doodh")).toBe("hinglish");
    expect(lang("please send 2 packets of Parle-G with the milk")).toBe("en");
  });

  it("is not decided by digits, product names or bare no/ok/bill", () => {
    for (const text of ["2", "Parle-G 2", "no", "ok", "bill", "No bill"]) {
      expect(detectMessageLanguage(text)).toEqual({ language: null, confident: false });
    }
  });
});

describe("resolveReplyLanguage", () => {
  it("uses the latest confident message", () => {
    expect(resolveReplyLanguage({ latest: "Onda Parle - G", recent: ["ek maggi chahiye"], saved: "hi" })).toBe("kanglish");
  });

  it("falls back to the most recent confident turn, then saved, then Hinglish", () => {
    expect(resolveReplyLanguage({ latest: "bill", recent: ["2", "Onda Parle - G", "please send milk"], saved: "hi" })).toBe("kanglish");
    expect(resolveReplyLanguage({ latest: "ok", recent: ["Parle-G"], saved: "kn" })).toBe("kn");
    expect(resolveReplyLanguage({ latest: "ok" })).toBe("hinglish");
  });
});

const LANGUAGES = ["en", "hinglish", "hi", "kn", "kanglish"] as const;
const PURPOSES: ReplyPurpose[] = [
  "needs_name",
  "ask_list",
  "ask_qty",
  "ask_rename",
  "ask_which",
  "unreadable",
  "rejected_stock",
  "confirm_upi",
  "confirm_counter",
  "ask_anything_else",
  "payment_choice",
];

function factsFor(language: (typeof LANGUAGES)[number], purpose: ReplyPurpose): ReplyFacts {
  const lines: ReplyFacts["lines"] =
    purpose === "rejected_stock"
      ? [{ rawPhrase: "parle", sku: "P", name: "Parle-G", qty: 2, fulfilledQty: 0, pricePaise: 500, lineTotalPaise: 0, decision: "hold", substitutes: ["Hide & Seek"] }]
      : [
          { rawPhrase: "parle", sku: "P", name: "Parle-G", qty: 1, fulfilledQty: 1, pricePaise: 500, lineTotalPaise: 500, decision: "accept" },
          { rawPhrase: "maggi", sku: "M", name: "Maggi", qty: 5, fulfilledQty: 3, pricePaise: 1200, lineTotalPaise: 3600, decision: "part_fill" },
        ];
  const total = purpose === "rejected_stock" ? 0 : 4100;
  return {
    language,
    purpose,
    lines: ["ask_list", "needs_name", "ask_qty", "ask_rename", "ask_which", "unreadable"].includes(purpose) ? [] : lines,
    totalPaise: ["ask_list", "needs_name", "ask_qty", "ask_rename", "ask_which", "unreadable"].includes(purpose) ? 0 : total,
    upiLink: "upi://pay?pa=shop@upi",
    ask: { phrase: "atta", options: ["Aashirvaad", "Pillsbury"] },
    catalogueHints: ["Atta 5kg"],
  };
}

describe("fallbackBody per language", () => {
  for (const language of LANGUAGES) {
    for (const purpose of PURPOSES) {
      it(`${language} ${purpose} passes proseAgrees and language check`, () => {
        const facts = factsFor(language, purpose);
        const body = fallbackBody(facts);
        expect(proseAgrees(body, facts)).toEqual({ ok: true, reason: "ok" });
        if (purpose !== "needs_name") expect(languageMatches(body, language)).toBe(true);
      });
    }
  }

  it("answers 'Onda Parle - G' in Kanglish with no Hinglish", () => {
    const facts: ReplyFacts = {
      language: resolveReplyLanguage({ latest: "Onda Parle - G", saved: "hinglish" }),
      purpose: "ask_anything_else",
      totalPaise: 0,
      lines: [{ rawPhrase: "Parle - G", sku: "P", name: "Parle-G", qty: 1, fulfilledQty: 1, pricePaise: 500, lineTotalPaise: 500, decision: "accept" }],
    };
    const body = fallbackBody(facts);
    expect(facts.language).toBe("kanglish");
    expect(body).toBe("Sari — 1 Parle-G. Innu enadru beku, athava bill madana?");
    expect(body).not.toMatch(/Aur kuch|Theek hai/);
  });

  it("keeps Hinglish and Hindi wording for existing customers", () => {
    expect(fallbackBody(factsFor("hinglish", "ask_anything_else"))).toContain("Aur kuch chahiye, ya bill banaun?");
    expect(fallbackBody(factsFor("hi", "ask_anything_else"))).toContain("और कुछ चाहिए");
  });

  it("writes Kannada script for a Kannada customer", () => {
    const body = fallbackBody(factsFor("kn", "ask_anything_else"));
    expect(body).toMatch(/\p{Script=Kannada}/u);
    expect(body).not.toMatch(/Aur kuch|Theek hai/);
    expect(templatesFor("kn").addMore).toMatch(/\p{Script=Kannada}/u);
  });

  it("answers English customers in English", () => {
    const body = fallbackBody(factsFor("en", "ask_anything_else"));
    expect(body).toContain("Anything else");
    expect(body).not.toMatch(/Aur kuch|Theek hai/);
  });
});

describe("weak Kanglish markers", () => {
  it("one ambiguous word does not flip the language", () => {
    expect(lang("add Sari silk please")).toBe("en");
    expect(lang("kodi vada pav chahiye")).not.toBe("kanglish");
  });
  it("one strong or two weak words still detect Kanglish", () => {
    expect(lang("onda parle-g")).toBe("kanglish");
    expect(lang("sari madi")).toBe("kanglish");
  });
});

describe("languageMatches prose guard", () => {
  it("accepts English for en and rejects Kannada script", () => {
    expect(languageMatches("Anything else?", "en")).toBe(true);
    expect(languageMatches("ಇನ್ನೇನು ಬೇಕು?", "en")).toBe(false);
    expect(languageMatches("ಇನ್ನೇನು ಬೇಕು?", "kn")).toBe(true);
  });
  it("accepts Hinglish-looking prose for en but not Hinglish for kn", () => {
    expect(languageMatches("Aur kuch chahiye?", "en")).toBe(true);
    expect(languageMatches("Aur kuch chahiye?", "kn")).toBe(false);
  });
});

describe("question markers decide the reply language", () => {
  const cases: Array<[string, string]> = [
    ["maggi ide na?", "kanglish"],
    ["maggi ideya?", "kanglish"],
    ["maggi idya", "kanglish"],
    ["lux soap evvalavu?", "tanglish"],
    ["maggi evlo", "tanglish"],
    ["maggi irukka?", "tanglish"],
    ["maggi iruka", "tanglish"],
    ["maggi unnaya?", "telgish"],
    ["maggi unda?", "telgish"],
    ["lux soap entha?", "telgish"],
    ["lux soap enta", "telgish"],
    ["maggi undo?", "malayalish"],
    ["lux soap ethra?", "malayalish"],
  ];
  for (const [text, language] of cases) {
    it(`${text} -> ${language}`, async () => {
      const { detectMessageLanguage } = await import("../lib/reply-language");
      expect(detectMessageLanguage(text)).toEqual({ language, confident: true });
    });
  }
  it("bare ide without a question mark, and bare yes/no/ok, stay neutral", async () => {
    const { detectMessageLanguage } = await import("../lib/reply-language");
    expect(detectMessageLanguage("maggi ide").confident).toBe(false);
    for (const word of ["yes", "no", "ok", "haan"]) expect(detectMessageLanguage(word).confident).toBe(false);
  });
});
