import { beforeEach, describe, expect, it, vi } from "vitest";

const encode = vi.hoisted(() => vi.fn());
const score = vi.hoisted(() => vi.fn());

vi.mock("../lib/sie", () => ({ encode, score }));

import { MATCH_CALL, matchPhrases } from "../lib/agent/match";

const biscuit = {
  id: "11111111-1111-4111-8111-111111111101",
  sku: "BISCUIT",
  name: "Parle-G",
  aliases: ["biscuit", "parle"],
  unit: "pcs",
  price_paise: 1000,
  on_hand: 20,
  supplier_id: "22222222-2222-4222-8222-222222222201",
};

const oil = {
  id: "11111111-1111-4111-8111-111111111102",
  sku: "OIL",
  name: "Sunflower Oil",
  aliases: ["oil", "sunflower"],
  unit: "bottle",
  price_paise: 5000,
  on_hand: 8,
  supplier_id: "22222222-2222-4222-8222-222222222201",
};

describe("matchPhrases batches embeddings", () => {
  beforeEach(() => {
    encode.mockReset();
    score.mockReset();
  });

  it("encodes every phrase once and matches in parallel", async () => {
    encode.mockResolvedValue([Array(4).fill(0.1), Array(4).fill(0.2)]);
    score
      .mockResolvedValueOnce([{ itemId: biscuit.id, score: 0.91, rank: 0 }])
      .mockResolvedValueOnce([{ itemId: oil.id, score: 0.88, rank: 0 }]);

    const query = vi.fn(async (sql: string) => {
      if (sql.includes("count(*)")) return [{ products: 2, embedded: 2 }];
      if (sql.includes("ORDER BY embedding")) return [biscuit, oil];
      return [];
    });

    const matches = await matchPhrases("shop", ["biscuit", "sunflower oil"], query);
    // Catalogue mock returns [] for the alias SELECT, so both phrases use embeddings.
    expect(encode).toHaveBeenCalledTimes(1);
    expect(encode.mock.calls[0][1]).toEqual(["biscuit", "sunflower oil"]);
    expect(encode.mock.calls[0][2]).toEqual(MATCH_CALL);
    expect(score).toHaveBeenCalledTimes(2);
    expect(score.mock.calls[0][3]).toEqual(MATCH_CALL);
    expect(matches).toHaveLength(2);
    expect(matches[0]?.kind).toBe("matched");
    expect(matches[0]?.product?.sku).toBe("BISCUIT");
    expect(matches[1]?.kind).toBe("matched");
    expect(matches[1]?.product?.sku).toBe("OIL");
  });

  it("accepts strong alias hits without calling encode", async () => {
    encode.mockResolvedValue([]);
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("count(*)")) return [{ products: 2, embedded: 2 }];
      if (sql.includes("FROM products") && !sql.includes("ORDER BY embedding")) {
        return [biscuit, oil];
      }
      return [];
    });

    const matches = await matchPhrases("shop", ["biscuit", "parle-g"], query);
    expect(encode).not.toHaveBeenCalled();
    expect(matches).toHaveLength(2);
    expect(matches[0]?.kind).toBe("matched");
    expect(matches[0]?.product?.sku).toBe("BISCUIT");
    expect(matches[1]?.kind).toBe("matched");
    expect(matches[1]?.product?.sku).toBe("BISCUIT");
    expect(matches[0]?.reason.toLowerCase()).toMatch(/alias|name/);
  });
});
