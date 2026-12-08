import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Step = (messages: Msg[]) => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];
let seen: Msg[][] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    async chat(body: { messages: Msg[] }) {
      seen.push(body.messages.map((m) => ({ ...m })));
      const step = script.shift();
      if (!step) throw new Error("unscripted chat call");
      const out = step(body.messages);
      const toolCalls = out.tool
        ? [{ id: `call_${seen.length}`, type: "function", function: { name: out.tool.name, arguments: JSON.stringify(out.tool.args) } }]
        : [];
      return {
        content: out.content,
        finishReason: "stop",
        toolCalls,
        message: { role: "assistant", content: out.content || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
        raw: {},
      };
    },
  };
});

vi.mock("../lib/agent/read", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  async ocrImageText() {
    return "PARLE-G Glucose Biscuits 799 g MRP Rs 80";
  },
}));

// The pack-photo read: the label of the report's photo rows (Parle-G, 799 g, ₹80, no barcode).
vi.mock("../lib/owner-vision-sku", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    async extractDraftSkuFromImage() {
      return { name: "Parle-G Glucose Biscuits", pack: "799 g", mrp_rupees: 80, barcode: null, aliases: [] };
    },
  };
});

import { runOwnerAssistant } from "../lib/owner-assistant";
import {
  askMissingDraftFields,
  confirmDraftReady,
  languageRewriteNudge,
  ownerConfirmHint,
  photoPromptFallback,
  replyLanguageMismatch,
  resolveOwnerReplyLanguage,
  unpreparedConfirmMessage,
} from "../lib/owner-assistant-language";
import { SHOP_ID, resetOrders } from "./helpers/transcript";

const HINGLISH_WORDS = /\b(hai|nahi|karo|kar|ka|ki|ke|mein|aur|bhej|batao|padha|dikha|banaunga|chahiye)\b/i;

async function ask(text: string, preferred: "en" | "hinglish" | "hi" | "kn" | "kanglish" | "malayalish") {
  return runOwnerAssistant(SHOP_ID, [], text, null, { preferred_language: preferred });
}

beforeEach(async () => {
  script = [];
  seen = [];
  await resetOrders();
  // clear any /language lock left by an earlier test
  script = [];
  await ask("/language auto", "en");
});

describe("English detection gaps from the report", () => {
  it.each([
    "export udhaar as csv",
    "top 3 udhaar customers",
    "total udhar pending",
    "received 200 from Abhi towards udhaar",
    "remind Harish Gowda about his udhaar",
    "approve Abhi's order",
    "nudge Abhi",
    "mornign brief pls",
    "create a new product from this pack label",
    "what product is this?",
  ])("'%s' is answered in English even when the saved default is Hinglish", (text) => {
    expect(resolveOwnerReplyLanguage(text, [], "hinglish", false)).toBe("en");
  });

  it.each(["saare counter orders approve kar do", "sale lagao kis cheez pe", "total udhar kitna hai"])(
    "'%s' stays Hinglish",
    (text) => {
      expect(resolveOwnerReplyLanguage(text, [], "en", false)).toBe("hinglish");
    },
  );

  it("the /language lock still beats detection", () => {
    expect(resolveOwnerReplyLanguage("export udhaar as csv", [], "kn", true)).toBe("kn");
    expect(resolveOwnerReplyLanguage("saare orders approve kar do", [], "en", true)).toBe("en");
  });
});

describe("pack-photo and confirm templates follow the reply language", () => {
  it("English photo replies have no Hinglish words", () => {
    const draft = { name: "Parle-G Glucose Biscuits", pack: "799 g", mrp_rupees: 80, barcode: null, aliases: [] };
    for (const text of [
      askMissingDraftFields(["barcode"], "en", draft),
      confirmDraftReady(draft, "en"),
      photoPromptFallback("en"),
      ownerConfirmHint("en", "Record a bill"),
      unpreparedConfirmMessage("en"),
    ]) {
      expect(text).not.toMatch(HINGLISH_WORDS);
    }
  });

  it("Hinglish replies have Hinglish confirm and help text, not English", () => {
    expect(ownerConfirmHint("hinglish", "Bill likhna hai")).toBe("Bill likhna hai. UI mein Confirm karo ya haan likho.");
    expect(unpreparedConfirmMessage("hinglish")).toMatch(HINGLISH_WORDS);
  });

  it("a pack photo with an English caption gets an English reply (report photo rows 5 and 7)", async () => {
    const result = await runOwnerAssistant(SHOP_ID, [], "what product is this?", "data:image/png;base64,AAAA", { preferred_language: "hinglish" });
    expect(result.message).toContain("Parle-G Glucose Biscuits");
    expect(result.message).not.toMatch(HINGLISH_WORDS);
  });

  it("a Hinglish pack photo caption still gets Hinglish", async () => {
    const result = await runOwnerAssistant(SHOP_ID, [], "is packet ka photo hai, naya item banao", "data:image/png;base64,AAAA", { preferred_language: "en" });
    expect(result.message).toMatch(/Pack se barcode/);
  });
});

