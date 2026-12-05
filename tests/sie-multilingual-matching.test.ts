import { beforeEach, describe, expect, it, vi } from "vitest";

const { chat, encode, score } = vi.hoisted(() => ({ chat: vi.fn(), encode: vi.fn(), score: vi.fn() }));

vi.mock("../lib/sie", async () => {
  const actual = await vi.importActual<typeof import("../lib/sie")>("../lib/sie");
  return { ...actual, chat, encode, score };
});

import { chatWithFallback } from "../lib/agent/chat-fallback";
import { extractOrder, mergeFollowUp, sanitizeExtraction } from "../lib/agent/extract";
import { matchPhraseInputs, type CatalogProduct } from "../lib/agent/match";
import { chat as chatModel, chatFallbacks } from "../lib/config/models";
import { replyLanguageFor } from "../lib/orders";
import { SieRequestError } from "../lib/sie";

const ok = (lines: unknown[]) => ({
  content: JSON.stringify({ customer_name: null, lines }),
  finishReason: "stop",
  raw: {},
});

describe("chat fallback chain", () => {
  beforeEach(() => {
    chat.mockReset();
  });

  it("uses Gemma first and Qwen3.5-4B as the final fallback", () => {
    expect(chatModel).toBe("google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec");
    expect(chatFallbacks).toEqual(["Qwen/Qwen3.5-4B"]);
  });

  it("moves to the next model when the primary is MODEL_NOT_FOUND", async () => {
    chat
      .mockRejectedValueOnce(new SieRequestError("MODEL_NOT_FOUND: no such model", 404))
      .mockResolvedValueOnce(ok([]));
    const onFallback = vi.fn();
    await chatWithFallback({ messages: [{ role: "user", content: "x" }] }, { onFallback });
    expect(chat.mock.calls.map((call) => call[0].model)).toEqual(["google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec", "Qwen/Qwen3.5-4B"]);
    expect(onFallback).toHaveBeenCalledTimes(1);
  });

  it("moves to the next model on a primary timeout or 5xx", async () => {
    chat
      .mockRejectedValueOnce(new SieRequestError("SIE request timed out.", 504))
      .mockRejectedValueOnce(new SieRequestError("SIE request timed out.", 504))
      .mockResolvedValueOnce(ok([]));
    await chatWithFallback({ messages: [] });
    expect(chat).toHaveBeenCalledTimes(3);
    expect(chat.mock.calls[1]![0].model).toBe(chat.mock.calls[0]![0].model);
    expect(chat.mock.calls[2]![0].model).not.toBe(chat.mock.calls[0]![0].model);
    chat.mockReset();
    chat.mockRejectedValueOnce(new SieRequestError("boom", 503)).mockResolvedValueOnce(ok([]));
    await chatWithFallback({ messages: [] });
    expect(chat).toHaveBeenCalledTimes(2);
  });

  it("retries the primary once on a cold-start 504 before falling back", async () => {
    chat.mockRejectedValueOnce(new SieRequestError("SIE request timed out.", 504)).mockResolvedValueOnce(ok([]));
    await chatWithFallback({ messages: [] });
    expect(chat).toHaveBeenCalledTimes(2);
    expect(chat.mock.calls[1]![0].model).toBe(chat.mock.calls[0]![0].model);
  });

  it("gives the primary a longer budget than the fallback", async () => {
    chat.mockRejectedValueOnce(new SieRequestError("MODEL_NOT_FOUND", 404)).mockResolvedValueOnce(ok([]));
    await chatWithFallback({ messages: [] });
    expect(chat.mock.calls[0]![1].timeoutMs).toBeGreaterThan(chat.mock.calls[1]![1].timeoutMs);
  });

  it("does not fall back on a bad request, and rethrows when the last model fails", async () => {
    chat.mockRejectedValueOnce(new SieRequestError("bad schema", 400));
    await expect(chatWithFallback({ messages: [] })).rejects.toThrow("bad schema");
    expect(chat).toHaveBeenCalledTimes(1);
    chat.mockReset();
    chat.mockImplementation(async () => {
      throw new SieRequestError("MODEL_NOT_FOUND", 404);
    });
    await expect(chatWithFallback({ messages: [] })).rejects.toThrow("MODEL_NOT_FOUND");
    expect(chat).toHaveBeenCalledTimes(2);
  });
});

