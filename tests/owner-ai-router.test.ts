import { describe, expect, it } from "vitest";
import {
  FAST_PATH_MIN_CONFIDENCE,
  classifyTier2,
  hasWhyWord,
  hasWriteVerb,
  isMultiPart,
  routeOwnerQuestion,
  type OwnerAiIntent,
  type OwnerAiPeriod,
  exactSupport,
} from "../lib/owner-ai-router";

type Row = [text: string, intent: OwnerAiIntent, period: OwnerAiPeriod | null];

// NEEDS NATIVE-SPEAKER REVIEW: non-English phrases below were written without a native reviewer.
const TIER1: Record<string, Row[]> = {
  en: [
    ["sales", "sales", "today"],
    ["How much did I sell today?", "sales", "today"],
    ["what were yesterday's sales", "sales", "yesterday"],
    ["sales this week", "sales", "7d"],
    ["sales last 30 days", "sales", "30d"],
    ["sales today vs yesterday", "compare_sales", null],
    ["profit today", "profit", "today"],
    ["profit this week", "profit", "7d"],
    ["best margin items this week", "best_margin", "7d"],
    ["low stock", "low_stock", null],
    ["stock alerts", "low_stock", null],
    ["what should I reorder", "low_stock", null],
    ["who owes me money", "udhaar", null],
    ["udhaar list", "udhaar", null],
    ["vendor dues", "vendor_dues", null],
    ["how much do I owe vendors", "vendor_dues", null],
    ["payables vs receivables", "lena_dena", null],
    ["top customers last 30 days", "top_customers", "30d"],
    ["busiest hour", "busiest_hour", "7d"],
    ["slow movers", "slow_movers", null],
    ["clearance", "clearance", null],
    ["daily brief", "daily_brief", null],
    ["how many products do I have", "sku_count", null],
    ["orders waiting for payment today", "orders_waiting", "today"],
    ["orders waiting for payment yesterday", "orders_waiting", "yesterday"],
    ["orders pending last 7 days", "orders_waiting", "7d"],
  ],
  hinglish: [
    ["aaj ki bikri", "sales", "today"],
    ["kal ka sales kitna hua", "sales", "yesterday"],
    ["is hafte ki bikri", "sales", "7d"],
    ["30 din ki bikri", "sales", "30d"],
    ["aaj ka munafa", "profit", "today"],
    ["udhaar kitna hai", "udhaar", null],
    ["vendor ko kitna dena hai", "vendor_dues", null],
    ["lena dena", "lena_dena", null],
    ["stock kam hai", "low_stock", null],
    ["kitne products hain", "sku_count", null],
    ["aaj ka hisaab", "daily_brief", null],
  ],
  hi: [
    ["आज की बिक्री", "sales", "today"],
    ["कल की बिक्री", "sales", "yesterday"],
    ["इस हफ्ते की बिक्री", "sales", "7d"],
    ["आज का मुनाफ़ा", "profit", "today"],
    ["उधार कितना है", "udhaar", null],
    ["कितने सामान हैं", "sku_count", null],
  ],
  kn: [
    ["ಇಂದು ಮಾರಾಟ", "sales", "today"],
    ["ನಿನ್ನೆ ಮಾರಾಟ", "sales", "yesterday"],
    ["ಈ ವಾರ ಮಾರಾಟ", "sales", "7d"],
    ["ಇಂದು ಲಾಭ", "profit", "today"],
    ["ಉದ್ರಿ ಎಷ್ಟು", "udhaar", null],
  ],
  kanglish: [
    ["indu maraata", "sales", "today"],
    ["ninne maraata", "sales", "yesterday"],
    ["7 dina maraata", "sales", "7d"],
    ["indu laabha", "profit", "today"],
    ["udri eshtu", "udhaar", null],
  ],
  ta: [
    ["இன்று விற்பனை", "sales", "today"],
    ["நேற்று விற்பனை", "sales", "yesterday"],
    ["இந்த வாரம் விற்பனை", "sales", "7d"],
    ["இன்று லாபம்", "profit", "today"],
    ["கடன் எவ்வளவு", "udhaar", null],
  ],
  tanglish: [
    ["indru virpanai", "sales", "today"],
    ["netru virpanai", "sales", "yesterday"],
    ["30 naal virpanai", "sales", "30d"],
    ["indru laabam", "profit", "today"],
    ["kadan evlo", "udhaar", null],
  ],
  te: [
    ["ఈరోజు అమ్మకాలు", "sales", "today"],
    ["నిన్న అమ్మకాలు", "sales", "yesterday"],
    ["ఈ వారం అమ్మకాలు", "sales", "7d"],
    ["ఈరోజు లాభం", "profit", "today"],
    ["అప్పు ఎంత", "udhaar", null],
  ],
  telgish: [
    ["eroju ammakalu", "sales", "today"],
    ["ninna ammakalu", "sales", "yesterday"],
    ["7 rojula ammakalu", "sales", "7d"],
    ["eroju laabham", "profit", "today"],
    ["appu entha", "udhaar", null],
  ],
  ml: [
    ["ഇന്ന് വിൽപ്പന", "sales", "today"],
    ["ഇന്നലെ വിൽപ്പന", "sales", "yesterday"],
    ["ഈ ആഴ്ച വിൽപ്പന", "sales", "7d"],
    ["ഇന്ന് ലാഭം", "profit", "today"],
    ["കടം എത്ര", "udhaar", null],
  ],
  malayalish: [
    ["innu vilpana", "sales", "today"],
    ["innale vilpana", "sales", "yesterday"],
    ["30 divasathe vilpana", "sales", "30d"],
    ["innu laabham", "profit", "today"],
    ["kadam ethra", "udhaar", null],
  ],
};

