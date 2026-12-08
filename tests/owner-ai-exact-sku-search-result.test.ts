/**
 * Live failure after PRs #158 and #160: "set stock of BISCUIT to 40" ended in "Which one should I set to 40?".
 * search_products knew BISCUIT was the exact match, but the tool result sent back to the model still held all the
 * biscuit rows, so the model asked. The scripted model here reacts to the rows it receives, like the live one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown };
type Reply = { content: string; tool?: { name: string; args: Record<string, unknown> } };
let model: (messages: Msg[]) => Reply = () => ({ content: "unscripted" });
const toolResults: Array<Record<string, unknown>> = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  const base = (await import("./helpers/transcript")).sieMock(actual);
  return {
    ...base,
    async chat(body: { messages: Msg[] }) {
      const out = model(body.messages);
      const toolCalls = out.tool
        ? [{ id: `call_${body.messages.length}`, type: "function", function: { name: out.tool.name, arguments: JSON.stringify(out.tool.args) } }]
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

import { runOwnerAssistant } from "../lib/owner-assistant";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

type Search = { results: Array<{ sku: string }>; exact_match?: unknown };

/** Searches `queries` in turn; "which one?" when a search returns several rows, else calls `write` with the one sku. */
function reactiveModel(queries: string[], write: (skus: string[]) => { name: string; args: Record<string, unknown> }) {
  return (messages: Msg[]): Reply => {
    const tools = messages.filter((m) => m.role === "tool");
    const all = tools.map((m) => JSON.parse(String(m.content)) as Search);
    if (all.some((r) => !Array.isArray(r.results))) return { content: "Please Confirm." };
    const parsed = all;
    toolResults.length = 0;
    toolResults.push(...(parsed as unknown as Array<Record<string, unknown>>));
    if (parsed.some((r) => r.results.length > 1)) return { content: "I found several matches. Which one should I use?" };
    if (parsed.length < queries.length) return { content: "", tool: { name: "search_products", args: { query: queries[parsed.length] } } };
    return { content: "", tool: write(parsed.map((r) => r.results[0]!.sku)) };
  };
}

let mehta = "";

beforeEach(async () => {
  toolResults.length = 0;
  await resetOrders();
  // The live shape: BISCUIT carries the aliases "biscuit"/"biscuits" and several BISC-* rows share them and the group.
  const [row] = await sql(`SELECT aliases FROM products WHERE sku = 'BISCUIT'`);
  const aliases = [...new Set([...(row!.aliases as string[]), "biscuit", "biscuits"])];
  await sql(`UPDATE products SET aliases = $1, substitute_group = 'biscuit' WHERE sku LIKE 'BISC-%' OR sku = 'BISCUIT'`, [aliases]);
  const vendor = await sql(`SELECT id FROM suppliers WHERE shop_id = $1 AND name <> 'Sharma Wholesale' ORDER BY name LIMIT 1`, [SHOP_ID]);
  mehta = String(vendor[0]!.id);
});

const ask = (text: string) => runOwnerAssistant(SHOP_ID, [], text, null, { preferred_language: "en" });

