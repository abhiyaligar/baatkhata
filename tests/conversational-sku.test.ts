import { describe, expect, it } from "vitest";
import { fallbackBody, proseAgrees } from "../lib/agent/reply";
import { nativeTag } from "../lib/languages";
import {
  OWNER_SKU_TOOLS,
  claimsWriteSuccess,
  hasSuccessfulWrite,
  stripAssistantMarkdown,
} from "../lib/owner-assistant";
import { pathRequiresOwnerAuth } from "../lib/owner-auth";
import { missingCreateFields } from "../lib/products";

describe("natural counter prompts", () => {
  it("asks for an order list in plain language and can name SKUs", () => {
    const plain = fallbackBody({
      language: "hinglish",
      purpose: "ask_list",
      lines: [],
      totalPaise: 0,
    });
    expect(plain).toContain("Aaj kya order karna hai?");
    expect(plain.toLowerCase()).not.toMatch(/^list bhejiye/);

    const withHints = fallbackBody({
      language: "hinglish",
      purpose: "ask_list",
      lines: [],
      totalPaise: 0,
      catalogueHints: ["Maggi 12-pack", "Colgate Red 200g"],
    });
    expect(withHints).toContain("Maggi 12-pack");
    expect(withHints).toContain("Colgate Red 200g");
    expect(proseAgrees(withHints, {
      language: "hinglish",
      purpose: "ask_list",
      lines: [],
      totalPaise: 0,
      catalogueHints: ["Maggi 12-pack", "Colgate Red 200g"],
    }).ok).toBe(true);
  });

  it("keeps Hindi name asks conversational", () => {
    const body = fallbackBody({ language: "hi", purpose: "needs_name", lines: [], totalPaise: 0 });
    expect(body).toContain("नमस्ते");
    expect(body).toMatch(/नाम|बुलाएँ/);
    expect(proseAgrees(body, { language: "hi", purpose: "needs_name", lines: [], totalPaise: 0 }).ok).toBe(true);
  });

  it("does not append payment UPI tags onto ask_list for Tamil / Tanglish / Malayalish", () => {
    for (const language of ["ta", "tanglish", "malayalish", "telgish", "gujlish"] as const) {
      const body = fallbackBody({
        language,
        purpose: "ask_list",
        lines: [],
        totalPaise: 0,
        catalogueHints: ["Atta 5kg", "Colgate Red 200g"],
      });
      const orderQuestion: Record<string, string> = {
        gujlish: "Aaj kya order karna hai?",
        ta: "இன்று என்ன வேண்டும்?",
        tanglish: "Inniku enna venum?",
        malayalish: "Innu enthaanu venam?",
        telgish: "Ee roju em kavali?",
      };
      expect(body).toContain(orderQuestion[language]);
      expect(body).toContain("Atta 5kg");
      expect(body.toLowerCase()).not.toMatch(/upi/);
      expect(body).not.toContain("கவுண்டர்");
      expect(body.toLowerCase()).not.toMatch(/counteril|counterla|counter alli|counter daggara|counter par/);
    }
  });

  it("still appends native payment tags on payment_choice", () => {
    const body = fallbackBody({
      language: "ta",
      purpose: "payment_choice",
      lines: [
        {
          rawPhrase: "colgate",
          sku: "COLGATE-RED",
          name: "Colgate Red 200g",
          qty: 1,
          fulfilledQty: 1,
          pricePaise: 5500,
          lineTotalPaise: 5500,
          decision: "accept",
        },
      ],
      totalPaise: 5500,
    });
    expect(body).toContain("UPI");
    expect(body).toContain(nativeTag("ta"));
  });

  it("asks anything-else without quoting a bill total", () => {
    const facts = {
      language: "hinglish" as const,
      purpose: "ask_anything_else" as const,
      lines: [
        {
          rawPhrase: "maggi",
          sku: "MAGGI-12",
          name: "Maggi 12-pack",
          qty: 2,
          fulfilledQty: 2,
          pricePaise: 12000,
          lineTotalPaise: 24000,
          decision: "accept" as const,
        },
      ],
      totalPaise: 24000,
    };
    const body = fallbackBody(facts);
    expect(body).toMatch(/2 Maggi 12-pack/);
    expect(body.toLowerCase()).toMatch(/aur kuch|bill/);
    expect(body).not.toMatch(/₹/);
    expect(proseAgrees(body, facts).ok).toBe(true);
  });
});

