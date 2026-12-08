import { describe, expect, it } from "vitest";
import { replyLimitMessage } from "../lib/owner-assistant-language";

describe("tool-limit fallback is neutral (QA row 156: 'approve Abhi's order')", () => {
  const languages = ["en", "hinglish", "hi", "kn", "kanglish", "ta", "te"] as const;

  it("never mentions catalogue or SKU fields when nothing was written", () => {
    for (const language of languages) {
      const text = replyLimitMessage(language, false);
      expect(text, language).not.toMatch(/sku|catalogue|कैटलॉग|field|फ़ील्ड/i);
      expect(text.length, language).toBeGreaterThan(10);
    }
  });

  it("an English or unmapped-language owner gets English, a Hinglish owner gets Hinglish", () => {
    expect(replyLimitMessage("en", false)).toBe("I couldn't finish that, and nothing was changed. Please try again or say it a little more specifically.");
    expect(replyLimitMessage("ta", false)).toBe(replyLimitMessage("en", false));
    expect(replyLimitMessage("hinglish", false)).toMatch(/Dobara try karo/);
  });

  it("the Kannada text has no Bengali-script characters", () => {
    expect(replyLimitMessage("kn", false)).not.toMatch(/[\u0980-\u09FF]/);
  });
});
