import { describe, expect, it } from "vitest";
import { applyMidCheckoutEdits, mergeFollowUp } from "../lib/agent/extract";
import {
  hasCartEditIntent,
  hasMindChangeCue,
  isClearOosText,
  isDoneOrderingText,
  isRemoveLineText,
  isReopenCartText,
  isSubstituteText,
  looksLikeCartAddText,
  payMethodFromChoice,
  paymentMethodFromText,
  resolvePayStepTextIntent,
} from "../lib/payment-choice";

describe("payMethodFromChoice", () => {
  it("accepts only structured counter|upi from PayChoice buttons", () => {
    expect(payMethodFromChoice("counter")).toBe("counter");
    expect(payMethodFromChoice("upi")).toBe("upi");
    expect(payMethodFromChoice("UPI")).toBeNull();
    expect(payMethodFromChoice("cash")).toBeNull();
    expect(payMethodFromChoice("pay at counter")).toBeNull();
    expect(payMethodFromChoice(null)).toBeNull();
  });
});

describe("paymentMethodFromText", () => {
  it("maps counter and upi answers", () => {
    expect(paymentMethodFromText("counter")).toBe("counter");
    expect(paymentMethodFromText("UPI")).toBe("upi");
    expect(paymentMethodFromText("gpay please")).toBe("upi");
    expect(paymentMethodFromText("Maggi 2")).toBeNull();
    expect(paymentMethodFromText("also 1 lux soap")).toBeNull();
  });

  it("accepts framed contactless / google pay backup text", () => {
    expect(paymentMethodFromText("pay contactless")).toBe("upi");
    expect(paymentMethodFromText("contactless please")).toBe("upi");
    expect(paymentMethodFromText("google pay please")).toBe("upi");
    expect(paymentMethodFromText("pay at counter")).toBe("counter");
    expect(paymentMethodFromText("I will pay cash")).toBe("counter");
    expect(paymentMethodFromText("change to cash")).toBe("counter");
    expect(paymentMethodFromText("change to upi")).toBe("upi");
    expect(paymentMethodFromText("switch to gpay")).toBe("upi");
  });

  it("does not treat order-shaped brand phrases as payment", () => {
    expect(paymentMethodFromText("also 1 phonepe")).toBeNull();
    expect(paymentMethodFromText("add phonepe recharge")).toBeNull();
    expect(looksLikeCartAddText("also 1 phonepe")).toBe(true);
    expect(looksLikeCartAddText("2 milk")).toBe(true);
  });
});

describe("isReopenCartText", () => {
  it("detects cancel / add-more without treating pay words as reopen", () => {
    expect(isReopenCartText("add more")).toBe(true);
    expect(isReopenCartText("change order")).toBe(true);
    expect(isReopenCartText("cancel")).toBe(true);
    expect(isReopenCartText("counter")).toBe(false);
    expect(isReopenCartText("upi")).toBe(false);
    expect(isReopenCartText("also 1 lux soap")).toBe(false);
  });

  it("treats mind-change cues as reopen", () => {
    expect(hasMindChangeCue("I changed my mind")).toBe(true);
    expect(isReopenCartText("actually wait")).toBe(true);
    expect(isReopenCartText("ruko")).toBe(true);
  });

  it("does not reopen on change-to payment switches", () => {
    expect(isReopenCartText("change to cash")).toBe(false);
    expect(isReopenCartText("change to upi")).toBe(false);
    expect(isReopenCartText("switch to counter")).toBe(false);
  });
});

describe("mid-order cart edit intents", () => {
  it("detects remove, clear OOS, substitute, and edit-over-pay", () => {
    expect(isRemoveLineText("remove milk")).toBe(true);
    expect(isRemoveLineText("soap hatao")).toBe(true);
    expect(isRemoveLineText("also 1 lux soap")).toBe(false);
    expect(isClearOosText("skip oos")).toBe(true);
    expect(isClearOosText("out of stock hatao")).toBe(true);
    expect(isSubstituteText("uske jagah atta")).toBe(true);
    expect(isSubstituteText("instead give biscuits")).toBe(true);
    expect(hasCartEditIntent("wait I will pay counter later")).toBe(true);
    expect(hasCartEditIntent("remove soap then counter")).toBe(true);
    expect(hasCartEditIntent("counter")).toBe(false);
  });
});

