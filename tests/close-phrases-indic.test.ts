import { beforeEach, describe, expect, it, vi } from "vitest";

const { encode, chat } = vi.hoisted(() => ({ encode: vi.fn(), chat: vi.fn() }));
vi.mock("../lib/sie", async () => {
  const actual = await vi.importActual<typeof import("../lib/sie")>("../lib/sie");
  return { ...actual, encode, chat };
});

import { isBareNegation, isDoneOrderingText, isFinishPhrase } from "../lib/payment-choice";
import { decideClarificationAction, skippedPhraseFor, withSkippedNotice } from "../lib/orders";
import { chatWithFallback } from "../lib/agent/chat-fallback";
import { matchPhraseInputs } from "../lib/agent/match";
import { phoneticKey, transliterateIndic } from "../lib/agent/translit";
import { SieRequestError } from "../lib/sie";

describe("bill + verb closers", () => {
  it.each([
    "bill cheyyi", "Bill cheyyi.", "bill veyyi", "bill chey", "bill madi", "bill podu", "bill poduga", "bill banao",
    "bill bana do", "bill adikku", "bill idu", "చాలు బిల్", "చాలు బిల్ చేయి", "ಸಾಕು ಬಿಲ್", "போதும் பில்", "മതി ബിൽ", "बस बिल",
    "saripothundi", "సరిపోతుంది", "ಸಾಕು", "போதும்", "മതി", "बस", "bill cheyyi please",
  ])("%s closes the bill", (text) => {
    expect(isFinishPhrase(text)).toBe(true);
    expect(isDoneOrderingText(text)).toBe(true);
  });

  it("closes during a pending clarification (items exist, nothing else pending)", () => {
    const drafts = [
      { id: "a", decision: "accept" },
      { id: "p", decision: "ask" },
    ];
    expect(decideClarificationAction("చాలు బిల్", drafts, "p")).toEqual({ kind: "close" });
    expect(decideClarificationAction("bill cheyyi", drafts, "p")).toEqual({ kind: "close" });
  });

  it.each(["bill book", "rahul bill", "bill aur 1 milk", "bill cheyyi 2 maggi", "chalu bill book", "bill de do kar maggi", "bill do kar parle", "bill the milk", "ab bill atta"])(
    "%s is not a closer",
    (text) => {
      expect(isFinishPhrase(text)).toBe(false);
    },
  );

  it.each(["chalu", "venda", "ledu", "no", "ledu."])("bare %s stays a negation", (text) => {
    expect(isBareNegation(text)).toBe(true);
    expect(decideClarificationAction(text, [{ id: "a", decision: "accept" }, { id: "p", decision: "ask" }], "p")).toEqual({
      kind: "drop",
    });
  });

  it("bare chalu does not close because bill is absent", () => {
    expect(isBareNegation("chalu")).toBe(true);
    expect(isBareNegation("chalu bill")).toBe(false);
  });
});

