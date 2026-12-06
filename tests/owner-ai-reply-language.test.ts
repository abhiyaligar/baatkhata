import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Script = Array<{ tool?: { name: string; args: Record<string, unknown> }; text?: string }>;
let script: Script = [];
let chatCalls: Msg[][] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    async chat(body: { messages: Msg[] }) {
      chatCalls.push(body.messages.map((m) => ({ ...m })));
      const step = script.shift() ?? { text: "done" };
      if (step.tool) {
        const call = { id: `c${chatCalls.length}`, type: "function", function: { name: step.tool.name, arguments: JSON.stringify(step.tool.args) } };
        return { content: "", finishReason: "tool_calls", toolCalls: [call], message: { role: "assistant", content: null, tool_calls: [call] }, raw: {} };
      }
      return { content: step.text ?? "done", finishReason: "stop", toolCalls: [], message: { role: "assistant", content: step.text ?? "done" }, raw: {} };
    },
  };
});

import { ownerLanguageSystemAddon } from "../lib/owner-assistant-language";
import { checkReplyNumbers } from "../lib/owner-money-check";
import { asksForConfirmation, runOwnerAssistant } from "../lib/owner-assistant";
import { shopCalendar } from "../lib/shop-calendar";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const ENGLISH_SENTENCE =
  "Sales in 2026-11-23 to 2026-11-29: 312 units sold, worth ₹4200.00 (units x current price). Orders recorded: 0 orders worth ₹0.00.";

function salesResult() {
  return {
    name: "sales_period",
    content: JSON.stringify({
      period: { label: "2026-11-23 to 2026-11-29" },
      units_total: 312,
      sales_value_paise: 420000,
      sales_value_display: "₹4200.00",
      order_count: 0,
      order_value_paise: 0,
      order_value_display: "₹0.00",
      summary_sentence: ENGLISH_SENTENCE,
    }),
  };
}

describe("post-check never extends a non-English reply with English", () => {
  it("leaves a Hinglish reply that quotes the English sentence unchanged", () => {
    const body = `Pichle hafte: ${ENGLISH_SENTENCE}`;
    expect(checkReplyNumbers(body, [salesResult()], "pichle hafte ki bikri", "hinglish")).toBe(body);
  });

  it("leaves a Kannada reply that quotes the English sentence unchanged", () => {
    const body = `ಕಳೆದ ವಾರ (Nov 23 - Nov 29): ${ENGLISH_SENTENCE}`;
    expect(checkReplyNumbers(body, [salesResult()], "ಕಳೆದ ವಾರ ಮಾರಾಟ", "kn")).toBe(body);
  });

  it("appends the localized template, not the English sentence, when a Hinglish figure is wrong", () => {
    const out = checkReplyNumbers("Pichle hafte 12 orders aaye, ₹999.00 ki bikri.", [salesResult()], "", "hinglish");
    expect(out).toContain("\n2026-11-23 to 2026-11-29: bikri ₹4200.00 (312 units bike). Orders recorded: 0, kul ₹0.00.");
    expect(out).not.toContain("units sold");
    expect(out).not.toContain("worth");
  });

  it("appends the Kannada template for a wrong Kannada figure", () => {
    const out = checkReplyNumbers("ಕಳೆದ ವಾರ ₹999.00 ಮಾರಾಟ.", [salesResult()], "", "kn");
    expect(out).toContain("ಮಾರಾಟ ₹4200.00 (312 ಯೂನಿಟ್ ಮಾರಾಟ)");
    expect(out).not.toContain("units sold");
  });

  it("appends only the missing rupee figures when no template covers the tool", () => {
    const result = {
      name: "top_customers",
      content: JSON.stringify({ summary_sentence: "Best customer is Asha with ₹1500.00 across 3 orders." }),
    };
    const out = checkReplyNumbers("Asha ne ₹999.00 diye, 7 orders.", [result], "", "hinglish");
    expect(out).toBe("Asha ne ₹999.00 diye, 7 orders.\n₹1500.00");
  });

  it("keeps English behaviour: an English reply with a wrong figure still gets the tool sentence", () => {
    const out = checkReplyNumbers("Sales were ₹999.00 on 12 orders.", [salesResult()], "", "en");
    expect(out).toContain(ENGLISH_SENTENCE);
  });

  it("still swaps a lone wrong grand total in a non-English reply", () => {
    const result = {
      name: "estimate_reorder_cost",
      content: JSON.stringify({ total_paise: 48200, summary_sentence: "Total reorder cost is ₹482.00." }),
    };
    expect(checkReplyNumbers("Kul kharcha ₹500.", [result], "", "hinglish")).toBe("Kul kharcha ₹482.00.");
  });
});

describe("prompt tells the model to restate facts in the reply language", () => {
  it("adds the rule for every language except English", () => {
    expect(ownerLanguageSystemAddon("hinglish")).toContain("for facts, not wording");
    expect(ownerLanguageSystemAddon("kn")).toContain("Restate the facts in the reply language");
    expect(ownerLanguageSystemAddon("en")).not.toContain("for facts, not wording");
  });
});