describe("owner SKU tools", () => {
  it("exposes create, update, bulk, link, and undo tools the model can call", () => {
    const names = OWNER_SKU_TOOLS.map((tool) => tool.function.name).sort();
    expect(names).toEqual(
      [
        "adjust_stock",
        "bulk_import_skus",
        "bulk_price_change",
        "bulk_retire_skus",
        "bulk_set_substitute_groups",
        "bulk_update_aliases",
        "create_purchase_order",
        "create_sku",
        "daily_sales",
        "draft_vendor_email",
        "get_sku",
        "link_vendor_sku",
        "list_recent_orders",
        "list_skus",
        "list_stock_alerts",
        "list_vendors",
        "restock_matching",
        "restock_sku",
        "search_products",
        "undo_last_change",
        "update_sku",
      ].sort(),
    );
    const create = OWNER_SKU_TOOLS.find((tool) => tool.function.name === "create_sku");
    expect(create?.function.parameters).toBeTruthy();
    expect(JSON.stringify(create?.function.parameters)).toContain("price_rupees");
    const retire = OWNER_SKU_TOOLS.find((tool) => tool.function.name === "bulk_retire_skus");
    expect(JSON.stringify(retire?.function.parameters)).toContain("skus");
    const bulk = OWNER_SKU_TOOLS.find((tool) => tool.function.name === "bulk_import_skus");
    expect(JSON.stringify(bulk?.function.parameters)).toContain("items");
    const link = OWNER_SKU_TOOLS.find((tool) => tool.function.name === "link_vendor_sku");
    expect(JSON.stringify(link?.function.parameters)).toContain("vendor_name");
  });

  it("lists missing create fields before writing", () => {
    expect(missingCreateFields({})).toEqual(["sku", "name", "price_rupees"]);
    expect(missingCreateFields({ sku: "SOAP", name: "Soap", price_rupees: 10 })).toEqual([]);
    expect(missingCreateFields({ sku: "SOAP", name: "Soap", price_paise: 1000 })).toEqual([]);
  });

  it("gates the product and assistant APIs behind the owner PIN", () => {
    const empty = new URLSearchParams();
    expect(pathRequiresOwnerAuth("/api/products", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/products/MAGGI-12", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/owner/assistant", empty)).toBe(true);
  });

  it("detects hallucinated create success without tool writes", () => {
    expect(
      claimsWriteSuccess("SKU PARLE-G-QA-IMG-02 created successfully: Name Parle-G, Price ₹10.00"),
    ).toBe(true);
    expect(claimsWriteSuccess("Imported 3 SKUs successfully into the catalogue")).toBe(true);
    expect(claimsWriteSuccess("Linked MAGGI-12 to Sharma Wholesale")).toBe(true);
    expect(claimsWriteSuccess("What price should I use for this pack?")).toBe(false);
    expect(hasSuccessfulWrite([])).toBe(false);
    expect(hasSuccessfulWrite([{ name: "list_skus", ok: true, summary: "Listed 3" }])).toBe(false);
    expect(hasSuccessfulWrite([{ name: "create_sku", ok: true, summary: "Created X" }])).toBe(true);
    expect(hasSuccessfulWrite([{ name: "bulk_retire_skus", ok: true, summary: "Retired 2 SKUs" }])).toBe(true);
    expect(hasSuccessfulWrite([{ name: "bulk_import_skus", ok: true, summary: "Imported 2" }])).toBe(true);
    expect(hasSuccessfulWrite([{ name: "undo_last_change", ok: true, summary: "Deactivated X" }])).toBe(true);
    expect(stripAssistantMarkdown("**SKU:** PARLE-G · **Price:** ₹6")).toBe("SKU: PARLE-G · Price: ₹6");
  });
});
