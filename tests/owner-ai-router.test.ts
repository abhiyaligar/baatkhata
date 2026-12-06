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
    ["sales this month", "sales", "30d"],
    ["sales today vs yesterday", "compare_sales", null],
    ["profit today", "profit", "today"],
    ["profit this week", "profit", "7d"],
    ["best margin items this month", "best_margin", "30d"],
    ["low stock", "low_stock", null],
    ["stock alerts", "low_stock", null],
    ["what should I reorder", "low_stock", null],
    ["who owes me money", "udhaar", null],
    ["udhaar list", "udhaar", null],
    ["vendor dues", "vendor_dues", null],
    ["how much do I owe vendors", "vendor_dues", null],
    ["payables vs receivables", "lena_dena", null],
    ["top customers this month", "top_customers", "30d"],
    ["busiest hour", "busiest_hour", "7d"],
    ["slow movers", "slow_movers", null],
    ["clearance", "clearance", null],
    ["daily brief", "daily_brief", null],
    ["how many products do I have", "sku_count", null],
    ["orders waiting for payment", "orders_waiting", "today"],
    ["reorder cost", "reorder_cost", null],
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

describe("never tier 1", () => {
  const MODEL: Array<[string, string]> = [
    ["sales of Parle-G", "product named"],
    ["sales of Amul butter today", "product named"],
    ["udhaar ramesh", "customer named"],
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