describe("owner assistant loop, Hinglish and Kannada replies", () => {
  beforeEach(async () => {
    await resetOrders();
    chatCalls = [];
    script = [];
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  async function lastWeekSentence(): Promise<{ from: string; to: string }> {
    await sql(`DELETE FROM sales_daily WHERE shop_id = $1`, [SHOP_ID]);
    const { from, to } = shopCalendar().last_week;
    await sql(
      `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
       SELECT $1, id, $2::date, 5, false FROM products WHERE shop_id = $1 AND active = true LIMIT 1`,
      [SHOP_ID, from],
    );
    return { from, to };
  }

  for (const [language, question, prefix] of [
    ["hinglish", "pichle hafte ki bikri", "Pichle hafte"],
    ["kn", "ಕಳೆದ ವಾರ ಮಾರಾಟ", "ಕಳೆದ ವಾರ"],
  ] as const) {
    it(`${language}: a reply that pastes the English sentence gets no extra English`, async () => {
      const { from, to } = await lastWeekSentence();
      script = [{ tool: { name: "sales_period", args: { period: "custom", from, to } } }, { text: "pending" }];
      // First run to learn the tool's real sentence, then replay with the model pasting it.
      await runOwnerAssistant(SHOP_ID, [], question, null, { preferred_language: language });
      const sentence = (JSON.parse(String(chatCalls[1]!.find((m) => m.role === "tool")!.content)) as { summary_sentence: string }).summary_sentence;

      chatCalls = [];
      const body = `${prefix} (${from} - ${to}): ${sentence}`;
      script = [{ tool: { name: "sales_period", args: { period: "custom", from, to } } }, { text: body }];
      const out = await runOwnerAssistant(SHOP_ID, [], question, null, { preferred_language: language });
      expect(out.message.split(sentence).length - 1).toBe(1);
      expect(out.message.startsWith(prefix)).toBe(true);
      expect(String(chatCalls[0]![0]!.content)).toContain("for facts, not wording");
    });

    it(`${language}: a wrong figure is corrected with the localized line, not English`, async () => {
      const { from, to } = await lastWeekSentence();
      script = [{ tool: { name: "sales_period", args: { period: "custom", from, to } } }, { text: `${prefix}: ₹1.00 ki bikri` }];
      const out = await runOwnerAssistant(SHOP_ID, [], question, null, { preferred_language: language });
      expect(out.message).not.toContain("units sold");
      expect(out.message).not.toContain("Orders recorded: 0 order");
      expect(out.message).toContain("5");
    });
  }
});

describe("text-only confirm requests never leave the owner without a pending action", () => {
  const KN_ASK = "Parle-G ಸ್ಟಾಕ್ ಅನ್ನು 10 ರಿಂದ 70 ಕ್ಕೆ ಏರಿಸಬೇಕೆ? ದಯವಿಟ್ಟು Confirm ಮಾಡಿ.";

  beforeEach(async () => {
    await resetOrders();
    chatCalls = [];
    script = [];
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  async function firstSku(): Promise<string> {
    return String((await sql(`SELECT sku FROM products WHERE shop_id = $1 AND active ORDER BY sku LIMIT 1`, [SHOP_ID]))[0]!.sku);
  }

  it("detects confirm requests in Latin and Kannada script", () => {
    expect(asksForConfirmation(KN_ASK)).toBe(true);
    expect(asksForConfirmation("Please confirm")).toBe(true);
    expect(asksForConfirmation("ಸ್ಟಾಕ್ 40 ಇದೆ.")).toBe(false);
  });

  it("retries with a nudge and returns a real pending action (typed text path)", async () => {
    const sku = await firstSku();
    script = [{ text: KN_ASK }, { tool: { name: "adjust_stock", args: { sku, on_hand: 70 } } }, { text: "ಸರಿ" }];
    const out = await runOwnerAssistant(SHOP_ID, [], "Parle-G stock 10 to 20", null, { preferred_language: "kn" });
    expect(out.pending_action).not.toBeNull();
    expect(JSON.stringify(chatCalls[1])).toContain("no Confirm button exists");
  });

  it("voice transcript with a changed amount goes through the same guard", async () => {
    const sku = await firstSku();
    script = [{ text: KN_ASK }, { tool: { name: "adjust_stock", args: { sku, on_hand: 70 } } }, { text: "ok" }];
    const history = [
      { role: "user" as const, content: "Parle-G stock 10 to 20" },
      { role: "assistant" as const, content: "Parle-G ಸ್ಟಾಕ್ ಅನ್ನು 10 ರಿಂದ 20 ಕ್ಕೆ ಏರಿಸಬೇಕೆ? ದಯವಿಟ್ಟು Confirm ಮಾಡಿ." },
    ];
    const out = await runOwnerAssistant(SHOP_ID, history, "ಇಲ್ಲ 70 ಮಾಡಿ", null, { preferred_language: "kn" });
    expect(out.pending_action?.tool).toBeTruthy();
  });

  it("falls back to an honest message when the model keeps asking in text", async () => {
    script = [{ text: KN_ASK }, { text: KN_ASK }];
    const out = await runOwnerAssistant(SHOP_ID, [], "Parle-G ಸ್ಟಾಕ್ 70 ಮಾಡಿ", null, { preferred_language: "kn" });
    expect(out.pending_action).toBeNull();
    expect(out.message).toContain("ಏನೂ ಬದಲಾಗಿಲ್ಲ");
    expect(out.message).not.toMatch(/confirm/i);
  });
});