describe("replyLanguageMismatch", () => {
  it("flags the report's wrong-language and mixed replies", () => {
    expect(replyLanguageMismatch("Udhaar ki CSV file ready hai. Ye link 10 minutes tak kaam karega:", "en")).toBe(true);
    expect(replyLanguageMismatch("Top 3 udhaar customers ye hain: Harish Gowda: ₹2427.00", "en")).toBe(true);
    expect(
      replyLanguageMismatch("No orders are currently held at the counter, but there are 4 orders waiting for approval. Should I approve those as well?", "hinglish"),
    ).toBe(true);
    expect(replyLanguageMismatch("ಕಳೆದ 7 ದಿನಗಳಲ್ಲಿ (Dec 2 toDate Dec 8) ನಿಮ್ಮ ಒಟ್ಟು ಲಾಭ ₹1062.75 ಆಗಿದೆ", "kn")).toBe(true);
    expect(replyLanguageMismatch("1. Coca-Cola 750ml: 0 on hand (Out of stock) - Draft pending (12) - 71% confidence (sales are rising)\nEe items stock kadime ide", "kanglish")).toBe(true);
    expect(replyLanguageMismatch("Ee aazhcha total laabham ₹1062.75 aanu, margin 15% ആണ്.", "malayalish")).toBe(true);
  });

  it("accepts good replies with product names and SKU codes", () => {
    expect(replyLanguageMismatch("Today: sales ₹0.00 (0 units sold). Orders recorded: 0, worth ₹0.00.", "en")).toBe(false);
    expect(replyLanguageMismatch("Aaj ₹3146.00 ki bikri hui, 4 orders aaye hain. Parle-G (BISCUIT) ka stock 137 hai.", "hinglish")).toBe(false);
    expect(replyLanguageMismatch("ಈ ಕೆಳಗಿನ ಐಟಂಗಳ ಸ್ಟಾಕ್ ಕಡಿಮೆ ಇದೆ: Coca-Cola 750ml (BEV-COKE): ಸ್ಟಾಕ್ ಇಲ್ಲ (0).", "kn")).toBe(false);
    expect(replyLanguageMismatch("Ee aazhcha (last 7 days) total laabham ₹1062.75 aanu. Margin 15% aanu.", "malayalish")).toBe(false);
    expect(replyLanguageMismatch("Ee items stock kadime ide: Coca-Cola 750ml: 0 ide, Colgate: 0 ide", "kanglish")).toBe(false);
  });
});

describe("a reply in the wrong language is regenerated once", () => {
  it("row 57: 'export udhaar as csv' answered in Hinglish is rewritten in English", async () => {
    script = [
      () => ({ content: "Udhaar ki CSV file ready hai. Ye link 10 minutes tak kaam karega." }),
      () => ({ content: "The udhaar CSV file is ready. The link works for 10 minutes." }),
    ];
    const result = await ask("export udhaar as csv", "hinglish");
    expect(result.message).toBe("The udhaar CSV file is ready. The link works for 10 minutes.");
    expect(JSON.stringify(seen.at(-1))).toContain(languageRewriteNudge("en"));
  });

  it("row 155: a Hinglish request answered in English is rewritten in Hinglish", async () => {
    script = [
      () => ({ content: "No orders are currently held at the counter, but there are 4 orders waiting for approval." }),
      () => ({ content: "Counter par koi order held nahi hai, lekin 4 orders approval ke liye ruke hain." }),
    ];
    const result = await ask("saare counter orders approve kar do", "en");
    expect(result.message).toMatch(/Counter par koi order/);
  });

  it("the Kannada 'toDate' reply is rewritten, and the lock keeps the language", async () => {
    await ask("/language kn", "en");
    script = [
      () => ({ content: "ಕಳೆದ 7 ದಿನಗಳಲ್ಲಿ (Dec 2 toDate Dec 8) ನಿಮ್ಮ ಒಟ್ಟು ಲಾಭ ₹1062.75 ಆಗಿದೆ." }),
      () => ({ content: "ಕಳೆದ 7 ದಿನಗಳಲ್ಲಿ (Dec 2 ರಿಂದ Dec 8) ನಿಮ್ಮ ಒಟ್ಟು ಲಾಭ ₹1062.75 ಆಗಿದೆ." }),
    ];
    const result = await ask("explain in one line what you can do for my shop", "en");
    expect(result.message).toContain("ರಿಂದ");
    expect(JSON.stringify(seen.at(-1))).toContain("Kannada in Kannada script only");
  });

  it("a correct reply is not regenerated", async () => {
    script = [() => ({ content: "I can check stock, sales and udhaar for your shop." })];
    const result = await ask("explain in one line what you can do for my shop", "en");
    expect(result.message).toBe("I can check stock, sales and udhaar for your shop.");
    expect(seen).toHaveLength(1);
  });

  it("asks only once, then keeps the reply so no facts are lost", async () => {
    script = [
      () => ({ content: "Udhaar ki CSV file ready hai. Ye link 10 minutes tak kaam karega." }),
      () => ({ content: "CSV file ready hai. Link 10 minutes tak kaam karega." }),
    ];
    const result = await ask("export udhaar as csv", "hinglish");
    expect(seen).toHaveLength(2);
    expect(result.message).toContain("10 minutes");
  });
});
