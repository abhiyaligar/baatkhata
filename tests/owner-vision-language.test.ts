import { describe, expect, it } from "vitest";
import {
  askMissingDraftFields,
  detectOwnerReplyLanguage,
  encodeDraftMarker,
  honestNoWriteMessage,
  ownerCancelledMessage,
  ownerConfirmHint,
  ownerLanguageSystemAddon,
  ownerNoPendingMessage,
  parseDraftMarker,
  resolveOwnerReplyLanguage,
  toOwnerReplyLanguage,
} from "../lib/owner-assistant-language";
import {
  draftToProductInput,
  formatDraftSummary,
  mergeDraftFromOwnerText,
  missingCreateFromDraft,
  missingDraftFields,
  sanitizeDraftSku,
} from "../lib/owner-vision-sku";

describe("owner vision draft SKU", () => {
  it("sanitizes pack fields and drops invented barcodes", () => {
    const draft = sanitizeDraftSku({
      name: "  Parle-G ",
      pack: "60g",
      mrp_rupees: "₹5",
      barcode: "8901234567890",
      aliases: ["parle", "पारले"],
    });
    expect(draft).toEqual({
      name: "Parle-G",
      pack: "60g",
      mrp_rupees: 5,
      barcode: "8901234567890",
      aliases: ["Parle-G", "parle", "पारले"],
    });
    expect(missingDraftFields(draft)).toEqual([]);
    expect(sanitizeDraftSku({ barcode: "12" }).barcode).toBeNull();
  });

  it("lists only missing draft fields", () => {
    expect(
      missingDraftFields(
        sanitizeDraftSku({ name: "Lux", pack: null, mrp_rupees: 10, barcode: null, aliases: [] }),
      ),
    ).toEqual(["pack", "barcode"]);
  });

  it("maps draft into create_sku ProductInput", () => {
    const input = draftToProductInput(
      sanitizeDraftSku({
        name: "Maggi",
        pack: "12 pcs",
        mrp_rupees: 14,
        barcode: "8901058000123",
        aliases: ["maggi noodles"],
      }),
    );
    expect(input.sku).toBe("8901058000123");
    expect(input.name).toBe("Maggi 12 pcs");
    expect(input.price_rupees).toBe(14);
    expect(input.unit).toBe("pcs");
    expect(input.aliases).toContain("8901058000123");
    expect(missingCreateFromDraft(sanitizeDraftSku({ name: "X", pack: "1", mrp_rupees: 2, barcode: "12345678", aliases: [] }))).toEqual([]);
  });

  it("slugs sku from name when barcode is absent", () => {
    const input = draftToProductInput(
      sanitizeDraftSku({
        name: "Colgate Red",
        pack: "200g",
        mrp_rupees: 55,
        barcode: null,
        aliases: [],
      }),
    );
    expect(input.sku).toBe("COLGATE-RED-200G");
    expect(formatDraftSummary(sanitizeDraftSku({ name: "Colgate Red", pack: "200g", mrp_rupees: 55, barcode: null, aliases: [] }))).toContain(
      "mrp=₹55",
    );
  });

  it("merges owner corrections into a partial draft", () => {
    const merged = mergeDraftFromOwnerText(
      sanitizeDraftSku({ name: "Lux Soap", pack: null, mrp_rupees: null, barcode: null, aliases: [] }),
      "pack: 100g, MRP 25, barcode 8901001122334",
    );
    expect(merged.pack).toBe("100g");
    expect(merged.mrp_rupees).toBe(25);
    expect(merged.barcode).toBe("8901001122334");
    expect(missingDraftFields(merged)).toEqual([]);
  });
});