describe("an exact SKU code typed by the owner is the only row the model sees", () => {
  it("the shape is live-like: 'biscuit' alone matches many SKUs", async () => {
    const rows = await sql(`SELECT sku FROM products WHERE 'biscuit' = ANY(aliases)`);
    expect(rows.length).toBeGreaterThanOrEqual(8);
  });

  for (const text of ["set stock of BISCUIT to 40", "BISCUIT ka stock 40 kar do"]) {
    for (const query of ["BISCUIT", "biscuit"]) {
      it(`"${text}" (model searches "${query}") returns one row and plans adjust_stock 40`, async () => {
        model = reactiveModel([query], ([sku]) => ({ name: "adjust_stock", args: { sku, on_hand: 40 } }));
        const out = await ask(text);
        const search = toolResults[0] as unknown as Search;
        expect(search.results.map((r) => r.sku)).toEqual(["BISCUIT"]);
        expect(search.exact_match).toBeTruthy();
        expect(out.tool_trace[0]!.summary).toContain("Exact SKU code match: BISCUIT (Parle-G");
        expect(out.pending_action, out.message).toBeTruthy();
        expect(out.pending_action!.tool).toBe("adjust_stock");
        expect(out.pending_action!.args.sku).toBe("BISCUIT");
        expect(JSON.stringify(out.pending_action!.args)).toContain("40");
      });
    }
  }

  it("place a PO for BISCUIT 20 packs plans a purchase order for BISCUIT", async () => {
    model = reactiveModel(["biscuit"], ([sku]) => ({ name: "create_purchase_order", args: { sku, qty: 20 } }));
    const out = await ask("place a PO for BISCUIT 20 packs");
    expect((toolResults[0] as unknown as Search).results.map((r) => r.sku)).toEqual(["BISCUIT"]);
    expect(out.pending_action, out.message).toBeTruthy();
    expect(out.pending_action!.args.sku).toBe("BISCUIT");
  });

  it("set Mehta as the vendor for BISCUIT with cost 8 plans link_vendor_sku for BISCUIT", async () => {
    model = reactiveModel(["biscuit"], ([sku]) => ({ name: "link_vendor_sku", args: { sku, supplier_id: mehta, cost_rupees: 8 } }));
    const out = await ask("set Mehta as the vendor for BISCUIT with cost 8");
    expect((toolResults[0] as unknown as Search).results.map((r) => r.sku)).toEqual(["BISCUIT"]);
    expect(out.pending_action, out.message).toBeTruthy();
    expect(out.pending_action!.args.sku).toBe("BISCUIT");
  });

  it("BRUSH is the exact code even though BRUSH-ORALB also matches the word", async () => {
    model = reactiveModel(["BRUSH"], ([sku]) => ({ name: "adjust_stock", args: { sku, on_hand: 12 } }));
    const out = await ask("set stock of BRUSH to 12");
    expect((toolResults[0] as unknown as Search).results.map((r) => r.sku)).toEqual(["BRUSH"]);
    expect(out.pending_action!.args.sku).toBe("BRUSH");
  });

  it("two codes (HOUSE-TISSUE and BRUSH): searching both words returns one exact row each and retires both", async () => {
    model = reactiveModel(["HOUSE-TISSUE", "BRUSH"], (skus) => ({ name: "bulk_retire_skus", args: { skus } }));
    const out = await ask("retire SKUs HOUSE-TISSUE and BRUSH");
    expect(toolResults.map((r) => (r as unknown as Search).results.map((x) => x.sku))).toEqual([["HOUSE-TISSUE"], ["BRUSH"]]);
    expect(out.pending_action, out.message).toBeTruthy();
    expect(JSON.stringify(out.pending_action!.args)).toMatch(/HOUSE-TISSUE/);
    expect(JSON.stringify(out.pending_action!.args)).toMatch(/BRUSH/);
  });

  it("one search naming both codes returns exactly those two rows", async () => {
    model = (messages) => {
      const tools = messages.filter((m) => m.role === "tool");
      if (tools.length === 0) return { content: "", tool: { name: "search_products", args: { query: "HOUSE-TISSUE BRUSH" } } };
      const r = JSON.parse(String(tools[0]!.content)) as Search;
      toolResults.push(r as unknown as Record<string, unknown>);
      return { content: "ok" };
    };
    await ask("retire SKUs HOUSE-TISSUE and BRUSH");
    const r = toolResults[0] as unknown as Search;
    expect(r.results.map((x) => x.sku).sort()).toEqual(["BRUSH", "HOUSE-TISSUE"]);
  });

  it("safety net: a 'which one?' reply to a typed code and a number is nudged once, then the model uses the code", async () => {
    let nudged = false;
    model = (messages) => {
      const last = messages[messages.length - 1]!;
      if (last.role === "user" && String(last.content).includes("The owner typed the exact SKU code BISCUIT; use it")) {
        nudged = true;
        return { content: "", tool: { name: "adjust_stock", args: { sku: "BISCUIT", on_hand: 40 } } };
      }
      return { content: "Which biscuit? Parle-G, Marie or Monaco?" };
    };
    const out = await ask("set stock of BISCUIT to 40");
    expect(nudged).toBe(true);
    expect(out.pending_action?.args.sku).toBe("BISCUIT");
  });

  it("no nudge when the text has no exact active SKU code", async () => {
    let calls = 0;
    model = () => {
      calls += 1;
      return { content: "Which biscuit do you mean?" };
    };
    await ask("set stock of biscuits to 40");
    expect(calls).toBe(1);
  });
});
