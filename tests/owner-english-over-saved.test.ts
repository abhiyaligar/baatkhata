import { describe, expect, it } from "vitest";
import { ownerLanguageSystemAddon, resolveOwnerReplyLanguage } from "../lib/owner-assistant-language";

describe("owner reply language: clear English beats saved Hinglish", () => {
  it("English question with saved hinglish gets the English addon", () => {
    const language = resolveOwnerReplyLanguage("Which items are selling slowly this week?", [], "hinglish");
    expect(language).toBe("en");
    expect(ownerLanguageSystemAddon(language)).toMatch(/plain English/);
  });

  it("Hinglish question stays Hinglish", () => {
    expect(resolveOwnerReplyLanguage("Aaj kitne items bike hain?", [], "en")).toBe("hinglish");
  });
});
