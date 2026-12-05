import { describe, expect, it } from "vitest";
import { fallbackBody, proseAgrees, type ReplyFacts } from "../lib/agent/reply";
import { formatVendorPoMessage } from "../lib/channels";
import { hasPaymentPrompt, ownerReorderMessage, ownerReorderResolvedMessage } from "../lib/owner-messages";
import type { LanguageId } from "../lib/languages";

const owner = {
  sku: "BRUSH-1",
  suggestedQty: 6,
  daysCover: 1.5,
  avgDaily: 2,
  confidence: 0.8,
  lineCostPaise: 12000,
  autoCreated: false,
};

function facts(language: LanguageId): ReplyFacts {
  return { language, purpose: "owner_reorder", lines: [], totalPaise: 12000, owner };
}

const LANGS: LanguageId[] = ["hi", "hinglish", "kn", "kanglish", "te", "ta", "mr", "bn"];

describe("owner reorder templates", () => {
  for (const language of LANGS) {
    it(`never asks a payment question (${language})`, () => {
      const body = fallbackBody(facts(language));
      expect(hasPaymentPrompt(body)).toBe(false);
      expect(body).toContain("BRUSH-1");
      expect(proseAgrees(body, facts(language)).ok).toBe(true);
    });
  }

  it("uses unit words and never kilo for a unit count", () => {
    expect(ownerReorderMessage("hi", owner)).toContain("6 यूनिट");
    expect(ownerReorderMessage("hi", owner)).not.toContain("किलो");
    expect(ownerReorderMessage("hinglish", owner)).toContain("6 units");
    expect(ownerReorderMessage("kn", owner)).not.toContain("किलो");
  });

  it("is a fixed template: same input, same text, no misspelt counter", () => {
    expect(ownerReorderMessage("hi", owner)).toBe(ownerReorderMessage("hi", owner));
    for (const language of LANGS) {
      const body = fallbackBody(facts(language)) + ownerReorderResolvedMessage("hi", "X", "confirmed");
      expect(body).not.toMatch(/कौंटर|कंटर/);
    }
  });

  it("resolved messages carry no payment prompt", () => {
    for (const status of ["confirmed", "rejected"] as const) {
      for (const language of ["hi", "hinglish", "kn", "kanglish"] as const) {
        expect(hasPaymentPrompt(ownerReorderResolvedMessage(language, "BRUSH-1", status))).toBe(false);
      }
    }
  });

  it("vendor PO text has no payment question", () => {
    const text = formatVendorPoMessage({
      shopName: "Shop",
      vendorName: "Vendor",
      sku: "BRUSH-1",
      productName: "Brush",
      qty: 6,
      unit: "unit",
      lineCostDisplay: "₹120.00",
      reorderId: "r1",
    } as Parameters<typeof formatVendorPoMessage>[0]);
    expect(hasPaymentPrompt(text)).toBe(false);
  });
});
