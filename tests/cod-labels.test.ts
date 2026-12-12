import { describe, expect, it } from "vitest";
import { orderStatusLabel, payMethodLabel } from "../lib/order-labels";
import { resolvePayStepTextIntent } from "../lib/payment-choice";
import { templatesFor } from "../lib/reply-templates";

const COD_WORDS: Record<string, RegExp> = {
  hinglish: /cash on delivery/i,
  hi: /कैश ऑन डिलीवरी/,
  en: /cash on delivery/i,
  kn: /ಕ್ಯಾಶ್ ಆನ್ ಡೆಲಿವರಿ/,
  kanglish: /cash on delivery/i,
  ta: /கேஷ் ஆன் டெலிவரி/,
  tanglish: /cash on delivery/i,
  te: /క్యాష్ ఆన్ డెలివరీ/,
  telgish: /cash on delivery/i,
  ml: /ക്യാഷ് ഓൺ ഡെലിവറി/,
  malayalish: /cash on delivery/i,
};

describe("cash on delivery labels", () => {
  it("keeps DB values and shows cash on delivery labels", () => {
    expect(orderStatusLabel("held_for_counter")).toMatch(/cash on delivery/i);
    expect(payMethodLabel("counter")).toBe("Cash on delivery");
  });

  it("every language template says cash on delivery, never pay at counter", () => {
    for (const [lang, re] of Object.entries(COD_WORDS)) {
      const t = templatesFor(lang as never);
      for (const text of [t.confirmCounterNote, t.botPayChoice, t.paymentHeld, t.billStillOpen, t.payAddRemove]) {
        expect(text, lang).toMatch(re);
        expect(text, lang).not.toMatch(/pay at (the )?counter|held at the counter/i);
      }
    }
  });

  it("pay step still understands counter, COD and cash on delivery", () => {
    for (const text of ["counter", "cod", "cash on delivery", "कैश ऑन डिलीवरी"]) {
      const intent = resolvePayStepTextIntent(text);
      expect(JSON.stringify(intent), text).toMatch(/counter/);
    }
  });
});
