import { describe, expect, it } from "vitest";
import { confirmedSuggestion, decideClarificationAction, replyLanguageFor } from "../lib/orders";
import { fallbackBody, proseAgrees, type ReplyFacts } from "../lib/agent/reply";
import { isBareNegation } from "../lib/payment-choice";
import { templatesFor, type TemplateLanguage } from "../lib/reply-templates";
import type { LanguageId } from "../lib/languages";

const maggi = { productId: "p1", sku: "MAG12", name: "Maggi 12-pack", aliases: ["maggi"], score: 0.62 };
const dove = { productId: "p2", sku: "DOV", name: "Dove Beauty Bar", aliases: [], score: 0.7 };
const lux = { productId: "p3", sku: "LUX", name: "Lux soap", aliases: [], score: 0.69 };

const pendingOne = { decision: "ask", matchReason: "sound-alike", candidates: [maggi] };
const pendingTwo = { decision: "ask", matchReason: "close call", candidates: [dove, lux] };

function askFacts(language: LanguageId, phrase: string, options: string[]): ReplyFacts {
  return { language, purpose: "ask_which", lines: [], totalPaise: 0, ask: { phrase, options } } as ReplyFacts;
}

describe("bare yes at the anything-else prompt keeps the order language", () => {
  it("haan on a Hinglish order replies with the Hinglish template, not English", () => {
    const language = replyLanguageFor({ id: "o", language: "hinglish", raw_text: "2 maggi aur 1 milk" }, "haan");
    expect(language).toBe("hinglish");
    const body = templatesFor(language as TemplateLanguage).askWhatElse;
    expect(body).not.toBe(templatesFor("en").askWhatElse);
    expect(body).toMatch(/chahiye/);
  });

  it.each(["yes", "ok", "okay", "ha", "haan"])("%s keeps the saved order language", (word) => {
    expect(replyLanguageFor({ id: "o", language: "hinglish", raw_text: "x" }, word)).toBe("hinglish");
    expect(replyLanguageFor({ id: "o", language: "te", raw_text: "x" }, word)).toBe("te");
  });
});

describe("bare affirmative confirms a single suggested candidate", () => {
  it("Telugu transcript: అవును accepts Maggi 12-pack", () => {
    expect(confirmedSuggestion("అవును", pendingOne)?.productId).toBe("p1");
  });
  it("Hinglish haan accepts", () => {
    expect(confirmedSuggestion("haan", pendingOne)?.productId).toBe("p1");
  });
  it("Kannada ಹೌದು accepts", () => {
    expect(confirmedSuggestion("ಹೌದು", pendingOne)?.productId).toBe("p1");
  });
  it("a bare negation does not accept and still drops the line", () => {
    for (const no of ["no", "లేదు", "ಇಲ್ಲ", "nahi"]) {
      expect(isBareNegation(no)).toBe(true);
      expect(confirmedSuggestion(no, pendingOne)).toBeNull();
      expect(decideClarificationAction(no, [{ id: "a", decision: "accept" }, { id: "p", decision: "ask" }], "p")).toEqual({ kind: "drop" });
    }
  });
  it("two suggested candidates keep the which-one behaviour", () => {
    expect(confirmedSuggestion("yes", pendingTwo)).toBeNull();
    expect(decideClarificationAction("yes", [{ id: "p", decision: "ask" }], "p")).toEqual({ kind: "resolve" });
  });
  it("does not apply to quantity questions, no_match, or item answers", () => {
    expect(confirmedSuggestion("yes", { ...pendingOne, matchReason: "quantity unclear" })).toBeNull();
    expect(confirmedSuggestion("yes", { ...pendingOne, decision: "no_match" })).toBeNull();
    expect(confirmedSuggestion("maggi", pendingOne)).toBeNull();
    expect(confirmedSuggestion("yes bill", pendingOne)).toBeNull();
  });
});

describe("single-candidate wording is a yes/no question", () => {
  it("Telugu: no longer asks which one", () => {
    const body = fallbackBody(askFacts("te", "మాగి", ["Maggi 12-pack"]));
    expect(body).toContain("Maggi 12-pack");
    expect(body).not.toContain("ఏది కావాలి");
    expect(proseAgrees(body, askFacts("te", "మాగి", ["Maggi 12-pack"])).ok).toBe(true);
  });
  it("two candidates still use the which-one template", () => {
    const body = fallbackBody(askFacts("en", "soap", ["Dove Beauty Bar", "Lux soap"]));
    expect(body).toContain("Which one");
  });
  it.each(["en", "hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"] as TemplateLanguage[])(
    "%s has a confirm template naming phrase and option",
    (language) => {
      const body = templatesFor(language).askConfirm("zzz", "Maggi 12-pack");
      expect(body).toContain("zzz");
      expect(body).toContain("Maggi 12-pack");
      expect(body).not.toBe(templatesFor(language).askWhich("zzz", ["Maggi 12-pack"]));
    },
  );
});