describe("tier 1 classification table", () => {
  for (const [language, rows] of Object.entries(TIER1)) {
    describe(language, () => {
      for (const [text, intent, period] of rows) {
        it(`${JSON.stringify(text)} -> ${intent} ${period ?? ""}`.trim(), () => {
          const route = routeOwnerQuestion(text);
          expect(route.reason).toBeTruthy();
          expect({ tier: route.tier, intent: route.intent, period: route.period }).toEqual({ tier: 1, intent, period });
          expect(route.confidence).toBeGreaterThanOrEqual(FAST_PATH_MIN_CONFIDENCE);
        });
      }
    });
  }

  it("covers all 11 languages", () => {
    expect(Object.keys(TIER1).sort()).toEqual(
      ["en", "hi", "hinglish", "kanglish", "kn", "malayalish", "ml", "ta", "tanglish", "te", "telgish"].sort(),
    );
  });
});

describe("period parsing", () => {
  it("bare sales defaults to today and says so", () => {
    for (const text of ["sales", "sale", "bikri", "Sales?", "SALES"]) {
      const route = routeOwnerQuestion(text);
      expect(route.tier, text).toBe(1);
      expect(route.intent).toBe("sales");
      expect(route.period).toBe("today");
      expect(route.period_defaulted).toBe(true);
    }
  });

  it("an explicit period is not defaulted", () => {
    const route = routeOwnerQuestion("sales yesterday");
    expect(route.period).toBe("yesterday");
    expect(route.period_defaulted).toBe(false);
  });

  it("two periods for a single-period answer go to the model", () => {
    for (const text of ["sales today yesterday", "sales this week this month"]) {
      expect(routeOwnerQuestion(text).tier, text).toBe("gemma");
    }
  });

  it("slow movers and daily brief take no period of their own", () => {
    expect(routeOwnerQuestion("slow movers this week").tier).toBe("gemma");
  });
});

