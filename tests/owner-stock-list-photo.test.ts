import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock((await orig()) as Record<string, unknown>));

let ocr = "";
let ocrError: Error | null = null;
vi.mock("../lib/agent/read", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  async ocrImageText() {
    if (ocrError) throw ocrError;
    return ocr;
  },
}));

const draftExtract = vi.fn();
vi.mock("../lib/owner-vision-sku", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    async extractDraftSkuFromImage(...args: unknown[]) {
      draftExtract(...args);
      return { name: null, pack: null, mrp_rupees: null, barcode: null, aliases: [] };
    },
  };
});

import { runOwnerAssistant, type OwnerChatTurn } from "../lib/owner-assistant";
import { stripDraftMarker, encodeDraftMarker, parseDraftMarker } from "../lib/owner-assistant-language";
import { parseStockList } from "../lib/owner-stock-list";
import { SHOP_ID, resetOrders } from "./helpers/transcript";

const PHOTO = "data:image/jpeg;base64,AAAA";
const NOTE = "New Stock\n1) parle +70\n2) Aashirvad Atta 5kg +20";

beforeEach(async () => {
  ocr = NOTE;
  ocrError = null;
  draftExtract.mockClear();
  await resetOrders();
});

describe("parseStockList", () => {
  it.each([
    ["plain", NOTE],
    ["markdown bold and bullets", "**New Stock**\n\n- 1) **parle** +70\n- 2) **Aashirvad Atta 5kg** +20\n"],
    ["heading marks and CRLF", "# New Stock\r\n1) parle +70\r\n2) Aashirvad Atta 5kg +20"],
    ["no header", "parle +70\nAashirvad Atta 5kg +20"],
    ["spaces around plus", "New Stock\n1. parle + 70\n2. Aashirvad Atta 5kg + 20"],
    ["Kannada digits", "New Stock\n೧) parle +೭೦\n೨) Aashirvad Atta 5kg +೨೦"],
  ])("reads the note: %s", (_name, text) => {
    const parsed = parseStockList(text);
    expect(parsed.isStockList).toBe(true);
    expect(parsed.lines.map((l) => [l.name, l.qty])).toEqual([
      ["parle", 70],
      ["Aashirvad Atta 5kg", 20],
    ]);
  });

  it("reports subtraction and decimal lines instead of applying them", () => {
    const parsed = parseStockList("parle +70\nAashirvad Atta 5kg -5\nsugar +2.5");
    expect(parsed.lines.map((l) => [l.name, l.qty])).toEqual([["parle", 70]]);
    expect(parsed.skipped).toEqual(["Aashirvad Atta 5kg -5", "sugar +2.5"]);
  });

  it("reads x-quantity lines only under a stock header", () => {
    expect(parseStockList("Stock in\nmaggi x12\nparle x 5").lines.map((l) => l.qty)).toEqual([12, 5]);
    expect(parseStockList("maggi x12").isStockList).toBe(false);
  });

  it("does not read a pack label", () => {
    expect(parseStockList("Parle-G\nNet Wt 200 g\nMRP Rs. 10.00\nBatch 22\n8901719101234").isStockList).toBe(false);
    expect(parseStockList("Parle-G Gluco Biscuits +Calcium 5\nMRP Rs 10").isStockList).toBe(false);
    expect(parseStockList("").isStockList).toBe(false);
  });
});

