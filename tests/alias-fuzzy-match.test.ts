import { describe, expect, it } from "vitest";
import {
  aliasHitScore,
  bestAliasScore,
  normalizeMatchPhrase,
  rankAliasCandidates,
  singularizeToken,
} from "../lib/agent/alias-match";
import { classifyScores, type CatalogProduct } from "../lib/agent/match";
import { fallbackBody, proseAgrees } from "../lib/agent/reply";
import { forMatchPhrase } from "../lib/orders";
import { normalizeSpokenList } from "../lib/agent/extract";

const biscuit: CatalogProduct = {
  id: "b1",
  sku: "BISCUIT",
  name: "Parle-G",
  aliases: ["parle g", "parle-g", "parleg", "parle", "biscuit", "biscuits", "बिस्किट"],
  unit: "pcs",
  pricePaise: 1000,
  onHand: 2,
  supplierId: "s1",
};

const brush: CatalogProduct = {
  id: "b2",
  sku: "BRUSH",
  name: "Toothbrush",
  aliases: ["toothbrush", "brush", "tooth brush", "brushes", "टूथब्रश"],
  unit: "pcs",
  pricePaise: 2500,
  onHand: 3,
  supplierId: "s1",
};

const rice: CatalogProduct = {
  id: "b3",
  sku: "RICE-1",
  name: "Rice 1kg",
  aliases: ["rice", "rice 1kg", "chawal", "chawal 1kg", "चावल"],
  unit: "kg",
  pricePaise: 6000,
  onHand: 0,
  supplierId: "s1",
};

const oilSun: CatalogProduct = {
  id: "b4",
  sku: "OIL-SUN",
  name: "Sunflower oil 1L",
  aliases: ["sunflower oil", "सूरजमुखी तेल"],
  unit: "bottle",
  pricePaise: 14000,
  onHand: 8,
  supplierId: "s1",
};

const oilMust: CatalogProduct = {
  id: "b5",
  sku: "OIL-MUST",
  name: "Mustard oil 1L",
  aliases: ["mustard oil", "sarson tel", "सरसों तेल"],
  unit: "bottle",
  pricePaise: 15000,
  onHand: 8,
  supplierId: "s1",
};

const milk: CatalogProduct = {
  id: "m1",
  sku: "MILK-1L",
  name: "Amul Taaza milk 1L",
  aliases: [
    "milk",
    "doodh",
    "amul milk",
    "amul taaza",
    "milk packet",
    "milk pack",
    "1 litre milk",
    "litre milk",
    "दूध",
  ],
  unit: "packet",
  pricePaise: 6000,
  onHand: 24,
  supplierId: "s1",
};

const atta: CatalogProduct = {
  id: "a1",
  sku: "ATTA-5",
  name: "Atta 5kg",
  aliases: ["atta", "aata", "atta 5kg", "aata 5 kilo", "flour", "आटा", "आटा 5 किलो"],
  unit: "bag",
  pricePaise: 25000,
  onHand: 12,
  supplierId: "s1",
};

const soap: CatalogProduct = {
  id: "s1p",
  sku: "SOAP-LUX",
  name: "Lux soap",
  aliases: ["lux", "lux soap", "sabun lux", "soap", "sabun", "साबुन", "लक्स"],
  unit: "pcs",
  pricePaise: 4000,
  onHand: 12,
  supplierId: "s1",
};

const maggi: CatalogProduct = {
  id: "mg",
  sku: "MAGGI-12",
  name: "Maggi 12-pack",
  aliases: ["Maggi 12 wala box", "maggi 12", "maggi", "मैगी 12"],
  unit: "box",
  pricePaise: 4800,
  onHand: 20,
  supplierId: "s1",
};

const pins: CatalogProduct = {
  id: "pin",
  sku: "QA-TEST-PIN-001",
  name: "QA Test Pin Cotton Hair Pins (pack of 20)",
  aliases: ["qa pins", "hair pins", "चिमटी"],
  unit: "pack",
  pricePaise: 4950,
  onHand: 36,
  supplierId: "s1",
};