// NEEDS NATIVE-SPEAKER REVIEW: non-English phrases below were written without a native reviewer.
/** Calendar or relative periods the fast path does not compute exactly. Each must go to the model with reason period_not_exact. */
const NOT_EXACT: Record<string, string[]> = {
  en: [
    "sales last week", "sales last month", "sales previous week", "sales this month", "profit last month", "sales weekly", "sales monthly",
    "sales november", "sales 5 Dec", "sales from 1 December", "sales 1 to 15", "sales this year", "sales last year", "sales this quarter",
    "sales Q3", "sales 2 weeks ago", "sales last 15 days", "sales day before yesterday", "sales since monday", "top customers last month",
    "best margin items this month", "busiest hour last week", "slow movers last week", "orders waiting last week",
  ],
  hinglish: [
    "pichle hafte ki bikri", "pichhle hafte ki bikri", "pichhle mahine ki bikri", "pichla mahina bikri", "is mahine ki bikri",
    "kal se pehle ki bikri", "parso ki bikri", "1 tarikh se bikri", "5 dec ki bikri", "1 se 15 ki bikri", "2 hafte pehle bikri",
    "15 din ki bikri", "is saal ki bikri", "pichle mahine ka munafa",
  ],
  hi: [
    "पिछले हफ्ते की बिक्री", "हफ्ते पहले की बिक्री", "पिछले महीने की बिक्री", "इस महीने की बिक्री", "परसों की बिक्री", "कल से पहले की बिक्री",
    "1 तारीख से बिक्री", "5 दिसंबर की बिक्री", "इस साल की बिक्री",
  ],
  kn: ["ಕಳೆದ ವಾರ ಮಾರಾಟ", "ಕಳೆದ ತಿಂಗಳು ಮಾರಾಟ", "ಈ ತಿಂಗಳು ಮಾರಾಟ", "ಮೊನ್ನೆ ಮಾರಾಟ", "ಈ ವರ್ಷ ಮಾರಾಟ"],
  kanglish: ["kalida vaara maraata", "kaleda vaara maraata", "kalida tingalu maraata", "kaleda tingalu maraata", "ee tingalu maraata"],
  ta: ["கடந்த வாரம் விற்பனை", "கடந்த மாதம் விற்பனை", "இந்த மாதம் விற்பனை", "நேற்று முன்தினம் விற்பனை", "இந்த ஆண்டு விற்பனை"],
  tanglish: ["kadantha vaaram virpanai", "kadantha maadham virpanai", "intha maadham virpanai", "gatha 15 naal virpanai"],
  te: ["గత వారం అమ్మకాలు", "గత నెల అమ్మకాలు", "ఈ నెల అమ్మకాలు", "మొన్న అమ్మకాలు", "ఈ సంవత్సరం అమ్మకాలు"],
  telgish: ["gata vaaram ammakalu", "gatha vaaram ammakalu", "gata nela ammakalu", "ee nela ammakalu"],
  ml: ["കഴിഞ്ഞ ആഴ്ച വിൽപ്പന", "കഴിഞ്ഞ മാസം വിൽപ്പന", "ഈ മാസം വിൽപ്പന", "മിനിഞ്ഞാന്ന് വിൽപ്പന", "ഈ വർഷം വിൽപ്പന"],
  malayalish: ["kazhinja aazhcha vilpana", "kazhinja maasam vilpana", "ee maasam vilpana", "kazhinja azhcha vilpana"],
};

describe("periods the fast path cannot compute exactly go to the model", () => {
  for (const [language, phrases] of Object.entries(NOT_EXACT)) {
    describe(language, () => {
      for (const text of phrases) {
        it(`${JSON.stringify(text)} -> gemma period_not_exact`, () => {
          const route = routeOwnerQuestion(text);
          expect({ tier: route.tier, reason: route.reason }).toEqual({ tier: "gemma", reason: "period_not_exact" });
        });
      }
    });
  }

  it("covers all 11 languages", () => {
    expect(Object.keys(NOT_EXACT).sort()).toEqual(Object.keys(TIER1).sort());
  });

  it("orders waiting without a period is not today: it goes to the model", () => {
    for (const text of ["orders pending", "orders waiting for payment", "pending orders", "orders waiting", "ऑर्डर पेंडिंग"]) {
      const route = routeOwnerQuestion(text);
      expect({ text, tier: route.tier, reason: route.reason }).toEqual({ text, tier: "gemma", reason: "period_not_exact" });
    }
    const explicit = routeOwnerQuestion("orders pending today");
    expect({ tier: explicit.tier, period: explicit.period, defaulted: explicit.period_defaulted }).toEqual({ tier: 1, period: "today", defaulted: false });
  });

  it("reorder cost does not say which SKUs to price, so it goes to the model", () => {
    const route = routeOwnerQuestion("reorder cost");
    expect({ tier: route.tier, reason: route.reason }).toEqual({ tier: "gemma", reason: "scope_not_exact" });
  });

  it("the exact periods stay on tier 1 and are never relabelled", () => {
    const exact: Array<[string, OwnerAiPeriod]> = [
      ["sales today", "today"], ["sales aaj", "today"], ["sales yesterday", "yesterday"], ["kal ki bikri", "yesterday"],
      ["sales this week", "7d"], ["is hafte ki bikri", "7d"], ["7 din ki bikri", "7d"], ["sales last 7 days", "7d"],
      ["30 din ki bikri", "30d"], ["sales last 30 days", "30d"],
    ];
    for (const [text, period] of exact) {
      const route = routeOwnerQuestion(text);
      expect({ text, tier: route.tier, period: route.period }).toEqual({ text, tier: 1, period });
    }
  });

  it("exactSupport is the single table: unknown or unlisted pairs are not exact", () => {
    expect(exactSupport("sales", "7d", false).exact).toBe(true);
    expect(exactSupport("sales", null, false).exact).toBe(false);
    expect(exactSupport("orders_waiting", "today", true).exact).toBe(false);
    expect(exactSupport("orders_waiting", "today", false).exact).toBe(true);
    expect(exactSupport("reorder_cost", null, true).exact).toBe(false);
    expect(exactSupport("slow_movers", null, false).exact).toBe(true);
    expect(exactSupport("slow_movers", "7d", false).exact).toBe(false);
    expect(exactSupport("none", null, false).exact).toBe(false);
  });
});