describe("resolvePayStepTextIntent precedence", () => {
  it("pays on clear method answers and switch phrasing", () => {
    expect(resolvePayStepTextIntent("counter")).toEqual({ kind: "pay", method: "counter" });
    expect(resolvePayStepTextIntent("upi")).toEqual({ kind: "pay", method: "upi" });
    expect(resolvePayStepTextIntent("pay contactless")).toEqual({ kind: "pay", method: "upi" });
    expect(resolvePayStepTextIntent("change to cash")).toEqual({ kind: "pay", method: "counter" });
    expect(resolvePayStepTextIntent("gpay please")).toEqual({ kind: "pay", method: "upi" });
  });

  it("prefers remove / OOS / substitute over payment keywords", () => {
    expect(resolvePayStepTextIntent("remove soap then counter")).toEqual({ kind: "cart_edit" });
    expect(resolvePayStepTextIntent("dont want soap pay counter")).toEqual({ kind: "cart_edit" });
    expect(resolvePayStepTextIntent("hatao milk counter")).toEqual({ kind: "cart_edit" });
    expect(resolvePayStepTextIntent("skip oos then upi")).toEqual({ kind: "cart_edit" });
    expect(resolvePayStepTextIntent("clear oos and pay upi")).toEqual({ kind: "cart_edit" });
    expect(resolvePayStepTextIntent("uske jagah atta")).toEqual({ kind: "cart_edit" });
    expect(resolvePayStepTextIntent("upi after remove milk")).toEqual({ kind: "cart_edit" });
  });

  it("prefers reopen / mind-change over payment keywords", () => {
    expect(resolvePayStepTextIntent("actually wait")).toEqual({ kind: "reopen" });
    expect(resolvePayStepTextIntent("wait I will pay counter later")).toEqual({ kind: "reopen" });
    expect(resolvePayStepTextIntent("cancel upi")).toEqual({ kind: "reopen" });
    expect(resolvePayStepTextIntent("pay later")).toEqual({ kind: "reopen" });
    expect(resolvePayStepTextIntent("not paying yet")).toEqual({ kind: "reopen" });
    expect(resolvePayStepTextIntent("cancel payment")).toEqual({ kind: "reopen" });
  });

  it("leaves order-shaped and unknown phrases unclear (not pay)", () => {
    expect(resolvePayStepTextIntent("also 1 phonepe")).toEqual({ kind: "unclear" });
    expect(resolvePayStepTextIntent("add phonepe recharge")).toEqual({ kind: "unclear" });
    expect(resolvePayStepTextIntent("also 1 lux soap")).toEqual({ kind: "unclear" });
    expect(resolvePayStepTextIntent("Maggi 2")).toEqual({ kind: "unclear" });
  });
});

describe("mergeFollowUp mid-checkout", () => {
  it("appends a new SKU and updates qty on an existing line", () => {
    const stored = [
      { phrase: "One pack milk", gloss: "milk", qty: 1, unit: "packet" as string | null, qtyUnclear: false },
    ];
    const withSoap = mergeFollowUp(
      stored,
      [{ phrase: "lux soap", gloss: "lux soap", qty: 1, unit: null, qtyUnclear: false }],
      "also 1 lux soap",
    );
    expect(withSoap.map((line) => [line.gloss ?? line.phrase, line.qty])).toEqual([
      ["milk", 1],
      ["lux soap", 1],
    ]);
    const bumped = mergeFollowUp(
      stored,
      [{ phrase: "milk", gloss: "milk", qty: 2, unit: null, qtyUnclear: false }],
      "2 milk",
    );
    expect(bumped.map((line) => [line.gloss ?? line.phrase, line.qty])).toEqual([["milk", 2]]);
  });

  it("drops a line when follow qty is 0", () => {
    const stored = [
      { phrase: "milk", gloss: "milk", qty: 2, unit: null, qtyUnclear: false },
      { phrase: "soap", gloss: "lux soap", qty: 1, unit: null, qtyUnclear: false },
    ];
    const next = mergeFollowUp(
      stored,
      [{ phrase: "milk", gloss: "milk", qty: 0, unit: null, qtyUnclear: false }],
      "0 milk",
    );
    expect(next.map((line) => line.gloss)).toEqual(["lux soap"]);
  });
});

