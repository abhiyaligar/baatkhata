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
  aliases: [
    "parle g",
    "parle-g",
    "parleg",
    "parle",
    "parleji",
    "biscuit",
    "biscuits",
    "glucose biscuit",
    "बिस्किट",
    "ಬಿಸ್ಕೆಟ್",
  ],
  unit: "pcs",
  pricePaise: 1000,
  onHand: 2,
  supplierId: "s1",
};

const brush: CatalogProduct = {
  id: "b2",
  sku: "BRUSH",
  name: "Toothbrush",
  aliases: ["toothbrush", "brush", "tooth brush", "brushes", "टूथब्रश", "ಟೂತ್‌ಬ್ರಶ್"],
  unit: "pcs",
  pricePaise: 2500,
  onHand: 3,
  supplierId: "s1",
};

const rice: CatalogProduct = {
  id: "b3",
  sku: "RICE-1",
  name: "India Gate Classic Rice 1kg",
  aliases: ["rice", "rice 1kg", "chawal", "chawal 1kg", "chaawal", "akki", "चावल", "ಅಕ್ಕಿ"],
  unit: "kg",
  pricePaise: 6000,
  onHand: 0,
  supplierId: "s1",
};

const oilSun: CatalogProduct = {
  id: "b4",
  sku: "OIL-SUN",
  name: "Fortune Sunflower Oil 1L",
  aliases: ["sunflower oil", "fortune oil", "सूरजमुखी तेल", "ಸೂರ್ಯಕಾಂತಿ ಎಣ್ಣೆ"],
  unit: "bottle",
  pricePaise: 14000,
  onHand: 8,
  supplierId: "s1",
};

const oilMust: CatalogProduct = {
  id: "b5",
  sku: "OIL-MUST",
  name: "Engine Mustard Oil 1L",
  aliases: ["mustard oil", "sarson tel", "सरसों तेल", "ಸಾಸಿವೆ ಎಣ್ಣೆ"],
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
    "dudh",
    "haalu",
    "haal",
    "amul milk",
    "amul taaza",
    "amul",
    "milk packet",
    "milk pack",
    "1 litre milk",
    "litre milk",
    "दूध",
    "ಹಾಲು",
  ],
  unit: "packet",
  pricePaise: 6000,
  onHand: 24,
  supplierId: "s1",
};

const atta: CatalogProduct = {
  id: "a1",
  sku: "ATTA-5",
  name: "Aashirvaad Atta 5kg",
  aliases: ["atta", "aata", "atta 5kg", "aata 5 kilo", "flour", "aashirvaad", "आटा", "ಆಟಾ", "ಆಟ್ಟಾ"],
  unit: "bag",
  pricePaise: 25000,
  onHand: 12,
  supplierId: "s1",
};

const soap: CatalogProduct = {
  id: "s1p",
  sku: "SOAP-LUX",
  name: "Lux soap",
  aliases: ["lux", "lux soap", "sabun lux", "soap", "sabun", "saboonu", "साबुन", "ಸಾಬೂನು", "ಸೋಪ್"],
  unit: "pcs",
  pricePaise: 4000,
  onHand: 12,
  supplierId: "s1",
};

const maggi: CatalogProduct = {
  id: "mg",
  sku: "MAGGI-12",
  name: "Maggi 12-pack",
  aliases: ["Maggi 12 wala box", "maggi 12", "maggi", "maggie", "maggi noodles", "nestle maggi", "मैगी 12", "ಮ್ಯಾಗಿ"],
  unit: "box",
  pricePaise: 4800,
  onHand: 20,
  supplierId: "s1",
};

const riceDaawat: CatalogProduct = {
  id: "rd",
  sku: "RICE-DAAWAT",
  name: "Daawat Traditional Basmati 1kg",
  aliases: ["daawat", "dawat", "daawat rice", "daawat basmati", "दावत"],
  unit: "kg",
  pricePaise: 7500,
  onHand: 10,
  supplierId: "s1",
};

const milkMd: CatalogProduct = {
  id: "md",
  sku: "MILK-MD",
  name: "Mother Dairy Milk 1L",
  aliases: ["mother dairy", "mother dairy milk", "md milk", "मदर डेयरी"],
  unit: "packet",
  pricePaise: 5800,
  onHand: 18,
  supplierId: "s1",
};

const soapDove: CatalogProduct = {
  id: "sd",
  sku: "SOAP-DOVE",
  name: "Dove Beauty Bar",
  aliases: ["dove", "dove soap", "dove sabun", "डव"],
  unit: "pcs",
  pricePaise: 4500,
  onHand: 10,
  supplierId: "s1",
};

const attaFortune: CatalogProduct = {
  id: "af",
  sku: "ATTA-FORTUNE",
  name: "Fortune Chakki Fresh Atta 5kg",
  aliases: ["fortune atta", "fortune chakki", "fortune flour", "फॉर्च्यून आटा"],
  unit: "bag",
  pricePaise: 24000,
  onHand: 8,
  supplierId: "s1",
};

const biscuitGd: CatalogProduct = {
  id: "bg",
  sku: "BISCUIT-GD",
  name: "Britannia Good Day",
  aliases: ["good day", "goodday", "britannia good day", "britannia", "गुड डे"],
  unit: "pcs",
  pricePaise: 2000,
  onHand: 20,
  supplierId: "s1",
};