describe("extraction falls through to the model for unread scripts", () => {
  beforeEach(() => {
    chat.mockReset();
  });

  it("Kannada script 'ಒಂದು ಪಾರ್ಲೆ-ಜಿ ಬೇಕು' calls the model and keeps the Latin form", async () => {
    chat.mockResolvedValue(ok([{ phrase: "ಪಾರ್ಲೆ-ಜಿ", gloss: "Parle-G", normalized: "Parle-G", qty: 1, unit: null }]));
    const result = await extractOrder("ಒಂದು ಪಾರ್ಲೆ-ಜಿ ಬೇಕು");
    expect(chat).toHaveBeenCalledTimes(1);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ qty: 1, normalized: "Parle-G" });
  });

  it("Kannada 'ಎರಡು ಮ್ಯಾಗಿ ಬೇಕು' reads Maggi qty 2 through the model", async () => {
    chat.mockResolvedValue(ok([{ phrase: "ಮ್ಯಾಗಿ", gloss: "Maggi", normalized: "Maggi", qty: 2, unit: null }]));
    const result = await extractOrder("ಎರಡು ಮ್ಯಾಗಿ ಬೇಕು");
    expect(chat).toHaveBeenCalledTimes(1);
    expect(result.lines[0]).toMatchObject({ qty: 2, normalized: "Maggi" });
  });

  it("keeps the rule lines when the whole model chain is down", async () => {
    chat.mockImplementation(async () => {
      throw new SieRequestError("down", 503);
    });
    const result = await extractOrder("ಒಂದು ಪಾರ್ಲೆ-ಜಿ ಬೇಕು");
    expect(chat).toHaveBeenCalledTimes(2);
    expect(result.lines.length).toBeGreaterThan(0);
  });

  it("clean Latin lists still skip the model", async () => {
    const result = await extractOrder("2 maggi aur 1 parle g");
    expect(chat).not.toHaveBeenCalled();
    expect(result.lines.map((line) => line.qty)).toEqual([2, 1]);
  });

  it("a bare '2' never calls the model", async () => {
    const result = await extractOrder("2");
    expect(chat).not.toHaveBeenCalled();
    expect(result.lines).toEqual([]);
  });

  it("parses the normalized field and tolerates its absence", () => {
    const withIt = sanitizeExtraction(
      { customer_name: null, lines: [{ phrase: "ಮ್ಯಾಗಿ", gloss: "Maggi", normalized: "Maggi", qty: 1, unit: null }] },
      "ಒಂದು ಮ್ಯಾಗಿ",
      false,
    );
    expect(withIt.lines[0]!.normalized).toBe("Maggi");
    const without = sanitizeExtraction({ customer_name: null, lines: [{ phrase: "maggi", gloss: "maggi", qty: 1, unit: null }] }, "1 maggi", false);
    expect(without.lines[0]!.normalized).toBeNull();
  });

  it("'Parle -G das Rupee ka' adds a second Parle-G line", () => {
    const stored = [{ phrase: "parle g", gloss: "parle g", qty: 1, unit: null, qtyUnclear: false }];
    const follow = [{ phrase: "parle g das rupee", gloss: "parle g das rupee", qty: 1, unit: null, qtyUnclear: false }];
    expect(mergeFollowUp(stored, follow, "Parle -G das Rupee ka")).toHaveLength(2);
  });
});

// Plumbing only: encode/score are mocked, so this shows the wiring, not Indic recall.
describe("matching uses the raw and normalised phrase", () => {
  const catalogue = [
    { id: "p1", sku: "PARLE-G", name: "Parle-G", aliases: ["parle g", "parle"], unit: "pack", price_paise: 1000, on_hand: 9, supplier_id: null },
    { id: "p2", sku: "MAGGI-12", name: "Maggi 12 pack", aliases: ["maggi"], unit: "pack", price_paise: 14000, on_hand: 9, supplier_id: null },
  ];
  const query = vi.fn(async (sql: string) => {
    if (/count\(\*\)/.test(sql)) return [{ products: 2, embedded: 2 }];
    if (/embedding <=>/.test(sql)) return [];
    return catalogue;
  });

  beforeEach(() => {
    encode.mockReset();
    encode.mockRejectedValue(new SieRequestError("no embeddings in test", 503));
  });

  it("Kannada raw phrase matches by transliteration even with no model form, the normalised form agrees", async () => {
    const rawOnly = await matchPhraseInputs("s", [{ phrase: "ಪಾರ್ಲೆ-ಜಿ" }], query as never);
    expect(rawOnly[0]!.product?.sku).toBe("PARLE-G");
    const both = await matchPhraseInputs(
      "s",
      [
        { phrase: "ಪಾರ್ಲೆ-ಜಿ", normalized: "Parle-G" },
        { phrase: "ಮ್ಯಾಗಿ", normalized: "Maggi" },
      ],
      query as never,
    );
    expect(both.map((row) => row.product?.sku)).toEqual(["PARLE-G", "MAGGI-12"]);
  });

  it("a wrong normalised form never overrides a clean raw match", async () => {
    const [row] = await matchPhraseInputs("s", [{ phrase: "maggi", normalized: "Parle-G" }], query as never);
    expect(row!.product?.sku).toBe("MAGGI-12");
  });
});

describe("reply language on bare messages", () => {
  it("keeps the last confident language (Kanglish) in a Hinglish-started order", () => {
    const order = { language: "kanglish", raw_text: "2 maggi aur 1 parle g chahiye" };
    expect(replyLanguageFor(order, "2")).toBe("kanglish");
    expect(replyLanguageFor(order, "ok")).toBe("kanglish");
  });

  it("a confident message still switches language", () => {
    const order = { language: "kanglish", raw_text: "eradu milk beku" };
    expect(replyLanguageFor(order, "mujhe do maggi chahiye")).toBe("hinglish");
  });
});
