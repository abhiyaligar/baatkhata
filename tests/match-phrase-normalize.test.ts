import { describe, expect, it } from "vitest";
import { forMatchPhrase } from "../lib/orders";
import { heuristicListLines, sanitizeExtraction } from "../lib/agent/extract";

describe("match phrase normalization", () => {
  it("strips a leading buy count and light English plurals", () => {
    expect(forMatchPhrase("2 biscuits")).toBe("biscuit");
    expect(forMatchPhrase("biscuits")).toBe("biscuit");
    expect(forMatchPhrase("2 brushes")).toBe("brush");
    expect(forMatchPhrase("toothbrush")).toBe("toothbrush");
    expect(forMatchPhrase("parle-g")).toBe("parle g");
    expect(forMatchPhrase("atta 5kg")).toBe("atta 5kg");
    expect(forMatchPhrase("sunflower oil")).toBe("sunflower oil");
  });
});

describe("single-word product splits", () => {
  it("keeps colgate red and white as one product", () => {
    const extracted = sanitizeExtraction(
      {
        customer_name: null,
        lines: [{ phrase: "colgate red and white", gloss: "colgate red and white", qty: 1, unit: null }],
      },
      "1 colgate red and white",
      false,
    );
    expect(extracted.lines).toHaveLength(1);
  });

  it("splits maggi box and toothbrush via heuristics", () => {
    expect(heuristicListLines("maggi 12 wala box aur toothbrush").map((line) => [line.qty, line.phrase])).toEqual([
      [1, "maggi 12 wala box"],
      [1, "toothbrush"],
    ]);
  });
});