const yippee: CatalogProduct = {
  id: "yp",
  sku: "NOODLES-YIPPEE",
  name: "Sunfeast Yippee 12-pack",
  aliases: ["yippee", "yippe", "sunfeast yippee", "yippee noodles", "यिप्पी"],
  unit: "box",
  pricePaise: 4500,
  onHand: 12,
  supplierId: "s1",
};

const sugar: CatalogProduct = {
  id: "sg",
  sku: "SUGAR-1",
  name: "Madhur Sugar 1kg",
  aliases: ["sugar", "chini", "cheeni", "sakkare", "madhur", "madhur sugar", "चीनी", "ಸಕ್ಕರೆ"],
  unit: "kg",
  pricePaise: 5500,
  onHand: 15,
  supplierId: "s1",
};

const tea: CatalogProduct = {
  id: "te",
  sku: "TEA-TATA",
  name: "Tata Tea Gold 250g",
  aliases: ["tea", "chai", "chaha", "tata tea", "chai patti", "चाय", "ಚಹಾ"],
  unit: "pcs",
  pricePaise: 12000,
  onHand: 10,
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

const brandDepthCatalogue: CatalogProduct[] = [
  milk,
  milkMd,
  atta,
  attaFortune,
  soap,
  soapDove,
  biscuit,
  biscuitGd,
  rice,
  riceDaawat,
  maggi,
  yippee,
  oilSun,
  oilMust,
  brush,
  sugar,
  tea,
  pins,
];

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

describe("kirana brand/alias depth collisions", () => {
  type PhraseMatchLike = { kind: string; product: CatalogProduct | null };

  function topSku(phrase: string): string | undefined {
    return rankAliasCandidates(phrase, brandDepthCatalogue)[0]?.product.sku;
  }

  function matched(phrase: string): PhraseMatchLike {
    const ranked = rankAliasCandidates(phrase, brandDepthCatalogue).map((row) => ({
      product: row.product as CatalogProduct,
      score: row.score,
    }));
    return classifyScores(phrase, ranked) ?? { kind: "no_match", product: null };
  }

  it("keeps bare staples on primaries, not brand alts", () => {
    expect(topSku("rice")).toBe("RICE-1");
    expect(topSku("chawal")).toBe("RICE-1");
    expect(topSku("akki")).toBe("RICE-1");
    expect(topSku("ಅಕ್ಕಿ")).toBe("RICE-1");
    expect(topSku("milk")).toBe("MILK-1L");
    expect(topSku("haalu")).toBe("MILK-1L");
    expect(topSku("ಹಾಲು")).toBe("MILK-1L");
    expect(topSku("atta")).toBe("ATTA-5");
    expect(topSku("ಆಟಾ")).toBe("ATTA-5");
    expect(topSku("soap")).toBe("SOAP-LUX");
    expect(topSku("saboonu")).toBe("SOAP-LUX");
    expect(topSku("ಸಾಬೂನು")).toBe("SOAP-LUX");
    expect(topSku("biscuit")).toBe("BISCUIT");
    expect(topSku("maggi")).toBe("MAGGI-12");
    expect(topSku("maggie")).toBe("MAGGI-12");
  });

  it("routes brand nicknames to in-stock alts without stealing bare staples", () => {
    expect(topSku("daawat")).toBe("RICE-DAAWAT");
    expect(topSku("mother dairy")).toBe("MILK-MD");
    expect(topSku("dove")).toBe("SOAP-DOVE");
    expect(topSku("fortune atta")).toBe("ATTA-FORTUNE");
    expect(topSku("good day")).toBe("BISCUIT-GD");
    expect(topSku("yippee")).toBe("NOODLES-YIPPEE");
    // Bare staple still prefers primary even with alts present.
    expect(matched("rice").kind).toBe("matched");
    expect(matched("rice").product?.sku).toBe("RICE-1");
    expect(matched("atta").product?.sku).toBe("ATTA-5");
    expect(matched("soap").product?.sku).toBe("SOAP-LUX");
  });

  it("resolves sugar and tea speech variants", () => {
    expect(topSku("sugar")).toBe("SUGAR-1");
    expect(topSku("chini")).toBe("SUGAR-1");
    expect(topSku("sakkare")).toBe("SUGAR-1");
    expect(topSku("चीनी")).toBe("SUGAR-1");
    expect(topSku("ಸಕ್ಕರೆ")).toBe("SUGAR-1");
    expect(topSku("tea")).toBe("TEA-TATA");
    expect(topSku("chai")).toBe("TEA-TATA");
    expect(topSku("chaha")).toBe("TEA-TATA");
    expect(topSku("ಚಹಾ")).toBe("TEA-TATA");
    expect(normalizeSpokenList("ek sakkare aur chai")).toContain("sugar");
    expect(normalizeSpokenList("ek sakkare aur chai")).toContain("tea");
  });

  it("does not let QA pins or Glucose steal staple phrases", () => {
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
    const catalogue = [...brandDepthCatalogue, glucose];
    expect(rankAliasCandidates("One pack milk", catalogue)[0]?.product.sku).toBe("MILK-1L");
    expect(rankAliasCandidates("2 biscuits", catalogue)[0]?.product.sku).toBe("BISCUIT");
    expect(rankAliasCandidates("chini", catalogue)[0]?.product.sku).toBe("SUGAR-1");
    expect(rankAliasCandidates("chai", catalogue)[0]?.product.sku).toBe("TEA-TATA");
    expect(rankAliasCandidates("One pack milk", catalogue).every((row) => row.product.sku !== "QA-TEST-PIN-001")).toBe(
      true,
    );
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