describe("owner photo of a stock note", () => {
  it("ambiguous parle asks which, in Kannada, and writes nothing", async () => {
    const result = await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "kn" });
    expect(result.pending_action).toBeNull();
    expect(result.message).toContain("ಯಾವುದು");
    expect(result.message).toContain("1) Parle-G (BISCUIT)");
    expect(result.message).not.toContain("[draft");
    expect(result.session.stock_pick?.delta).toBe(70);
    expect(result.session.stock_pick?.rest).toEqual([{ sku: "ATTA-5", delta: 20 }]);
    expect(draftExtract).not.toHaveBeenCalled();
  });

  it("answering 1 gives one multi_step_plan with +70 and +20 and Confirm", async () => {
    const first = await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "kn" });
    const history: OwnerChatTurn[] = [
      { role: "user", content: "[photo]" },
      { role: "assistant", content: first.message },
    ];
    const second = await runOwnerAssistant(SHOP_ID, history, "1", null, { preferred_language: "kn", session: first.session });
    const plan = second.pending_action!;
    expect(plan.tool).toBe("multi_step_plan");
    expect(plan.steps.map((s) => [s.tool, s.args.sku, s.args.delta])).toEqual([
      ["adjust_stock", "ATTA-5", 20],
      ["adjust_stock", "BISCUIT", 70],
    ]);
    expect(second.message).toContain("Confirm");
    expect(second.message).toContain("ಹೌದು");
    expect(second.session.stock_pick).toBeUndefined();
  });

  it("an exact Parle-G line resolves at once to one pending action", async () => {
    ocr = "New Stock\n1) Parle-G +70\n2) Aashirvad Atta 5kg +20";
    const result = await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "kn" });
    expect(result.pending_action?.tool).toBe("multi_step_plan");
    expect(result.pending_action?.steps.map((s) => [s.args.sku, s.args.delta])).toEqual([
      ["BISCUIT", 70],
      ["ATTA-5", 20],
    ]);
    expect(result.message).toContain("ಹೌದು");
    expect(result.tool_trace.every((t) => t.ok)).toBe(true);
  });

  it("a single resolvable line is a one-step action, and unknown lines are listed", async () => {
    ocr = "New Stock\n1) Aashirvad Atta 5kg +20\n2) zzqx wxyv +3";
    const result = await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "en" });
    expect(result.pending_action?.steps).toHaveLength(1);
    expect(result.pending_action?.steps[0]!.args.sku).toBe("ATTA-5");
    expect(result.message).toContain("Not found: zzqx wxyv");
  });

  it("a new message after the which-one list clears the saved lines", async () => {
    const first = await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "en" });
    const history: OwnerChatTurn[] = [{ role: "user", content: "[photo]" }, { role: "assistant", content: first.message }];
    const next = await runOwnerAssistant(SHOP_ID, history, "yes", null, { preferred_language: "en", session: first.session });
    expect(next.pending_action).toBeNull();
    expect(next.session.stock_pick).toBeUndefined();
  });

  it("a pack photo still goes to the draft flow", async () => {
    ocr = "Parle-G\nNet Wt 200 g\nMRP Rs. 10.00\n8901719101234";
    const result = await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "en" });
    expect(draftExtract).toHaveBeenCalledTimes(1);
    expect(result.pending_action).toBeNull();
    expect(result.message).toContain("[draft");
  });

  it("an OCR failure asks for a resend and does not guess a pack", async () => {
    ocrError = new Error("ocr down: secret-detail");
    const result = await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "en" });
    expect(draftExtract).not.toHaveBeenCalled();
    expect(result.pending_action).toBeNull();
    expect(result.message).toContain("send it again");
    expect(result.message).not.toContain("secret-detail");
  });

  it("an out-of-range number keeps the saved lines and asks again", async () => {
    const session = { last_sku: null, last_vendor_id: null, last_vendor_name: null, stock_pick: { delta: 5, rest: [{ sku: "SKU-1", delta: 3 }] }, pick_skus: ["A", "B"] };
    const history: OwnerChatTurn[] = [
      { role: "user", content: "[photo]" },
      { role: "assistant", content: "Which one?\n1) A (A)\n2) B (B)" },
    ];
    const next = await runOwnerAssistant(SHOP_ID, history, "9", null, { preferred_language: "en", session });
    expect(next.message).toContain("not on the list");
    expect(next.session.stock_pick).toEqual(session.stock_pick);
  });
});

describe("draft marker", () => {
  it("is removed for display and kept for history recovery", () => {
    const marker = encodeDraftMarker({ name: "Parle-G", pack: null, mrp_rupees: 10, barcode: null, aliases: [] });
    const stored = `Pack se pack clear nahi dikha. ${marker}`;
    expect(stripDraftMarker(stored)).toBe("Pack se pack clear nahi dikha.");
    expect(stripDraftMarker("ಹೆಸರು ಸ್ಪಷ್ಟವಿಲ್ಲ. [draft]")).toBe("ಹೆಸರು ಸ್ಪಷ್ಟವಿಲ್ಲ.");
    expect(parseDraftMarker(stored)?.name).toBe("Parle-G");
  });
});

