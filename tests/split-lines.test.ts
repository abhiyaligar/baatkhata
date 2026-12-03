import { describe, expect, it } from "vitest";
import { sanitizeExtraction } from "../lib/agent/extract";

describe("merged shopping lines", () => {
  it("splits two products the model glued together and drops the duplicate", () => {
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [
          {
            phrase: "2 colgate lal aur 1 atta 5kg bhej dena",
            gloss: "colgate lal, atta 5kg",
            qty: 2,
            unit: null,
          },
          { phrase: "1 atta 5kg", gloss: "atta 5kg", qty: 1, unit: null },
        ],
      },
      "bhaiya 2 colgate lal aur 1 atta 5kg bhej dena",
      false,
    );
    expect(extracted.lines.map((line) => [line.gloss, line.qty])).toEqual([
      ["colgate lal", 2],
      ["atta 5kg", 1],
    ]);
  });

  it("splits a Devanagari list joined with और", () => {
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [
          {
            phrase: "2 लाल कोलगेट और आटा 5 किलो एक",
            gloss: "2 Lal Colgate aur Atta 5 kilo ek",
            qty: 2,
            unit: null,
          },
        ],
      },
      "२ लाल कोलगेट और आटा ५ किलो एक",
      false,
    );
    expect(extracted.lines.map((line) => [line.gloss, line.qty])).toEqual([
      ["2 Lal Colgate", 2],
      ["Atta 5 kilo ek", 1],
    ]);
  });

  it("keeps a single product that happens to contain and", () => {
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [{ phrase: "colgate red and white", gloss: "colgate red and white", qty: 1, unit: null }],
      },
      "1 colgate red and white",
      false,
    );
    expect(extracted.lines).toHaveLength(1);
    expect(extracted.lines[0]?.gloss).toBe("colgate red and white");
  });

  it("keeps the count written beside the product when the model drops it", () => {
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [
          { phrase: "लाल कोलगेट", gloss: "Lal Colgate", qty: 1, unit: null },
          { phrase: "आटा 5 किलो", gloss: "atta 5kg", qty: 1, unit: null },
        ],
      },
      "२ लाल कोलगेट और आटा ५ किलो एक",
      false,
    );
    expect(extracted.lines.map((line) => [line.gloss, line.qty])).toEqual([
      ["Lal Colgate", 2],
      ["atta 5kg", 1],
    ]);
  });

  it("does not treat a pack size as the buy quantity", () => {
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [
          { phrase: "5kg atta", gloss: "atta 5kg", qty: 5, unit: "kg" },
          { phrase: "Maggi 12 wala box", gloss: "Maggi 12 wala box", qty: 12, unit: "box" },
        ],
      },
      "5kg atta and Maggi 12 wala box",
      false,
    );
    expect(extracted.lines.map((line) => [line.gloss, line.qty])).toEqual([
      ["atta 5kg", 1],
      ["Maggi 12 wala box", 1],
    ]);
  });

  it("treats पाँच किलो / 5 किलो as pack size not five bags", () => {
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [{ phrase: "5 किलो atta", gloss: "atta 5kg", qty: 5, unit: "kg" }],
      },
      "पाँच किलो atta",
      false,
    );
    expect(extracted.lines.map((line) => [line.gloss ?? line.phrase, line.qty])).toEqual([["atta 5kg", 1]]);
  });

  it("drops the string null for unit", () => {
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [{ phrase: "sunflower oil", gloss: "sunflower oil", qty: 1, unit: "null" }],
      },
      "1 sunflower oil",
      false,
    );
    expect(extracted.lines[0]?.unit).toBeNull();
  });
});
