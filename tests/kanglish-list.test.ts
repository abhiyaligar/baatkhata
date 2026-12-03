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
    expect(EXTRACT_INSTRUCTION.length).toBeLessThan(700);
  });

  it("detects onda/maata Kanglish as kanglish, not hinglish", () => {
    expect(detectLanguage("onda lux soap maata onda sunflower yanni")).toBe("kanglish");
  });

  it("folds Kanglish counts and oil words into a plain list", () => {
    expect(normalizeSpokenList("onda lux soap maata onda sunflower yanni")).toBe(
      "1 lux soap aur 1 sunflower oil",
    );
    expect(normalizeSpokenList("ಒಂದು ಲಕ್ಸ್ ಸೋಪ್ ಮತ್ತು ಒಂದು ಸನ್‌ಫ್ಲವರ್ ಎಣ್ಣೆ")).toContain("1");
    expect(normalizeSpokenList("ಒಂದು ಲಕ್ಸ್ ಸೋಪ್ ಮತ್ತು ಒಂದು ಸನ್‌ಫ್ಲವರ್ ಎಣ್ಣೆ")).toContain("aur");
    expect(normalizeSpokenList("ಒಂದು ಲಕ್ಸ್ ಸೋಪ್ ಮತ್ತು ಒಂದು ಸನ್‌ಫ್ಲವರ್ ಎಣ್ಣೆ")).toContain("oil");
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