describe("applyMidCheckoutEdits", () => {
  const milk = { phrase: "One pack milk", gloss: "milk", qty: 1, unit: "packet" as string | null, qtyUnclear: false };
  const rice = { phrase: "1 rice", gloss: "rice", qty: 1, unit: null, qtyUnclear: false };
  const soap = { phrase: "lux soap", gloss: "lux soap", qty: 1, unit: null, qtyUnclear: false };

  it("removes a named line", () => {
    const next = applyMidCheckoutEdits({
      stored: [milk, soap],
      follow: [{ phrase: "soap", gloss: "lux soap", qty: 1, unit: null, qtyUnclear: false }],
      drafts: [
        { decision: "accept", rawPhrase: milk.phrase, productName: "Milk" },
        { decision: "accept", rawPhrase: soap.phrase, productName: "Lux Soap" },
      ],
      text: "remove soap",
    });
    expect(next.map((line) => line.gloss)).toEqual(["milk"]);
  });

  it("clears OOS hold lines", () => {
    const next = applyMidCheckoutEdits({
      stored: [milk, rice],
      follow: [],
      drafts: [
        { decision: "accept", rawPhrase: milk.phrase, productName: "Milk" },
        { decision: "hold", rawPhrase: rice.phrase, productName: "Rice 1kg" },
      ],
      text: "skip oos",
    });
    expect(next.map((line) => line.gloss)).toEqual(["milk"]);
  });

  it("substitutes an OOS line with a new SKU", () => {
    const next = applyMidCheckoutEdits({
      stored: [milk, rice],
      follow: [{ phrase: "atta", gloss: "atta", qty: 1, unit: null, qtyUnclear: false }],
      drafts: [
        { decision: "accept", rawPhrase: milk.phrase, productName: "Milk" },
        { decision: "hold", rawPhrase: rice.phrase, productName: "Rice 1kg" },
      ],
      text: "uske jagah atta",
    });
    expect(next.map((line) => [line.gloss ?? line.phrase, line.qty])).toEqual([
      ["milk", 1],
      ["atta", 1],
    ]);
  });

  it("changes qty on an existing line", () => {
    const next = applyMidCheckoutEdits({
      stored: [milk, soap],
      follow: [{ phrase: "milk", gloss: "milk", qty: 3, unit: null, qtyUnclear: false }],
      drafts: [
        { decision: "accept", rawPhrase: milk.phrase, productName: "Milk" },
        { decision: "accept", rawPhrase: soap.phrase, productName: "Lux Soap" },
      ],
      text: "3 milk",
    });
    expect(next.map((line) => [line.gloss ?? line.phrase, line.qty])).toEqual([
      ["milk", 3],
      ["lux soap", 1],
    ]);
  });

  it("stacks remove then qty when stored is the current cart (not the original list)", () => {
    // After "remove soap", live drafts are milk+rice only — next "3 milk" must not revive soap.
    const afterRemove = applyMidCheckoutEdits({
      stored: [milk, rice, soap],
      follow: [{ phrase: "soap", gloss: "lux soap", qty: 1, unit: null, qtyUnclear: false }],
      drafts: [
        { decision: "accept", rawPhrase: milk.phrase, productName: "Milk" },
        { decision: "hold", rawPhrase: rice.phrase, productName: "Rice 1kg" },
        { decision: "accept", rawPhrase: soap.phrase, productName: "Lux Soap" },
      ],
      text: "remove soap",
    });
    expect(afterRemove.map((line) => line.gloss)).toEqual(["milk", "rice"]);

    const afterQty = applyMidCheckoutEdits({
      stored: afterRemove,
      follow: [{ phrase: "milk", gloss: "milk", qty: 3, unit: null, qtyUnclear: false }],
      drafts: [
        { decision: "accept", rawPhrase: milk.phrase, productName: "Milk" },
        { decision: "hold", rawPhrase: rice.phrase, productName: "Rice 1kg" },
      ],
      text: "3 milk",
    });
    expect(afterQty.map((line) => [line.gloss ?? line.phrase, line.qty])).toEqual([
      ["milk", 3],
      ["rice", 1],
    ]);

    const afterClear = applyMidCheckoutEdits({
      stored: afterQty,
      follow: [],
      drafts: [
        { decision: "accept", rawPhrase: milk.phrase, productName: "Milk" },
        { decision: "hold", rawPhrase: rice.phrase, productName: "Rice 1kg" },
      ],
      text: "skip oos",
    });
    expect(afterClear.map((line) => [line.gloss ?? line.phrase, line.qty])).toEqual([["milk", 3]]);
  });
});

describe("isDoneOrderingText", () => {
  it("detects clear no / done / make-bill answers", () => {
    expect(isDoneOrderingText("no")).toBe(true);
    expect(isDoneOrderingText("Nope")).toBe(true);
    expect(isDoneOrderingText("done")).toBe(true);
    expect(isDoneOrderingText("that's all")).toBe(true);
    expect(isDoneOrderingText("bas")).toBe(true);
    expect(isDoneOrderingText("make the bill")).toBe(true);
    expect(isDoneOrderingText("बिल बनाओ")).toBe(true);
  });

  it("does not treat adds, removes, or pay methods as done", () => {
    expect(isDoneOrderingText("also 2 milk")).toBe(false);
    expect(isDoneOrderingText("no more milk")).toBe(false);
    expect(isDoneOrderingText("remove maggi")).toBe(false);
    expect(isDoneOrderingText("counter")).toBe(false);
    expect(isDoneOrderingText("upi")).toBe(false);
    expect(isDoneOrderingText("")).toBe(false);
  });
});
