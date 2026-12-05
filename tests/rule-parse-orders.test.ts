import { beforeEach, describe, expect, it, vi } from "vitest";

const { chat, encode, score } = vi.hoisted(() => ({ chat: vi.fn(), encode: vi.fn(), score: vi.fn() }));

vi.mock("../lib/sie", async () => {
  const actual = await vi.importActual<typeof import("../lib/sie")>("../lib/sie");
  return { ...actual, chat, encode, score };
});

import { extractOrder, normalizeSpokenList } from "../lib/agent/extract";
import { matchPhrases, type CatalogProduct } from "../lib/agent/match";
import { parseListByRules } from "../lib/agent/rule-parse";
import { isPaymentDoneText, paymentMethodFromText, resolvePayStepTextIntent } from "../lib/payment-choice";
import { SieRequestError } from "../lib/sie";
import { textModelTimeoutMs } from "../lib/config/timeouts";
import { unreadableFallback } from "../lib/agent/reply";

const EXAMPLES: Array<[string, Array<[string, number]>]> = [
  ["1 Maggi 12 wala, 2 atta 5kg", [["maggi 12 wala", 1], ["atta 5kg", 2]]],
  ["2 maggi aur 1 milk", [["maggi", 2], ["milk", 1]]],
  [
    "bhaiya 2 maggi, ek kilo cheeni, do parle g aur 1 dudh de dena. aur rice bhi chahiye",
    [["maggi", 2], ["1 kilo sugar", 1], ["parle g", 2], ["milk", 1], ["rice", 1]],
  ],
];

describe("rule-based order parsing (no model)", () => {
  beforeEach(() => {
    chat.mockReset();
    chat.mockImplementation(() => new Promise(() => undefined)); // hangs forever
  });

  it.each(EXAMPLES)("parses %s without calling the model", async (text, expected) => {
    const result = await extractOrder(text);
    expect(chat).not.toHaveBeenCalled();
    expect(result.lines.map((line) => [line.phrase, line.qty])).toEqual(expected);
  });

  it("keeps the customer name out of the product phrase", async () => {
    const result = await extractOrder("chotu mere liye 2 biscuits");
    expect(result.customer_name).toBe("chotu");
    expect(result.lines.map((line) => [line.phrase, line.qty])).toEqual([["biscuit", 2]]);
  });

  it("does not treat chat or payment text as a list", () => {
    expect(parseListByRules("kya haal hai").confident).toBe(false);
    expect(parseListByRules("payment completed done payment").lines).toEqual([]);
  });

  it("falls back to the rules when the model hangs past the deadline", async () => {
    vi.useFakeTimers();
    try {
      const pending = extractOrder("2 maggi aur 1 milk kya hai");
      await vi.advanceTimersByTimeAsync(textModelTimeoutMs * 2 + 1);
      const result = await pending;
      expect(result.lines.map((line) => line.qty)).toEqual([2, 1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to the rules when the model errors", async () => {
    chat.mockReset();
    chat.mockRejectedValue(new SieRequestError("down", 503));
    const result = await extractOrder("2 maggi aur 1 milk kya hai");
    expect(result.lines).toHaveLength(2);
  });

  it("still throws when the model fails and the rules read nothing", async () => {
    chat.mockReset();
    chat.mockRejectedValue(new SieRequestError("down", 503));
    await expect(extractOrder("???")).rejects.toBeInstanceOf(SieRequestError);
  });

  it("uses the normalizer's counts in the customer's language mix", () => {
    expect(normalizeSpokenList("ek kilo cheeni")).toContain("1");
  });
});

describe("partial match", () => {
  const catalogue: CatalogProduct[] = [
    { id: "p1", sku: "MAGGI-12", name: "Maggi 12 pack", aliases: ["maggi"], unit: "pack", pricePaise: 14000, onHand: 5, supplierId: null },
    { id: "p2", sku: "MILK-1L", name: "Amul Milk 1L", aliases: ["milk", "doodh"], unit: "pack", pricePaise: 6500, onHand: 5, supplierId: null },
    { id: "p3", sku: "ATTA-5", name: "Aashirvaad Atta 5kg", aliases: ["atta", "aata"], unit: "bag", pricePaise: 25000, onHand: 5, supplierId: null },
  ] as unknown as CatalogProduct[];
  const rows = catalogue.map((product) => ({
    id: product.id,
    sku: product.sku,
    name: product.name,
    aliases: product.aliases,
    unit: product.unit,
    price_paise: product.pricePaise,
    on_hand: product.onHand,
    supplier_id: null,
  }));
  const query = vi.fn(async (sql: string) => {
    if (/count\(\*\)/.test(sql)) return [{ products: 3, embedded: 3 }];
    if (/embedding <=>/.test(sql)) return [];
    return rows;
  });

  beforeEach(() => {
    encode.mockReset();
  });

  it("matches known lines by alias and leaves the rest as no_match when embeddings time out", async () => {
    encode.mockRejectedValue(new SieRequestError("timed out", 504));
    const result = await matchPhrases("shop", ["maggi", "milk", "zzzqx thing"], query as never);
    expect(result.map((row) => row.kind)).toEqual(["matched", "matched", "no_match"]);
  });

  it("resolves the owner's example lines by alias with no network", async () => {
    encode.mockRejectedValue(new Error("network must not be used"));
    const parsed = parseListByRules(normalizeSpokenList("1 Maggi 12 wala, 2 atta 5kg"));
    const result = await matchPhrases("shop", parsed.lines.map((line) => line.phrase), query as never);
    expect(result.map((row) => row.product?.sku)).toEqual(["MAGGI-12", "ATTA-5"]);
    expect(encode).not.toHaveBeenCalled();
  });

  it("gives a retry message in the customer's language when nothing is readable", () => {
    expect(unreadableFallback("hi")).toContain("फिर से");
    expect(unreadableFallback("hinglish")).toContain("phir se");
  });
});

describe("payment intent phrases", () => {
  it.each([
    "payment completed done payment",
    "paid",
    "payment ho gaya",
    "UPI kar diya",
    "done payment",
    "payment done",
  ])("%s is a payment claim", (text) => {
    expect(isPaymentDoneText(text)).toBe(true);
    expect(paymentMethodFromText(text)).toBe("upi");
    expect(resolvePayStepTextIntent(text)).toEqual({ kind: "pay", method: "upi" });
  });

  it("keeps cash claims on the counter", () => {
    expect(paymentMethodFromText("cash payment done")).toBe("counter");
  });

  it.each(["pay later", "payment kaise karu", "2 maggi", "not paid yet"])("%s is not a payment claim", (text) => {
    expect(isPaymentDoneText(text)).toBe(false);
  });
});
