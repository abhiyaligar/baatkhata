import { describe, expect, it } from "vitest";
import { sanitizeExtraction } from "../lib/agent/extract";

const list = "chotu mere liye 2 parle biscute 5 rupay ke aur 3 brush aur ek packet oil";

const lines = [
  { phrase: "2 parle biscute 5 rupay ke", gloss: "parle biscute", qty: 2, unit: "pcs" },
  { phrase: "3 brush", gloss: "brush", qty: 3, unit: "pcs" },
  { phrase: "ek packet oil", gloss: "packet oil", qty: 1, unit: "packet" },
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
});