describe("handwritten note with quantities first (rotated photo)", () => {
  const upright = "New Stock\n20) Thums Up - 750ml\n15) Sprite 750ml\n10) pepsi 750ml";
  const expected = [
    ["Thums Up - 750ml".replace(" - ", " "), 20],
    ["Sprite 750ml", 15],
    ["pepsi 750ml", 10],
  ];

  it.each([
    ["upright", upright],
    ["lines in OCR noise and spacing", "  New Stock \n20 ) Thums Up - 750ml\n15. Sprite 750ml\n10 - pepsi 750ml\n"],
    ["typed, comma separated", "Thums Up 750ml - 20 , Sprite 750ml - 15, pepsi 750ml - 10,"],
    ["typed, one per line", "Thums Up 750ml - 20\nSprite 750ml - 15\npepsi 750ml - 10"],
    ["pcs form under header", "Stock aaya\nThums Up 750ml 20 pcs\nSprite 750ml 15 pcs\npepsi 750ml 10 pack"],
    ["header with plain numbered lines", "naya maal\n20 Thums Up 750ml\n15 Sprite 750ml\n10 pepsi 750ml"],
  ])("reads %s", (_name, text) => {
    const parsed = parseStockList(text);
    expect(parsed.isStockList).toBe(true);
    expect(parsed.skipped).toEqual([]);
    expect(parsed.lines.map((l) => [l.name, l.qty])).toEqual(expected);
  });

  it("never reads the pack size as the quantity", () => {
    const parsed = parseStockList("New Stock\n20) Thums Up - 750ml");
    expect(parsed.lines.map((l) => l.qty)).toEqual([20]);
    expect(parseStockList("Thums Up 750ml").isStockList).toBe(false);
    expect(parseStockList("Thums Up - 750ml").isStockList).toBe(false);
    expect(parseStockList("Sugar - 5").isStockList).toBe(false);
  });

  it("keeps stock headers and numbered lines out of ordinary pack text", () => {
    expect(parseStockList("1) Parle-G\n2) Maggi").isStockList).toBe(false);
    expect(parseStockList("Parle-G\nNet Wt 200 g\nMRP Rs. 10.00\n20) x").isStockList).toBe(false);
  });

  it("photo: one multi_step_plan of three adjust_stock steps with Confirm", async () => {
    ocr = upright;
    const result = await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "en" });
    expect(result.pending_action?.tool).toBe("multi_step_plan");
    expect(result.pending_action?.steps.map((s) => [s.tool, s.args.sku, s.args.delta])).toEqual([
      ["adjust_stock", "BEV-THUMSUP", 20],
      ["adjust_stock", "BEV-SPRITE", 15],
      ["adjust_stock", "BEV-PEPSI", 10],
    ]);
    expect(result.message).toContain("Confirm");
    expect(result.message).not.toContain("Pack se");
    expect(draftExtract).not.toHaveBeenCalled();
  });

  it("typed comma list becomes the same plan with no model draft", async () => {
    const result = await runOwnerAssistant(SHOP_ID, [], "Thums Up 750ml - 20 , Sprite 750ml - 15, pepsi 750ml - 10,", null, {
      preferred_language: "hinglish",
    });
    expect(result.pending_action?.tool).toBe("multi_step_plan");
    expect(result.pending_action?.steps.map((s) => [s.args.sku, s.args.delta])).toEqual([
      ["BEV-THUMSUP", 20],
      ["BEV-SPRITE", 15],
      ["BEV-PEPSI", 10],
    ]);
  });

  it("a catalogue miss is listed as not found, nothing is created", async () => {
    ocr = "New Stock\n20) Thums Up - 750ml\n5) zzqx wxyv";
    const result = await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "en" });
    expect(result.pending_action?.steps).toHaveLength(1);
    expect(result.message).toContain("Not found: zzqx wxyv");
  });

  it("a handwritten list that does not parse asks instead of drafting a SKU", async () => {
    ocr = "Kal ka hisab\nramu 200\nsita 150";
    const result = await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "en" });
    expect(result.message).toBe("Is this a stock list or a new product photo?");
    expect(result.pending_action).toBeNull();
    expect(draftExtract).not.toHaveBeenCalled();
  });

  it("a pack photo with MRP and barcode still goes to the draft flow", async () => {
    ocr = "Thums Up\n750 ml\nMRP Rs. 40\n8901234567890";
    await runOwnerAssistant(SHOP_ID, [], "", PHOTO, { preferred_language: "en" });
    expect(draftExtract).toHaveBeenCalledTimes(1);
  });
});
