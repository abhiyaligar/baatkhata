import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Step = (messages: Msg[]) => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];
let seen: Msg[][] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  const base = (await import("./helpers/transcript")).sieMock(actual);
  return {
    ...base,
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

import { searchProducts } from "../lib/agent/search";
import { runOwnerAssistant, resolveNumberedPick } from "../lib/owner-assistant";
import { ownerProductNotFoundMessage } from "../lib/owner-assistant-language";
import { SHOP_ID, resetOrders } from "./helpers/transcript";

const lastTool = (messages: Msg[]): Record<string, unknown> => {
  const tool = [...messages].reverse().find((m) => m.role === "tool");
  return JSON.parse(String(tool?.content ?? "{}")) as Record<string, unknown>;
};

beforeEach(async () => {
  script = [];
  seen = [];
  await resetOrders();
});

describe("exact product name", () => {
  it.each(["Parle-G", "parle-g", "PARLE G", "BISCUIT"])("%s is not ambiguous", async (query) => {
    const r = await searchProducts(SHOP_ID, query);
    expect(r.results[0]!.sku).toBe("BISCUIT");
    expect(r.ambiguous).toBe(false);
  });

  it("a generic word shared by several SKUs is still ambiguous", async () => {
    expect((await searchProducts(SHOP_ID, "atta")).ambiguous).toBe(true);
  });

  it.each([
    ["Set Parle-G stock to 15", "en", 15],
    ["Parle-G ಸ್ಟಾಕ್ 20 ಕ್ಕೆ ಏರಿಸಿ", "kn", 20],
  ])("%s goes straight to a pending action", async (text, language, onHand) => {
    script = [
      () => ({ content: "", tool: { name: "search_products", args: { query: "Parle-G" } } }),
      (messages) => {
        const found = lastTool(messages) as { ambiguous: boolean; results: Array<{ sku: string }> };
        expect(found.ambiguous).toBe(false);
        return { content: "", tool: { name: "adjust_stock", args: { sku: found.results[0]!.sku, on_hand: onHand } } };
      },
      () => ({ content: "Confirm?" }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], text, null, { preferred_language: language as "en" | "kn" });
    expect(result.pending_action).not.toBeNull();
    expect(JSON.stringify(result.pending_action)).toContain("BISCUIT");
  });
});

describe("numbered pick after a which-product list", () => {
  const list =
    "I found a few Parle products. Which one should I update to 15?\n1. Parle-G (₹10.00, stock: 10)\n2. Parle Monaco 100g (₹25.00, stock: 10)";
  const history = [
    { role: "user" as const, content: "Set Parle stock to 15" },
    { role: "assistant" as const, content: list },
  ];

  it("resolves the digit to the listed product", async () => {
    const one = await resolveNumberedPick(SHOP_ID, history, "1", { last_sku: null, last_vendor_id: null, last_vendor_name: null });
    expect(one?.sku).toBe("BISCUIT");
    const two = await resolveNumberedPick(SHOP_ID, history, "2", { last_sku: null, last_vendor_id: null, last_vendor_name: null });
    expect(two?.sku).toBe("BISC-MONACO");
  });

  it("is not a pick when the text is not a bare number", async () => {
    const none = await resolveNumberedPick(SHOP_ID, history, "15 kar do", { last_sku: null, last_vendor_id: null, last_vendor_name: null });
    expect(none).toBeNull();
  });

  it.each([["en"], ["kn"]])("'1' gives a pending action for Parle-G (%s)", async (language) => {
    script = [
      (messages) => {
        const user = String(messages[messages.length - 1]!.content);
        expect(user).toContain("Set Parle stock to 15");
        expect(user).toContain("SKU BISCUIT");
        return { content: "", tool: { name: "adjust_stock", args: { sku: "BISCUIT", on_hand: 15 } } };
      },
      () => ({ content: "Confirm?" }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, history, "1", null, { preferred_language: language as "en" | "kn" });
    expect(result.pending_action).not.toBeNull();
    expect(JSON.stringify(result.pending_action)).toContain("BISCUIT");
    expect(result.message).not.toMatch(/not found/i);
  });

  it("uses the SKU list kept in session when the list has no numbered lines", async () => {
    const plain = [
      { role: "user" as const, content: "Set Parle stock to 15" },
      { role: "assistant" as const, content: "Which one?" },
    ];
    const picked = await resolveNumberedPick(SHOP_ID, plain, "2", { last_sku: null, last_vendor_id: null, last_vendor_name: null, pick_skus: ["BISCUIT", "BISC-MONACO"] });
    expect(picked?.sku).toBe("BISC-MONACO");
  });

  it("a raw 'Product not found' reply becomes a localized message", async () => {
    script = [() => ({ content: "Product not found" })];
    const result = await runOwnerAssistant(SHOP_ID, [], "Parle-G stock 70 maadi", null, { preferred_language: "kn" });
    expect(result.message).toBe(ownerProductNotFoundMessage("kn"));
  });
});
