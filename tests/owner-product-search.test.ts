import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Step = (messages: Msg[]) => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];
let seen: Msg[][] = [];
let sieDown = false;

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown> & { SieRequestError: new (m: string, s: number) => Error };
  const base = (await import("./helpers/transcript")).sieMock(actual);
  return {
    ...base,
    async encode(model: string, items: string[]) {
      if (sieDown) throw new actual.SieRequestError("embedding model down", 503);
      return (base.encode as (m: string, i: string[]) => Promise<number[][]>)(model, items);
    },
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

import { searchProducts, rankLexical, clampSearchLimit } from "../lib/agent/search";
import { OWNER_SKU_TOOLS, runOwnerAssistant } from "../lib/owner-assistant";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const lastTool = (messages: Msg[]): Record<string, unknown> => {
  const tool = [...messages].reverse().find((m) => m.role === "tool");
  return JSON.parse(String(tool?.content ?? "{}")) as Record<string, unknown>;
};
type Row = { sku: string; ambiguous?: boolean };
const skus = (r: { results: Array<{ sku: string }> }) => r.results.map((row) => row.sku);

beforeEach(async () => {
  script = [];
  seen = [];
  sieDown = false;
  await resetOrders();
});

describe("searchProducts", () => {
  it("'atta' returns both atta SKUs and is ambiguous", async () => {
    const r = await searchProducts(SHOP_ID, "atta");
    expect(skus(r)).toEqual(expect.arrayContaining(["ATTA-5", "ATTA-FORTUNE"]));
    expect(r.ambiguous).toBe(true);
    expect(r.degraded).toBe(false);
  });

  it("a brand plus category resolves to one SKU", async () => {
    const r = await searchProducts(SHOP_ID, "fortune atta wala");
    expect(r.results[0]!.sku).toBe("ATTA-FORTUNE");
    expect(r.ambiguous).toBe(false);
    expect(r.results[0]!.price_display).toBe("₹240.00");
  });

  it("'fortune wala' finds the Fortune SKUs and flags the ambiguity", async () => {
    const r = await searchProducts(SHOP_ID, "fortune wala");
    expect(skus(r)).toEqual(expect.arrayContaining(["ATTA-FORTUNE"]));
    expect(r.count).toBeGreaterThanOrEqual(2);
    expect(r.ambiguous).toBe(true);
  });

  it("Hinglish questions return the matching SKUs", async () => {
    expect(skus(await searchProducts(SHOP_ID, "atta ka stock kitna hai"))).toEqual(expect.arrayContaining(["ATTA-5", "ATTA-FORTUNE"]));
    expect(skus(await searchProducts(SHOP_ID, "dal kaun kaun se hain"))).toEqual(expect.arrayContaining(["DAL-1", "DAL-MTR"]));
  });

  it("native-script queries resolve with SIE down", async () => {
    sieDown = true;
    expect(skus(await searchProducts(SHOP_ID, "आटा"))).toEqual(expect.arrayContaining(["ATTA-5"]));
    expect(skus(await searchProducts(SHOP_ID, "ತೊಗರಿ ಬೇಳೆ"))).toEqual(expect.arrayContaining(["DAL-1"]));
    const maggi = await searchProducts(SHOP_ID, "ಮ್ಯಾಗಿ");
    expect(maggi.results.length).toBeGreaterThan(0);
    expect(maggi.results[0]!.sku).toMatch(/MAGGI/);
    const milk = await searchProducts(SHOP_ID, "பால்");
    expect(milk.results.length).toBeGreaterThan(0);
    expect(milk.results[0]!.sku).toMatch(/MILK/);
  });

  it("an unknown word returns nothing", async () => {
    const r = await searchProducts(SHOP_ID, "xyzzy");
    expect(r.count).toBe(0);
    expect(r.results).toEqual([]);
    expect(r.ambiguous).toBe(false);
  });

  it("defaults to 5 results and clamps the limit to 10", async () => {
    expect(clampSearchLimit(undefined)).toBe(5);
    expect(clampSearchLimit(99)).toBe(10);
    expect(clampSearchLimit(0)).toBe(1);
    const all = await searchProducts(SHOP_ID, "kg", { limit: 10 });
    expect(all.results.length).toBeLessThanOrEqual(10);
    // "1" matches no word-only query; use a broad lexical word instead
    const some = await searchProducts(SHOP_ID, "a", { limit: 3 });
    expect(some.results.length).toBeLessThanOrEqual(3);
    const rows = await sql(`UPDATE products SET aliases = aliases || ARRAY['zzgroup'] WHERE shop_id = $1 RETURNING sku`, [SHOP_ID]);
    expect(rows.length).toBeGreaterThan(10);
    const def = await searchProducts(SHOP_ID, "zzgroup");
    expect(def.results.length).toBe(5);
    expect(def.count).toBe(rows.length);
    expect((await searchProducts(SHOP_ID, "zzgroup", { limit: 50 })).results.length).toBe(10);
  });

  it("excludes retired SKUs unless include_inactive is set", async () => {
    await sql(`UPDATE products SET active = false WHERE sku = 'ATTA-FORTUNE'`);
    expect(skus(await searchProducts(SHOP_ID, "atta"))).not.toContain("ATTA-FORTUNE");
    const withInactive = await searchProducts(SHOP_ID, "atta", { includeInactive: true });
    expect(skus(withInactive)).toContain("ATTA-FORTUNE");
    expect(withInactive.results.find((row) => row.sku === "ATTA-FORTUNE")!.active).toBe(false);
  });

  it("degrades to alias and lexical hits when the embedding model is down", async () => {
    sieDown = true;
    // Few lexical hits: the vector stage runs, fails, and the answer is flagged degraded.
    const r = await searchProducts(SHOP_ID, "aashirvaad");
    expect(skus(r)).toEqual(expect.arrayContaining(["ATTA-5"]));
    expect(r.degraded).toBe(true);
    // A full page of confident lexical hits never needs the models, so it is not degraded.
    const atta = await searchProducts(SHOP_ID, "atta");
    expect(skus(atta)).toEqual(expect.arrayContaining(["ATTA-5", "ATTA-FORTUNE"]));
    expect(atta.degraded).toBe(false);
  });

  it("rankLexical needs every word on the SKU", () => {
    const products = [
      { name: "Fortune Chakki Atta", sku: "A", aliases: ["fortune atta"] },
      { name: "Fortune Oil", sku: "B", aliases: [] },
    ];
    expect(rankLexical("fortune atta", products).map((row) => row.product.sku)).toEqual(["A"]);
    expect(rankLexical("ka hai", products)).toEqual([]);
  });
});

describe("Owner AI search_products", () => {
  it("is a tool and the system prompt tells the model to use it", async () => {
    expect(OWNER_SKU_TOOLS.some((tool) => tool.function.name === "search_products")).toBe(true);
    script = [() => ({ content: "ok" })];
    await runOwnerAssistant(SHOP_ID, [], "hello", null, { preferred_language: "hinglish" });
    const system = String(seen[0]![0]!.content);
    expect(system).toContain("call search_products first");
    expect(system).toContain("Never type a SKU code that was not returned by a tool");
  });

  it("tool result carries count, summary sentence and ambiguity", async () => {
    script = [
      () => ({ content: "", tool: { name: "search_products", args: { query: "atta" } } }),
      () => ({ content: "done" }),
    ];
    await runOwnerAssistant(SHOP_ID, [], "atta ka stock kitna hai?", null, { preferred_language: "hinglish" });
    const result = lastTool(seen[1]!) as { count: number; returned: number; ambiguous: boolean; summary_sentence: string; results: Row[] };
    // Six atta SKUs plus Ragi Flour ("ragi atta") since migration 022; the default page is 5.
    expect(result.count).toBe(7);
    expect(result.returned).toBe(5);
    expect(result.ambiguous).toBe(true);
    expect(result.summary_sentence).toBe('Found 7 SKUs matching "atta".');
  });

  it("an empty result is ok with count 0 and a note, and sets no last_sku", async () => {
    script = [
      () => ({ content: "", tool: { name: "search_products", args: { query: "xyzzy" } } }),
      () => ({ content: "nothing matched" }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "xyzzy ka rate?", null, { preferred_language: "hinglish" });
    const tool = lastTool(seen[1]!) as { count: number; note: string; summary_sentence: string };
    expect(tool.count).toBe(0);
    expect(tool.summary_sentence).toBe('No SKU matches "xyzzy".');
    expect(tool.note).toMatch(/Never invent a SKU/);
    expect(result.tool_trace[0]!.ok).toBe(true);
    expect(result.session.last_sku ?? "").toBe("");
  });

  it("an ambiguous search does not set last_sku; a unique one does", async () => {
    script = [
      () => ({ content: "", tool: { name: "search_products", args: { query: "atta" } } }),
      () => ({ content: "which one?" }),
    ];
    const first = await runOwnerAssistant(SHOP_ID, [], "atta ka price badlo", null, { preferred_language: "hinglish" });
    expect(first.session.last_sku ?? "").toBe("");
    script = [
      () => ({ content: "", tool: { name: "search_products", args: { query: "fortune atta" } } }),
      () => ({ content: "found" }),
    ];
    const second = await runOwnerAssistant(SHOP_ID, [], "fortune atta", null, { preferred_language: "hinglish" });
    expect(second.session.last_sku).toBe("ATTA-FORTUNE");
  });

  it("search then update_sku stays confirm-then-act", async () => {
    script = [
      () => ({ content: "", tool: { name: "search_products", args: { query: "fortune atta wala" } } }),
      (messages) => {
        const found = lastTool(messages) as { results: Array<{ sku: string }> };
        return { content: "", tool: { name: "update_sku", args: { sku: found.results[0]!.sku, price_rupees: 250 } } };
      },
      () => ({ content: "Confirm to set Fortune atta to 250?" }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "fortune wala atta 250 kar do", null, { preferred_language: "hinglish" });
    expect(result.pending_action).not.toBeNull();
    expect(lastTool(seen[2]!)).toMatchObject({ needs_confirmation: true });
    const before = await sql(`SELECT price_paise FROM products WHERE sku = 'ATTA-FORTUNE'`);
    expect(Number(before[0]!.price_paise)).toBe(24000);

    script = [() => ({ content: "done" })];
    await runOwnerAssistant(SHOP_ID, [], "yes", null, { preferred_language: "hinglish", confirm_action: result.pending_action });
    const after = await sql(`SELECT price_paise FROM products WHERE sku = 'ATTA-FORTUNE'`);
    expect(Number(after[0]!.price_paise)).toBe(25000);
  });

  it("a write on a SKU from an ambiguous search is rejected in code, with no pending action", async () => {
    const start = await sql(`SELECT price_paise FROM products WHERE sku = 'ATTA-FORTUNE'`);
    script = [
      () => ({ content: "", tool: { name: "search_products", args: { query: "atta" } } }),
      (messages) => {
        const found = lastTool(messages) as { ambiguous: boolean; results: Array<{ sku: string }> };
        expect(found.ambiguous).toBe(true);
        return { content: "", tool: { name: "update_sku", args: { sku: found.results[0]!.sku, price_rupees: 1 } } };
      },
      () => ({ content: "Which atta, ATTA-5 or ATTA-FORTUNE?" }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "atta ka price 1 kar do", null, { preferred_language: "hinglish" });
    expect(result.pending_action).toBeNull();
    expect(lastTool(seen[2]!)).toMatchObject({ error: expect.stringMatching(/ambiguous/) });
    const row = await sql(`SELECT price_paise FROM products WHERE sku = 'ATTA-FORTUNE'`);
    expect(row[0]!.price_paise).toEqual(start[0]!.price_paise);
  });

  it("with the embedding model down the tool still answers and flags degraded", async () => {
    sieDown = true;
    script = [
      () => ({ content: "", tool: { name: "search_products", args: { query: "toor" } } }),
      () => ({ content: "done" }),
    ];
    await runOwnerAssistant(SHOP_ID, [], "toor kaun kaun se hain", null, { preferred_language: "hinglish" });
    const tool = lastTool(seen[1]!) as { degraded: boolean; results: Row[]; note: string };
    expect(tool.degraded).toBe(true);
    expect(tool.results.map((row) => row.sku)).toEqual(expect.arrayContaining(["DAL-1", "DAL-MTR"]));
    expect(tool.note).toMatch(/unavailable/);
  });
});

describe("Owner AI list_skus cap", () => {
  const run = async (args: Record<string, unknown>) => {
    script = [
      () => ({ content: "", tool: { name: "list_skus", args } }),
      () => ({ content: "done" }),
    ];
    await runOwnerAssistant(SHOP_ID, [], "kitne SKU hain aur list dikhao", null, { preferred_language: "hinglish" });
    return lastTool(seen[seen.length - 1]!) as {
      count: number; returned: number; offset: number; has_more: boolean; summary_sentence: string; note: string; products: Row[];
    };
  };

  it("keeps the original sentence and total count under the cap", async () => {
    // Retire all but 30 SKUs so the catalogue fits one page.
    await sql(
      `UPDATE products SET active = false WHERE shop_id = $1 AND sku NOT IN (SELECT sku FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 30)`,
      [SHOP_ID],
    );
    const total = Number((await sql(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1 AND active`, [SHOP_ID]))[0]!.n);
    expect(total).toBe(30);
    const out = await run({});
    expect(out.count).toBe(total);
    expect(out.returned).toBe(total);
    expect(out.has_more).toBe(false);
    expect(out.summary_sentence).toBe(`You have ${total} active SKUs in your catalogue.`);
  });

  it("limit and offset page the rows while count stays the total", async () => {
    const total = Number((await sql(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1 AND active`, [SHOP_ID]))[0]!.n);
    const out = await run({ limit: 5 });
    expect(out.count).toBe(total);
    expect(out.products).toHaveLength(5);
    expect(out.has_more).toBe(true);
    expect(out.summary_sentence).toBe(
      `You have ${total} active SKUs in your catalogue. Showing 5 of ${total}; call search_products to find a specific product or list_skus with offset for the next page.`,
    );
    expect(out.note).toContain("Showing 5 of");
    const next = await run({ limit: 5, offset: 5 });
    expect(next.offset).toBe(5);
    expect(next.products[0]!.sku).not.toBe(out.products[0]!.sku);
    const clamped = await run({ limit: 1000 });
    expect(clamped.returned).toBe(Math.min(total, 100));
  });
});
