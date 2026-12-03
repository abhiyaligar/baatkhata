import { describe, expect, it } from "vitest";
import { forMatchPhrase } from "../lib/orders";
import { heuristicListLines, sanitizeExtraction } from "../lib/agent/extract";
import { rankAliasCandidates } from "../lib/agent/alias-match";

// Mirror matchText collapse used by orders.ts for gloss+phrase.
function matchTextLike(phrase: string, gloss: string | null): string {
  const g = gloss?.trim() ?? "";
  if (!g) return forMatchPhrase(phrase);
  const glossNorm = forMatchPhrase(g);
  const phraseNorm = forMatchPhrase(phrase);
  if (glossNorm && (!phraseNorm || glossNorm === phraseNorm)) return glossNorm;
  if (glossNorm && phraseNorm) {
    const glossToks = new Set(glossNorm.split(" ").filter(Boolean));
    const phraseToks = phraseNorm.split(" ").filter(Boolean);
    if (phraseToks.every((tok) => /^\d+$/.test(tok) || glossToks.has(tok))) return glossNorm;
  }
  if (g.toLowerCase() !== phrase.toLowerCase()) return forMatchPhrase(`${g}. ${phrase}`);
  return phraseNorm || glossNorm || phrase;
}

describe("match phrase normalization", () => {
  it("strips a leading buy count and light English plurals", () => {
    expect(forMatchPhrase("2 biscuits")).toBe("biscuit");
    expect(forMatchPhrase("biscuits")).toBe("biscuit");
    expect(forMatchPhrase("2 brushes")).toBe("brush");
    expect(forMatchPhrase("toothbrush")).toBe("toothbrush");
    expect(forMatchPhrase("parle-g")).toBe("parle g");
    expect(forMatchPhrase("atta 5kg")).toBe("atta");
    expect(forMatchPhrase("sunflower oil")).toBe("sunflower oil");
    expect(forMatchPhrase("One pack milk")).toBe("milk");
    expect(forMatchPhrase("1 litre milk")).toBe("milk");
  });

  it("collapses gloss biscuit + phrase 2 biscuits to a single biscuit token", () => {
    expect(matchTextLike("2 biscuits", "biscuit")).toBe("biscuit");
    expect(matchTextLike("2 biscuits", "2 biscuits")).toBe("biscuit");
    const biscuit = {
      id: "1",
      sku: "BISCUIT",
      name: "Parle-G",
      aliases: ["parle g", "biscuit", "biscuits"],
    };
    const glucose = {
      id: "2",
      sku: "PARLE-G-LIVE-FIX-700",
      name: "Parle-G Glucose Biscuits",
      aliases: ["Parle-G Glucose Biscuits"],
    };
    const phrase = matchTextLike("2 biscuits", "biscuit");
    const ranked = rankAliasCandidates(phrase, [biscuit, glucose]);
    expect(ranked[0]?.product.sku).toBe("BISCUIT");
    expect(ranked[0]!.score).toBe(1);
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