describe("fuzzy brand and staple aliases", () => {
  it("singularizes biscuits and brushes", () => {
    expect(singularizeToken("biscuits")).toBe("biscuit");
    expect(singularizeToken("brushes")).toBe("brush");
    expect(singularizeToken("toothbrushes")).toBe("toothbrush");
    expect(forMatchPhrase("2 biscuits")).toBe("biscuit");
    expect(forMatchPhrase("2 brushes")).toBe("brush");
    expect(normalizeMatchPhrase("parle-g")).toBe("parle g");
  });

  it("strips pack/qty filler so milk wins and Maggi/pins do not steal", () => {
    expect(normalizeMatchPhrase("One pack milk")).toBe("milk");
    expect(normalizeMatchPhrase("1 litre milk")).toBe("milk");
    expect(forMatchPhrase("One pack milk")).toBe("milk");
    const catalogue = [milk, maggi, pins, biscuit, brush, rice, oilSun, oilMust];
    const hit = rankAliasCandidates("One pack milk", catalogue);
    expect(hit[0]?.product.sku).toBe("MILK-1L");
    expect(hit[0]!.score).toBeGreaterThanOrEqual(0.95);
    expect(hit.every((row) => row.product.sku !== "MAGGI-12")).toBe(true);
    expect(hit.every((row) => row.product.sku !== "QA-TEST-PIN-001")).toBe(true);
    expect(rankAliasCandidates("one pack", catalogue)).toEqual([]);
    expect(rankAliasCandidates("One pack milk", [maggi, pins, biscuit])).toEqual([]);
  });

  it("still resolves Maggi when the product token is Maggi", () => {
    const catalogue = [milk, maggi, pins, biscuit];
    expect(rankAliasCandidates("one pack maggi", catalogue)[0]?.product.sku).toBe("MAGGI-12");
    expect(rankAliasCandidates("Maggi 12-pack", catalogue)[0]?.product.sku).toBe("MAGGI-12");
  });

  it("keeps Devanagari matras so किलो atta is not Colgate via क/ल", () => {
    const colgate: CatalogProduct = {
      id: "c1",
      sku: "COLGATE-RED",
      name: "Colgate Red 200g",
      aliases: ["colgate lal", "colgate red", "लाल कोलगेट"],
      unit: "pcs",
      pricePaise: 5500,
      onHand: 30,
      supplierId: "s1",
    };
    expect(normalizeMatchPhrase("5 किलो atta")).toBe("atta");
    expect(forMatchPhrase("5 किलो atta")).toBe("atta");
    expect(normalizeMatchPhrase("पाँच किलो atta")).toBe("atta");
    const ranked = rankAliasCandidates("पाँच किलो atta", [atta, colgate, milk, biscuit]);
    expect(ranked[0]?.product.sku).toBe("ATTA-5");
    expect(ranked[0]!.score).toBeGreaterThanOrEqual(0.95);
    expect(ranked.every((row) => row.product.sku !== "COLGATE-RED")).toBe(true);
  });

  it("resolves staple nicknames for soap, atta, and milk without pins", () => {
    const catalogue = [milk, atta, soap, biscuit, rice, oilSun, oilMust, maggi, pins];
    expect(rankAliasCandidates("soap", catalogue)[0]?.product.sku).toBe("SOAP-LUX");
    expect(rankAliasCandidates("sabun", catalogue)[0]?.product.sku).toBe("SOAP-LUX");
    expect(rankAliasCandidates("atta", catalogue)[0]?.product.sku).toBe("ATTA-5");
    expect(rankAliasCandidates("1 litre milk", catalogue)[0]?.product.sku).toBe("MILK-1L");
    expect(rankAliasCandidates("doodh", catalogue)[0]?.product.sku).toBe("MILK-1L");
    expect(rankAliasCandidates("sunflower oil", catalogue)[0]?.product.sku).toBe("OIL-SUN");
    expect(rankAliasCandidates("mustard oil", catalogue)[0]?.product.sku).toBe("OIL-MUST");
    // Retired pins must not outrank staples even if still present in a stale catalogue.
    expect(rankAliasCandidates("One pack milk", catalogue)[0]?.product.sku).toBe("MILK-1L");
    expect(rankAliasCandidates("biscuit", catalogue)[0]?.product.sku).toBe("BISCUIT");
  });

  it("scores parle-g brand variants onto Parle-G", () => {
    expect(aliasHitScore("parle-g", "parle g")).toBeGreaterThanOrEqual(0.95);
    expect(aliasHitScore("parleg", "parle-g")).toBeGreaterThanOrEqual(0.95);
    expect(bestAliasScore("parle g", biscuit)).toBeGreaterThanOrEqual(0.95);
    expect(bestAliasScore("2 biscuits", biscuit)).toBeGreaterThanOrEqual(0.95);
  });

  it("resolves biscuit / brush / rice phrases uniquely", () => {
    const catalogue = [biscuit, brush, rice, oilSun, oilMust];
    expect(rankAliasCandidates("biscuit", catalogue)[0]?.product.sku).toBe("BISCUIT");
    expect(rankAliasCandidates("brushes", catalogue)[0]?.product.sku).toBe("BRUSH");
    expect(rankAliasCandidates("rice", catalogue)[0]?.product.sku).toBe("RICE-1");
    expect(rankAliasCandidates("chawal", catalogue)[0]?.product.sku).toBe("RICE-1");
    expect(rankAliasCandidates("parleg", catalogue)[0]?.product.sku).toBe("BISCUIT");
  });

  it("still asks when oil is ambiguous", () => {
    const ranked = rankAliasCandidates("oil", [oilSun, oilMust, biscuit]).map((row) => ({
      product: row.product as CatalogProduct,
      score: row.score,
    }));
    const decision = classifyScores("oil", ranked);
    expect(decision?.kind).toBe("ask");
  });

  it("prefers exact biscuit alias over a long Parle glucose name", () => {
    const glucose: CatalogProduct = {
      id: "b6",
      sku: "PARLE-G-QA",
      name: "Parle-G Glucose Biscuits",
      aliases: ["parle-g glucose", "glucose biscuits"],
      unit: "pcs",
      pricePaise: 1000,
      onHand: 5,
      supplierId: "s1",
    };
    const ranked = rankAliasCandidates("2 biscuits", [biscuit, glucose, brush]);
    expect(ranked[0]?.product.sku).toBe("BISCUIT");
    expect(ranked[0]!.score - (ranked[1]?.score ?? 0)).toBeGreaterThanOrEqual(0.12);
    const parle = rankAliasCandidates("parle-g", [biscuit, glucose]);
    expect(parle[0]?.product.sku).toBe("BISCUIT");
  });
});

