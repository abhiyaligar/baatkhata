import { describe, expect, it } from "vitest";
import { isAbandonPhrase, isDoneOrderingText, isFinishPhrase, normalizeCloseText } from "../lib/payment-choice";
import { classifyScores, type CatalogProduct } from "../lib/agent/match";
import { normalizeMatchPhrase, rankAliasCandidates } from "../lib/agent/alias-match";
import { forMatchPhrase, isFillerOnly } from "../lib/orders";
import { isNonNameAnswer, resolveOrderCustomerName } from "../lib/customer-contact";
import { parseListByRules } from "../lib/agent/rule-parse";

const FINISH = [
  "nahi bas", "Nahi Bas.", "  NAHI   BAS!! ", "nahi", "bas", "bas itna hi", "bas itna", "bill", "Bill", "bill banao",
  "bill bana do", "bill bana dijiye", "ho gaya", "hogaya", "that's all", "That’s all.", "no", "No.", "done",
  "kuch nahi", "ok bill", "बस", "नहीं बस", "बिल", "bill please", "bas ji", "nahi bas।", "बिल बनाओ",
];

describe("finish phrases", () => {
  it.each(FINISH)("%s closes the order", (text) => {
    expect(isFinishPhrase(text)).toBe(true);
    expect(isDoneOrderingText(text)).toBe(true);
    expect(isFillerOnly(text)).toBe(true);
  });

  it.each(["nahi, 2 doodh", "bill book", "do kilo cheeni", "no more milk", "bas 2 maggi", "bill aur 1 milk", "parle g"])(
    "%s is not a finish phrase",
    (text) => {
      expect(isFinishPhrase(text)).toBe(false);
      expect(isDoneOrderingText(text)).toBe(false);
    },
  );

  it.each(["cancel", "Skip.", "chhodo", "rehne do", "koi nahi", "leave it", "ignore", "छोड़ो", "रहने दो"])(
    "%s abandons a pending line",
    (text) => {
      expect(isAbandonPhrase(text)).toBe(true);
      expect(isFillerOnly(text)).toBe(true);
    },
  );

  it("stop-word-only phrases cannot become product names", () => {
    expect(isFillerOnly("2 packet")).toBe(true);
    expect(isFillerOnly("one pack")).toBe(true);
    expect(isFillerOnly("parle g")).toBe(false);
    expect(isFillerOnly("2 packet maggi")).toBe(false);
  });

  it("normaliser strips punctuation and polite tails", () => {
    expect(normalizeCloseText("  Nahi,  Bas!! pls")).toBe("nahi bas");
  });
});

describe("transcript: Parle-G then 'Nahi Bas.' then 'Bill'", () => {
  it("'Nahi Bas.' at the Anything-else prompt is a done answer, not a new line", () => {
    expect(isDoneOrderingText("Nahi Bas.")).toBe(true);
  });

  it("'nahi bas' extracted as a line is dropped before matching (no ask_rename)", () => {
    const parsed = parseListByRules("Nahi Bas.");
    for (const line of parsed.lines) expect(isFillerOnly(line.phrase)).toBe(true);
  });

  it("'Bill' while a phrase is pending is a finish answer, never the alternate name", () => {
    expect(isFinishPhrase("Bill")).toBe(true);
    expect(isFillerOnly("Bill")).toBe(true);
  });
});

describe("price hints", () => {
  const parle: CatalogProduct = {
    id: "p1", sku: "PARLEG", name: "Parle-G", aliases: ["parle g", "parle-g", "parle"],
    unit: "pcs", pricePaise: 1000, onHand: 50, supplierId: "s1",
  };
  const rice: CatalogProduct = {
    id: "r1", sku: "RICE", name: "Rice", aliases: ["rice"], unit: "kg", pricePaise: 6000, onHand: 50, supplierId: "s1",
  };

  it("'Parle -G das Rupee ka' parses and matches Parle-G", () => {
    const parsed = parseListByRules("Parle -G das Rupee ka");
    const phrase = parsed.lines[0]!.phrase;
    expect(normalizeMatchPhrase(phrase)).toBe("parle g");
    expect(forMatchPhrase(phrase)).toBe("parle g");
    const ranked = rankAliasCandidates(forMatchPhrase(phrase), [parle, rice]);
    const match = classifyScores(forMatchPhrase(phrase), ranked.map((row) => ({ product: parle.id === row.product.id ? parle : rice, score: row.score })));
    expect(match?.kind).toBe("matched");
    expect(match?.product?.sku).toBe("PARLEG");
  });
});

describe("finish phrases are never customer names", () => {
  it.each(["bill", "Nahi Bas.", "bas", "nahi", "cancel", "chhodo", "ho gaya", "बिल"])("%s is not a name", (text) => {
    expect(isNonNameAnswer(text)).toBe(true);
    expect(resolveOrderCustomerName(text, null)).toBeNull();
  });
  it("falls back to the session name", () => {
    expect(resolveOrderCustomerName("bill", "Asha")).toBe("Asha");
  });
  it.each(["Rahul", "Asha Verma", "Rahul Bill"])("%s stays a name", (text) => {
    expect(isNonNameAnswer(text)).toBe(false);
    expect(resolveOrderCustomerName(text, null)).toBe(text);
  });
});

describe("decideClarificationAction", () => {
  const items = [
    { id: "a", decision: "accept" },
    { id: "p", decision: "ask" },
  ];
  it("closes the bill on a finish phrase when items exist and nothing else is pending", async () => {
    const { decideClarificationAction } = await import("../lib/orders");
    expect(decideClarificationAction("Nahi Bas.", items, "p")).toEqual({ kind: "close" });
    expect(decideClarificationAction("Bill", items, "p")).toEqual({ kind: "close" });
  });
  it("drops the line without closing when another line is still pending", async () => {
    const { decideClarificationAction } = await import("../lib/orders");
    const two = [...items, { id: "q", decision: "no_match" }];
    expect(decideClarificationAction("nahi bas", two, "p")).toEqual({ kind: "drop" });
  });
  it("drops the line without closing when no items remain", async () => {
    const { decideClarificationAction } = await import("../lib/orders");
    expect(decideClarificationAction("bill", [{ id: "p", decision: "ask" }], "p")).toEqual({ kind: "drop" });
  });
  it("treats a bare no as rejecting the suggestion, not closing", async () => {
    const { decideClarificationAction } = await import("../lib/orders");
    expect(decideClarificationAction("no", items, "p")).toEqual({ kind: "drop" });
    expect(decideClarificationAction("Nahi.", items, "p")).toEqual({ kind: "drop" });
  });
  it("abandon drops, product text resolves", async () => {
    const { decideClarificationAction } = await import("../lib/orders");
    expect(decideClarificationAction("skip", items, "p")).toEqual({ kind: "drop" });
    expect(decideClarificationAction("parle g", items, "p")).toEqual({ kind: "resolve" });
  });
});