describe("never tier 1", () => {
  const MODEL: Array<[string, string]> = [
    ["sales of Parle-G", "product named"],
    ["sales of Amul butter today", "product named"],
    ["udhaar ramesh", "customer named"],
    ["udhaar of Abhi", "customer named Abhi, not the word 'now'"],
    ["Abhi ka udhaar", "customer named Abhi, not the word 'now'"],
    ["Ramesh ka udhaar", "customer named"],
    ["vendor dues Sharma traders", "vendor named"],
    ["vendor Sharma ka baaki", "vendor named"],
    ["profit on milk", "product named"],
    ["stock of rice", "product stock"],
    ["add 5 units to milk", "write verb"],
    ["restock milk", "write verb"],
    ["udhaar reminder bhej do", "write verb"],
    ["sales badha do", "write verb"],
    ["update price", "write verb"],
    ["record udhaar payment", "write verb"],
    ["sales aur profit", "multi-part"],
    ["sales and profit", "multi-part"],
    ["sales today, low stock", "multi-part"],
    ["sales? profit?", "multi-part"],
    ["why did sales drop", "why"],
    ["aaj bikri kyun kam hai", "why"],
    ["profit kaise badhaye", "how"],
    ["ಯಾಕೆ ಮಾರಾಟ ಕಡಿಮೆ", "why kn"],
    ["ஏன் விற்பனை குறைவு", "why ta"],
    ["best sales", "unused word"],
    ["sales report for february", "unknown words"],
    ["tell me a joke", "no intent"],
    ["", "empty"],
    ["hello", "tier2 candidate"],
    ["what can you do", "tier2 candidate"],
    ["explain that", "tier2 candidate"],
  ];
  for (const [text, why] of MODEL) {
    it(`${JSON.stringify(text)} (${why})`, () => {
      const route = routeOwnerQuestion(text);
      expect(route.tier).toBe("gemma");
      expect(route.reason).toBeTruthy();
    });
  }

  it("an attached image or a pending confirm action always goes to the model", () => {
    expect(routeOwnerQuestion("sales", { hasImage: true }).tier).toBe("gemma");
    expect(routeOwnerQuestion("sales", { hasConfirmAction: true }).tier).toBe("gemma");
  });

  it("an unknown name leaves the intent visible but low confidence", () => {
    const route = routeOwnerQuestion("udhaar ramesh");
    expect(route.intent).toBe("udhaar");
    expect(route.confidence).toBeLessThan(FAST_PATH_MIN_CONFIDENCE);
  });
});

describe("tier 2 hook", () => {
  it("classifies greetings, capability questions and explain-previous", () => {
    expect(classifyTier2("hello")).toBe("greeting");
    expect(classifyTier2("namaste")).toBe("greeting");
    expect(classifyTier2("what can you do")).toBe("capabilities");
    expect(classifyTier2("explain that")).toBe("explain_previous");
    expect(classifyTier2("sales")).toBeNull();
    expect(classifyTier2("hello sales")).toBeNull();
  });

  it("is reported on the route but never served as tier 2 yet", () => {
    const route = routeOwnerQuestion("hello");
    expect(route.would_be_tier2).toBe("greeting");
    expect(route.tier).toBe("gemma");
  });
});

describe("guards", () => {
  it("detects write verbs, why words and multi-part", () => {
    expect(hasWriteVerb("bhej do")).toBe(true);
    expect(hasWriteVerb("orders waiting for payment")).toBe(false);
    expect(hasWriteVerb("reorder cost")).toBe(false);
    expect(hasWhyWord("kyun")).toBe(true);
    expect(hasWhyWord("how much")).toBe(false);
    expect(isMultiPart("sales aur profit")).toBe(true);
    expect(isMultiPart("sales")).toBe(false);
    expect(isMultiPart("sales, profit")).toBe(true);
  });
});
