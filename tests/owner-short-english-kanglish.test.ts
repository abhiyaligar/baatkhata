import { describe, expect, it } from "vitest";
import { resolveOwnerReplyLanguage } from "../lib/owner-assistant-language";

describe("owner reply language: short English and Kanglish (QA sweep)", () => {
  it.each(["list vendors", "show pending orders", "yesterday sales", "restock atta", "what's low?", "top customers this month"])(
    "%s stays English even with a saved Hinglish setting",
    (text) => {
      expect(resolveOwnerReplyLanguage(text, [], null)).toBe("en");
      expect(resolveOwnerReplyLanguage(text, [], "hinglish")).toBe("en");
    },
  );

  it("Kanglish input gets Kanglish, not Hinglish", () => {
    expect(resolveOwnerReplyLanguage("ivattu sale estu aagide?", [], null)).toBe("kanglish");
    expect(resolveOwnerReplyLanguage("ivattu sale estu aagide?", [], "hinglish")).toBe("kanglish");
  });

  it("Hinglish input stays Hinglish", () => {
    expect(resolveOwnerReplyLanguage("aaj ki sale kitni hui?", [], null)).toBe("hinglish");
    expect(resolveOwnerReplyLanguage("udhaar 300 Ramesh", [], null)).toBe("hinglish");
  });

  it("a /language lock still wins", () => {
    expect(resolveOwnerReplyLanguage("list vendors", [], "hi", true)).toBe("hi");
    expect(resolveOwnerReplyLanguage("ivattu sale estu aagide?", [], "en", true)).toBe("en");
  });
});
