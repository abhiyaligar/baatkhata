import { describe, expect, it } from "vitest";
import {
  EXTRACT_INSTRUCTION,
  heuristicListLines,
  normalizeSpokenList,
  sanitizeExtraction,
} from "../lib/agent/extract";
import { detectLanguage } from "../lib/languages";

describe("Kanglish / Kannada shopping lists", () => {
  it("keeps the extract prompt compact", () => {
    expect(EXTRACT_INSTRUCTION.length).toBeLessThan(1300);
  });

  it("detects onda/maata Kanglish as kanglish, not hinglish", () => {
    expect(detectLanguage("onda lux soap maata onda sunflower yanni")).toBe("kanglish");
  });

  it("folds Kanglish counts and oil words into a plain list", () => {
    expect(normalizeSpokenList("onda lux soap maata onda sunflower yanni")).toBe(
      "1 lux soap aur 1 sunflower oil",
    );
    expect(normalizeSpokenList("ಒಂದು ಲಕ್ಸ್ ಸೋಪ್ ಮತ್ತು ಒಂದು ಸನ್‌ಫ್ಲವರ್ ಎಣ್ಣೆ")).toBe(
      "1 lux soap aur 1 sunflower oil",
    );
  });

  it("folds Telgish / Malayalish / Gujlish / Odlish and-lists the same way", () => {
    expect(normalizeSpokenList("okati colgate red kavali inko atta 5kg")).toBe("1 colgate red aur atta 5kg");
    expect(normalizeSpokenList("oru colgate red venam pinne atta 5kg")).toBe("1 colgate red aur atta 5kg");
    expect(normalizeSpokenList("ek colgate red joie ane atta 5kg")).toBe("1 colgate red aur atta 5kg");
    expect(normalizeSpokenList("gotie colgate red darkar au atta 5kg")).toBe("1 colgate red aur atta 5kg");
  });

  it("folds Tanglish venumna / appuram lists the same way", () => {
    expect(detectLanguage("oru colgate red venumna pinne atta 5kg")).toBe("tanglish");
    expect(detectLanguage("oru lux soap venumna appuram sunflower oil")).toBe("tanglish");
    expect(normalizeSpokenList("oru lux soap venumna appuram sunflower oil")).toBe("1 lux soap aur sunflower oil");
  });

  it("strips Kanglish nange and folds eradu/matte lists", () => {
    expect(normalizeSpokenList("nange eradu lux soap matte onda sunflower yenni beku")).toBe(
      "2 lux soap aur 1 sunflower oil",
    );
  });

  it("folds Gujlish be=2 and Tamil biscuit/brush lists", () => {
    expect(normalizeSpokenList("be biscuit joie ane ek toothbrush")).toBe("2 biscuit aur 1 toothbrush");
    expect(normalizeSpokenList("இரண்டு பிஸ்கட் மற்றும் ஒரு டூத் பிரஷ்")).toBe("2 biscuit aur 1 toothbrush");
  });

  it("does not treat greetings as shopping lines", () => {
    expect(heuristicListLines("vanakkam bro")).toEqual([]);
    expect(heuristicListLines("hello ji")).toEqual([]);
    expect(
      sanitizeExtraction(
        { customer_name: null, lines: [{ phrase: "hello ji", gloss: "hello ji", qty: 1, unit: null }] },
        "hello ji",
        false,
      ).lines,
    ).toEqual([]);
  });

  it("does not treat भेज दो as buy qty 2", () => {
    expect(normalizeSpokenList("कोलगेट लाल और आटा पाँच किलो भेज दो")).toBe("colgate red aur atta 5 किलो");
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [
          { phrase: "कोलगेट लाल", gloss: "colgate red", qty: 2, unit: null },
          { phrase: "आटा पाँच किलो", gloss: "atta 5kg", qty: 1, unit: "kg" },
        ],
      },
      "कोलगेट लाल और आटा पाँच किलो भेज दो",
      false,
    );
    expect(extracted.lines.map((line) => [line.gloss || line.phrase, line.qty])).toEqual([
      ["colgate red", 1],
      ["atta 5kg", 1],
    ]);
  });

  it("does not steal atta pack size onto colgate qty", () => {
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [
          { phrase: "colgate red वाला", gloss: "colgate red", qty: 5, unit: "kg" },
          { phrase: "atta पाँच किलो", gloss: "atta 5kg", qty: 1, unit: "kg" },
        ],
      },
      "मुझे कोलगेट लाल वाला और आटा चाहिए पाँच किलो",
      false,
    );
    expect(extracted.lines.map((line) => [line.gloss || line.phrase, line.qty])).toEqual([
      ["colgate red", 1],
      ["atta 5kg", 1],
    ]);
  });

  it("splits maggi + toothbrush when the model merges them", () => {
    const lines = heuristicListLines("maggi 12 wala box aur toothbrush");
    expect(lines.map((line) => line.phrase.toLowerCase())).toEqual(["maggi 12 wala box", "toothbrush"]);
  });

  it("builds heuristic lines when the model returns nothing", () => {
    const lines = heuristicListLines("onda lux soap maata onda sunflower yanni");
    expect(lines.map((line) => [line.qty, line.gloss || line.phrase])).toEqual([
      [1, "lux soap"],
      [1, "sunflower oil"],
    ]);
  });

  it("enriches sunflower + yanni into sunflower oil for matching", () => {
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [
          { phrase: "lux soap", gloss: "lux soap", qty: 1, unit: "pcs" },
          { phrase: "sunflower yanni", gloss: "sunflower", qty: 1, unit: null },
        ],
      },
      "onda lux soap maata onda sunflower yanni",
      false,
    );
    expect(extracted.language).toBe("kanglish");
    expect(extracted.lines.map((line) => line.gloss)).toEqual(["lux soap", "sunflower oil"]);
  });
});
