import { describe, expect, it } from "vitest";
import { mergeFollowUp } from "../lib/agent/extract";
import { isReopenCartText, paymentMethodFromText } from "../lib/payment-choice";

describe("paymentMethodFromText", () => {
  it("maps counter and upi answers", () => {
    expect(paymentMethodFromText("counter")).toBe("counter");
    expect(paymentMethodFromText("UPI")).toBe("upi");
    expect(paymentMethodFromText("gpay please")).toBe("upi");
    expect(paymentMethodFromText("Maggi 2")).toBeNull();
    expect(paymentMethodFromText("also 1 lux soap")).toBeNull();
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
});
