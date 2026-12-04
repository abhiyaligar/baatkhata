import { describe, expect, it } from "vitest";
import {
  hasCartEditIntent,
  isClearOosText,
  isSubstituteText,
} from "../lib/payment-choice";
import { applyMidCheckoutEdits } from "../lib/agent/extract";

/**
 * Bill-pane chips send these exact mid-order texts through /api/inbound.
 * Keep them wired to the existing payment-choice parsers.
 */
describe("OOS bill pane chip actions", () => {
  const milk = { phrase: "1 milk", gloss: "milk", qty: 1, unit: null, qtyUnclear: false };
  const rice = { phrase: "1 rice", gloss: "rice", qty: 1, unit: null, qtyUnclear: false };

  it("Skip all OOS chip text clears holds without touching accept lines", () => {
    expect(isClearOosText("skip oos")).toBe(true);
    expect(hasCartEditIntent("skip oos")).toBe(true);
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

  it("substitute chip text swaps the OOS line via existing mid-order path", () => {
    const text = "uske jagah Daawat Traditional Basmati 1kg";
    expect(isSubstituteText(text)).toBe(true);
    expect(hasCartEditIntent(text)).toBe(true);
    const next = applyMidCheckoutEdits({
      stored: [milk, rice],
      follow: [
        {
          phrase: "Daawat Traditional Basmati 1kg",
          gloss: "Daawat Traditional Basmati 1kg",
          qty: 1,
          unit: null,
          qtyUnclear: false,
        },
      ],
      drafts: [
        { decision: "accept", rawPhrase: milk.phrase, productName: "Milk" },
        { decision: "hold", rawPhrase: rice.phrase, productName: "Rice 1kg" },
      ],
      text,
    });
    expect(next.map((line) => line.gloss ?? line.phrase)).toEqual([
      "milk",
      "Daawat Traditional Basmati 1kg",
    ]);
  });
});
