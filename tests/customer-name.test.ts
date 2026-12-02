import { describe, expect, it } from "vitest";
import { mergeFollowUp, sanitizeExtraction, spokenName } from "../lib/agent/extract";
import { fallbackBody, proseAgrees } from "../lib/agent/reply";

const list = "chotu mere liye 2 parle biscute 5 rupay ke aur 3 brush aur ek packet oil";

const lines = [
  { phrase: "2 parle biscute 5 rupay ke", gloss: "parle biscute", qty: 2, unit: "pcs", qtyUnclear: false },
  { phrase: "3 brush", gloss: "brush", qty: 3, unit: "pcs", qtyUnclear: false },
  { phrase: "ek packet oil", gloss: "packet oil", qty: 1, unit: "packet", qtyUnclear: false },
];

describe("spoken customer name", () => {
  it("keeps the name in front of mere liye when the model omits it", () => {
    const extracted = sanitizeExtraction({ customer_name: null, lines }, list, false);
    expect(extracted.customer_name).toBe("chotu");
    expect(extracted.lines.map((line) => [line.phrase, line.qty])).toEqual([
      ["2 parle biscute 5 rupay ke", 2],
      ["3 brush", 3],
      ["ek packet oil", 1],
    ]);
  });

  it("keeps the model's spelling of that name", () => {
    const extracted = sanitizeExtraction({ customer_name: "Chotu", lines }, list, false);
    expect(extracted.customer_name).toBe("Chotu");
  });

  it("does not treat an address or a product as the customer", () => {
    const addressed = sanitizeExtraction(
      { customer_name: null, lines: [{ phrase: "2 colgate", gloss: "colgate", qty: 2, unit: null }] },
      "bhai mere liye 2 colgate",
      false,
    );
    expect(addressed.customer_name).toBeNull();

    const product = sanitizeExtraction(
      { customer_name: "parle", lines: [{ phrase: "2 parle biscute", gloss: "parle biscute", qty: 2, unit: null }] },
      "2 parle biscute",
      false,
    );
    expect(product.customer_name).toBeNull();
  });

  it("reads the name back from the original list", () => {
    expect(spokenName(list, lines)).toBe("chotu");
  });

  it("keeps the biscuit and brush when the follow-up names sunflower oil", () => {
    const merged = mergeFollowUp(
      lines,
      [
        {
          phrase: "Oil Sunflower Wala Dal Na",
          gloss: "Oil Sunflower Wala Dal Na",
          qty: 1,
          unit: null,
          qtyUnclear: false,
        },
      ],
      "Haa Aur Oil Sunflower Wala Dal Na",
    );
    expect(merged.map((line) => [line.phrase, line.gloss, line.qty])).toEqual([
      ["2 parle biscute 5 rupay ke", "parle biscute", 2],
      ["3 brush", "brush", 3],
      ["ek packet oil", "sunflower oil", 1],
    ]);
  });

  it("asks for the customer's name and does not ask which product", () => {
    const facts = { language: "hinglish" as const, purpose: "needs_name" as const, lines: [], totalPaise: 0 };
    const body = fallbackBody(facts);
    expect(body).toBe("Aapka naam kya hai? Naam ke bina order nahi banega.");
    expect(body.toLowerCase()).not.toMatch(/product|chunna/);
    expect(proseAgrees("Koi bhi product chunna hai?", facts).ok).toBe(false);
    expect(proseAgrees(body, facts).ok).toBe(true);
  });
});