describe("owner assistant language", () => {
  it("maps Counter language ids onto Owner reply paths", () => {
    expect(detectOwnerReplyLanguage("onda lux soap maata")).toBe("kanglish");
    expect(detectOwnerReplyLanguage("ಒಂದು ಸೋಪ್")).toBe("kn");
    expect(detectOwnerReplyLanguage("yeh pack ka MRP 10 hai")).toBe("hinglish");
    expect(detectOwnerReplyLanguage("नाम बताइए")).toBe("hi");
    expect(toOwnerReplyLanguage("ta")).toBe("ta");
    expect(toOwnerReplyLanguage("bn")).toBe("hinglish");
    expect(resolveOwnerReplyLanguage("", [{ role: "user", content: "onda pack size heli" }])).toBe("kanglish");
    expect(resolveOwnerReplyLanguage("", [], "kn")).toBe("kn");
    expect(resolveOwnerReplyLanguage("!!!", [], "kanglish")).toBe("kanglish");
  });

  it("keeps Kanglish/Kannada threads across weak English confirms (never flip to Hindi)", () => {
    const history = [{ role: "user", content: "onda lux soap maata beku" }];
    expect(resolveOwnerReplyLanguage("yes", history, "hi")).toBe("kanglish");
    expect(resolveOwnerReplyLanguage("make it 50", history, "hi")).toBe("kanglish");
    expect(resolveOwnerReplyLanguage("onda soap beku", [], "hi")).toBe("kanglish");
    expect(resolveOwnerReplyLanguage("ಒಂದು ಸೋಪ್", [], "hi")).toBe("kn");
    expect(resolveOwnerReplyLanguage("नाम बताइए", [{ role: "user", content: "onda soap beku" }], "kanglish")).toBe(
      "hi",
    );
  });

  it("asks only for missing draft fields in Hinglish / Kannada", () => {
    const draft = sanitizeDraftSku({
      name: "Parle-G",
      pack: "60g",
      mrp_rupees: null,
      barcode: null,
      aliases: [],
    });
    const hinglish = askMissingDraftFields(["mrp", "barcode"], "hinglish", draft);
    expect(hinglish).toMatch(/MRP/);
    expect(hinglish).toMatch(/barcode/);
    expect(hinglish).not.toMatch(/pack size/);
    expect(hinglish).toContain("[draft");

    const kn = askMissingDraftFields(["mrp"], "kn", draft);
    expect(kn).toMatch(/MRP/);
    expect(kn).toMatch(/ಪ್ಯಾಕ್|ಓದಿದ್ದು|ಸ್ಪಷ್ಟ/);

    const kanglish = askMissingDraftFields(["barcode"], "kanglish", draft);
    expect(kanglish.toLowerCase()).toContain("barcode");
    expect(kanglish.toLowerCase()).toMatch(/agilla|heli|create/);
  });

  it("round-trips draft markers in assistant asks", () => {
    const draft = sanitizeDraftSku({
      name: "Parle-G",
      pack: "60g",
      mrp_rupees: 5,
      barcode: null,
      aliases: [],
    });
    const marker = encodeDraftMarker(draft);
    const parsed = parseDraftMarker(`Padha: Parle-G. ${marker}`);
    expect(parsed?.name).toBe("Parle-G");
    expect(parsed?.pack).toBe("60g");
    expect(parsed?.mrp_rupees).toBe(5);
    expect(parsed?.barcode).toBeNull();
  });

  it("localizes honest no-write and system language addons", () => {
    expect(honestNoWriteMessage("hinglish").toLowerCase()).toMatch(/save nahi/);
    expect(honestNoWriteMessage("kn")).toMatch(/save/);
    expect(ownerLanguageSystemAddon("kanglish").toLowerCase()).toContain("kanglish");
    expect(ownerLanguageSystemAddon("hi")).toMatch(/Hindi|देवनागरी|Devanagari/i);
  });

  it("localizes cancel / no-pending / confirm hints for kn and kanglish", () => {
    expect(ownerCancelledMessage("kanglish").toLowerCase()).toMatch(/cancel|agilla/);
    expect(ownerCancelledMessage("kanglish")).not.toMatch(/दुकान|रद्द/);
    expect(ownerNoPendingMessage("kn")).toMatch(/pending|Confirm|stock/i);
    expect(ownerConfirmHint("kanglish", "SOAP-LUX → 12").toLowerCase()).toMatch(/confirm|haan/);
    expect(ownerConfirmHint("hi", "SKU")).toMatch(/हाँ|Confirm/);
  });
});