describe("gloss+phrase match text", () => {
  it("does not let gloss+phrase joins ask between Parle-G and Glucose", () => {
    const glucose: CatalogProduct = {
      id: "b6",
      sku: "PARLE-G-LIVE-FIX-700",
      name: "Parle-G Glucose Biscuits",
      aliases: ["Parle-G Live Fix", "Parle-G Glucose Biscuits 700g", "Parle-G Glucose Biscuits"],
      unit: "pcs",
      pricePaise: 1000,
      onHand: 22,
      supplierId: "s1",
    };
    // Broken join that live extract produced before matchText preferred gloss.
    const broken = rankAliasCandidates("biscuit 2 biscuit", [biscuit, glucose, brush]);
    expect(broken[0]?.product.sku).toBe("BISCUIT");
    // After fix, matchText collapses to plain biscuit.
    expect(forMatchPhrase("biscuit. 2 biscuits")).toBe("biscuit 2 biscuit");
    const cleaned = rankAliasCandidates("biscuit", [biscuit, glucose, brush]);
    expect(cleaned[0]?.product.sku).toBe("BISCUIT");
    expect(cleaned[0]!.score - (cleaned[1]?.score ?? 0)).toBeGreaterThanOrEqual(0.12);
  });
});

describe("spoken normalize for rice and parle", () => {
  it("folds rice and parle brand words", () => {
    expect(normalizeSpokenList("ek chawal aur 2 biscuits")).toContain("rice");
    expect(normalizeSpokenList("ek chawal aur 2 biscuits")).toContain("biscuit");
    expect(normalizeSpokenList("1 parle-g")).toContain("parle g");
  });
});

describe("OOS clarity vs extract failure", () => {
  it("rejected_stock names the matched SKU and says out of stock", () => {
    const facts = {
      language: "hinglish" as const,
      purpose: "rejected_stock" as const,
      lines: [
        {
          rawPhrase: "rice",
          sku: "RICE-1",
          name: "Rice 1kg",
          qty: 1,
          fulfilledQty: 0,
          pricePaise: 6000,
          lineTotalPaise: 0,
          decision: "hold" as const,
        },
      ],
      totalPaise: 0,
    };
    const body = fallbackBody(facts);
    expect(body.toLowerCase()).toContain("out of stock");
    expect(body.toLowerCase()).toMatch(/catalogue|stock mein nahi|hold/);
    expect(body.toLowerCase()).not.toMatch(/doosra naam|padh nahi/);
    expect(proseAgrees(body, facts).ok).toBe(true);
  });

  it("ask_rename stays an extract/match failure, not an OOS claim", () => {
    const body = fallbackBody({
      language: "hinglish",
      purpose: "ask_rename",
      lines: [],
      totalPaise: 0,
      ask: { phrase: "xyzunknown" },
    });
    expect(body.toLowerCase()).toContain("naam");
    expect(body.toLowerCase()).not.toContain("out of stock");
  });
});