describe("a finish phrase never silently drops a pending line", () => {
  it("'that is all' while Dove/Lux is pending names the skipped line", () => {
    expect(skippedPhraseFor("that is all", "dove soap")).toBe("dove soap");
    const reply = { sent: { body: "1 toothbrush matched, but out of stock." } };
    const patched = withSkippedNotice(reply, "en", "dove soap");
    expect(patched.sent.body).toContain("1 toothbrush");
    expect(patched.sent.body).toContain("dove soap");
  });

  it("works when only an out-of-stock line remains (decision drop)", () => {
    const drafts = [
      { id: "t", decision: "hold" },
      { id: "p", decision: "ask" },
    ];
    expect(decideClarificationAction("that is all", drafts, "p")).toEqual({ kind: "drop" });
    expect(skippedPhraseFor("that is all", "dove soap")).toBe("dove soap");
  });

  it("explicit skip and bare no get no notice; no pending phrase gets none", () => {
    expect(skippedPhraseFor("skip", "dove soap")).toBeNull();
    expect(skippedPhraseFor("no", "dove soap")).toBeNull();
    expect(withSkippedNotice({ sent: { body: "x" } }, "en", null).sent.body).toBe("x");
  });

  it("every language has the notice", () => {
    for (const language of ["hinglish", "hi", "en", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish", "mr", "bn"] as const) {
      expect(withSkippedNotice({ sent: { body: "b" } }, language, "dove soap").sent.body).toContain("dove soap");
    }
  });
});

describe("Indic transliteration", () => {
  it("gives sound-alike keys for the brand names", () => {
    expect(phoneticKey(transliterateIndic("ಪಾರ್ಲೆ ಜಿ"))).toBe(phoneticKey("parle g"));
    for (const text of ["ಮ್ಯಾಗಿ", "மேகி", "మాగి", "മാഗി", "मैगी"]) {
      expect(phoneticKey(transliterateIndic(text))).toBe(phoneticKey("maggi"));
    }
  });
});

describe("native-script brand names match without a model or backfill", () => {
  const catalogue = [
    { id: "p1", sku: "PARLE-G", name: "Parle-G", aliases: ["parle g", "parle"], unit: "pack", price_paise: 1000, on_hand: 9, supplier_id: "s" },
    { id: "p2", sku: "MAGGI-12", name: "Maggi 12 pack", aliases: ["maggi"], unit: "pack", price_paise: 14000, on_hand: 9, supplier_id: "s" },
    { id: "p3", sku: "MILK", name: "Milk", aliases: ["milk", "doodh", "ಹಾಲು"], unit: "l", price_paise: 3000, on_hand: 9, supplier_id: "s" },
  ];
  const query = vi.fn(async (sql: string) => {
    if (/count\(\*\)/.test(sql)) return [{ products: 3, embedded: 3 }];
    if (/embedding <=>/.test(sql)) return [];
    return catalogue;
  });
  beforeEach(() => {
    encode.mockReset();
    encode.mockRejectedValue(new SieRequestError("no embeddings in test", 503));
  });

  it.each(["மேகி", "మాగి", "മാഗി", "ಮ್ಯಾಗಿ"])("%s has a short sound key, so it asks with Maggi as the candidate", async (phrase) => {
    const [row] = await matchPhraseInputs("s", [{ phrase }], query as never);
    expect(row!.kind).toBe("ask");
    expect(row!.candidates[0]?.product.sku).toBe("MAGGI-12");
  });

  it.each([
    ["ಪಾರ್ಲೆ ಜಿ", "PARLE-G"],
    ["ಪಾರ್ಲೆ-ಜಿ", "PARLE-G"],
    ["ಹಾಲು", "MILK"],
  ])("%s -> %s", async (phrase, sku) => {
    const [row] = await matchPhraseInputs("s", [{ phrase }], query as never);
    expect(row!.kind).toBe("matched");
    expect(row!.product?.sku).toBe(sku);
  });
});

describe("extraction model logging", () => {
  beforeEach(() => chat.mockReset());
  const ok = { content: "{}", finishReason: "stop", raw: {} };

  it("logs the model that served and the fallback reason, without secrets", async () => {
    chat.mockRejectedValueOnce(new SieRequestError("boom Bearer sk-secret", 503)).mockResolvedValueOnce(ok);
    const log = vi.fn();
    const result = await chatWithFallback({ messages: [] }, { log });
    expect(result.servedBy).toBe("Qwen/Qwen3.5-4B");
    const lines = log.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec failed") && line.includes("status 503"))).toBe(true);
    expect(lines.some((line) => line.includes("served by Qwen/Qwen3.5-4B"))).toBe(true);
  });
});

describe("ambiguous sounds ask instead of guessing", () => {
  it("a short sound key with one product asks instead of auto-matching", async () => {
    const catalogue = [
      { id: "p2", sku: "MAGGI-12", name: "Maggi", aliases: ["maggi"], unit: "pack", price_paise: 1, on_hand: 9, supplier_id: "s" },
    ];
    const query = async (sql: string) => {
      if (/count\(\*\)/.test(sql)) return [{ products: 1, embedded: 1 }];
      if (/embedding <=>/.test(sql)) return [];
      return catalogue;
    };
    encode.mockRejectedValue(new SieRequestError("no embeddings in test", 503));
    const [row] = await matchPhraseInputs("s", [{ phrase: "மேகி" }], query as never);
    expect(row!.kind).toBe("ask");
  });

  it("two products with the same sound key give an ask", async () => {
    const catalogue = [
      { id: "p2", sku: "MAGGI-12", name: "Maggi", aliases: ["maggi"], unit: "pack", price_paise: 1, on_hand: 9, supplier_id: "s" },
      { id: "p4", sku: "MIKE", name: "Mike", aliases: ["mike"], unit: "pcs", price_paise: 1, on_hand: 9, supplier_id: "s" },
    ];
    const query = async (sql: string) => {
      if (/count\(\*\)/.test(sql)) return [{ products: 2, embedded: 2 }];
      if (/embedding <=>/.test(sql)) return [];
      return catalogue;
    };
    encode.mockRejectedValue(new SieRequestError("no embeddings in test", 503));
    const [row] = await matchPhraseInputs("s", [{ phrase: "மேகி" }], query as never);
    expect(row!.kind).toBe("ask");
  });
});
