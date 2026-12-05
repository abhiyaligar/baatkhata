import { describe, expect, it } from "vitest";
import { isBareAffirmative, isDoneOrderingText, isFinishPhrase, paymentMethodFromText } from "../lib/payment-choice";
import { decideClarificationAction, skippedPhraseFor } from "../lib/orders";
import { templatesFor, type TemplateLanguage } from "../lib/reply-templates";
import { detectMessageLanguage } from "../lib/reply-language";

const AFFIRMATIVES = [
  "yes", "yeah", "ok", "okay", "haan", "ha", "haa", "ji", "हाँ", "हां", "जी", "haudu", "howdu", "ಹೌದು", "ಹಾ",
  "avunu", "అవును", "sare", "సరే", "aama", "ஆமா", "ஆம்", "amam", "sheri", "അതെ", "athe", "ശരി", "sari", "ಸರಿ", "சரி",
];

describe("bare affirmative at the anything-else prompt", () => {
  it.each(AFFIRMATIVES)("%s is a bare affirmative, not a bill close or payment", (word) => {
    expect(isBareAffirmative(word)).toBe(true);
    expect(isFinishPhrase(word)).toBe(false);
    expect(isDoneOrderingText(word)).toBe(false);
    expect(paymentMethodFromText(word)).toBeNull();
  });

  it.each(["Yes!", "YES.", "అవును.", "Haan ji", "OK!", "हाँ।", "  okay  "])("ignores case and punctuation: %s", (text) => {
    expect(isBareAffirmative(text)).toBe(true);
  });

  it("Telugu transcript: అవును is not an item, and the later close carries no skipped notice for it", () => {
    expect(isBareAffirmative("అవును")).toBe(true);
    // "చాలు బిల్" still closes the bill.
    expect(isFinishPhrase("చాలు బిల్")).toBe(true);
    expect(isDoneOrderingText("చాలు బిల్")).toBe(true);
    // No pending line was ever created for "అవును", so nothing can be reported as skipped.
    expect(skippedPhraseFor("చాలు బిల్", "")).toBeNull();
  });

  it.each(["ok bill", "okay bill", "haan bill", "ok done", "yes bill", "हाँ बिल", "సరే బిల్", "sari bill", "bill"])(
    "%s still closes the bill and is not a bare affirmative",
    (text) => {
      expect(isBareAffirmative(text)).toBe(false);
      expect(isDoneOrderingText(text)).toBe(true);
    },
  );

  it.each(["yes 2 maggi", "ok 2 milk", "haan aur milk", "sare maggi", "no", "ok thanks", ""])("%s is not bare", (text) => {
    expect(isBareAffirmative(text)).toBe(false);
  });

  it("bare yes does not decide the reply language", () => {
    expect(detectMessageLanguage("yes").confident).toBe(false);
    expect(detectMessageLanguage("ok").confident).toBe(false);
  });

  it("pending which-one clarification: a bare yes still resolves as an answer (unchanged)", () => {
    const drafts = [{ id: "a", decision: "accept" }, { id: "p", decision: "ask" }];
    expect(decideClarificationAction("yes", drafts, "p")).toEqual({ kind: "resolve" });
  });
});

describe("askWhatElse template", () => {
  const languages: TemplateLanguage[] = ["en", "hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"];
  it.each(languages)("%s has a short prompt that asks for an item and adds nothing", (language) => {
    const text = templatesFor(language).askWhatElse;
    expect(text.length).toBeGreaterThan(10);
    expect(text.length).toBeLessThan(160);
  });

  it("native-script languages reply in their script", () => {
    expect(templatesFor("te").askWhatElse).toMatch(/\p{Script=Telugu}/u);
    expect(templatesFor("kn").askWhatElse).toMatch(/\p{Script=Kannada}/u);
    expect(templatesFor("ta").askWhatElse).toMatch(/\p{Script=Tamil}/u);
    expect(templatesFor("ml").askWhatElse).toMatch(/\p{Script=Malayalam}/u);
    expect(templatesFor("hi").askWhatElse).toMatch(/\p{Script=Devanagari}/u);
  });

  it("never mentions a skipped line", () => {
    for (const language of languages) expect(templatesFor(language).askWhatElse).not.toMatch(/not added|చేర్చలేదు/);
  });
});
