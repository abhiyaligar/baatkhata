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

// Name search goes through the same searchProducts as search_products; script its answer.
let searchAnswer: { count: number; ambiguous: boolean; results: Array<{ sku: string; name: string; price_paise: number }> } = { count: 0, ambiguous: false, results: [] };
vi.mock("../lib/agent/search", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return { ...actual, searchProducts: async () => ({ query: "", degraded: false, ...searchAnswer }) };
});

import { CHAT_LANGUAGE_PREFERENCE_IDS } from "../lib/chat-language-preference";
import { OWNER_ONLY_TOOL_NAMES, isOwnerOnlyTool } from "../lib/counter-guardrails";
import { OWNER_AI_DEFAULT_FAVORITES } from "../lib/owner-ai-favorites";
import { ownerLanguageSystemAddon } from "../lib/owner-assistant-language";
import {
  CAP_MARGIN_PERCENT,
  EXPIRY_TRACKING,
  FLOOR_MARGIN_PERCENT,
  OWNER_PRICING_TOOLS,
  PRICING_SYSTEM_ADDON,
  clearanceDiscount,
  marginPercent,
  median,
  snapDownToPricePoint,
  snapUpToPricePoint,
  suggestPriceRange,
  tryRunPricingTool,
  unitsPerWeek,
} from "../lib/owner-assistant-pricing";
import { runOwnerAssistant } from "../lib/owner-assistant";
import { checkReplyNumbers } from "../lib/owner-money-check";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const NAMES = ["best_margin_items", "suggest_price", "clearance_suggestions"];

async function run(name: string, args: Record<string, unknown> = {}) {
  const out = await tryRunPricingTool(SHOP_ID, { id: "t", type: "function", function: { name, arguments: JSON.stringify(args) } });
  if (!out) throw new Error(`not a pricing tool: ${name}`);
  return { out, json: JSON.parse(out.content) as Record<string, any> };
}

async function product(sku: string, o: { price: number; cost: number | null; onHand?: number; group?: string | null; name?: string }): Promise<void> {
  const sup = await sql(`SELECT id FROM suppliers WHERE shop_id = $1 LIMIT 1`, [SHOP_ID]);
  await sql(
    `INSERT INTO products (shop_id, supplier_id, sku, name, aliases, unit, price_paise, cost_paise, on_hand, safety_days, substitute_group)
     VALUES ($1, $2, $3, $4, ARRAY[$4], 'pc', $5, $6, $7, 3, $8)`,
    [SHOP_ID, sup[0]!.id, sku, o.name ?? `Test ${sku}`, o.price, o.cost, o.onHand ?? 10, o.group ?? null],
  );
}

async function sell(sku: string, daysAgo: number, qty: number): Promise<void> {
  await sql(
    `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
     SELECT $1, id, (now() AT TIME ZONE 'Asia/Kolkata')::date - $3::int, $4, true FROM products WHERE shop_id = $1 AND sku = $2`,
    [SHOP_ID, sku, daysAgo, qty],
  );
}

async function order(sku: string, qty: number, total: number): Promise<void> {
  const rows = await sql(
    `INSERT INTO orders (shop_id, status, subtotal_paise, total_paise, input_format, raw_text, created_at)
     VALUES ($1, 'paid', $2, $2, 'text', 'test order', now()) RETURNING id`,
    [SHOP_ID, total],
  );
  await sql(
    `INSERT INTO order_lines (order_id, product_id, raw_phrase, qty, fulfilled_qty, price_paise, line_total_paise, match_reason, decision)
     SELECT $1, id, $3, $4, $4, $5, $5, 'test', 'accept' FROM products WHERE shop_id = $2 AND sku = $3`,
    [rows[0]!.id, SHOP_ID, sku, qty, total],
  );
}

async function productRows(): Promise<string> {
  return JSON.stringify(await sql(`SELECT sku, price_paise, cost_paise, on_hand, active FROM products WHERE shop_id = $1 ORDER BY sku`, [SHOP_ID]));
}

beforeEach(async () => {
  script = [];
  seen = [];
  searchAnswer = { count: 0, ambiguous: false, results: [] };
  await resetOrders();
  await sql(`DELETE FROM sales_daily WHERE shop_id = $1`, [SHOP_ID]);
  await sql(`DELETE FROM products WHERE shop_id = $1 AND sku LIKE 'PRC-%'`, [SHOP_ID]);
});

describe("pure maths", () => {
  it("snaps to price points ending 0, 5 or 9 and never below Rs 1", () => {
    expect(snapUpToPricePoint(10_001)).toBe(10_500);
    expect(snapUpToPricePoint(10_500)).toBe(10_500);
    expect(snapUpToPricePoint(10_600)).toBe(10_900);
    expect(snapUpToPricePoint(1)).toBe(500);
    expect(snapUpToPricePoint(0)).toBe(500);
    expect(snapDownToPricePoint(10_499)).toBe(10_000);
    expect(snapDownToPricePoint(11_400)).toBe(11_000);
    expect(snapDownToPricePoint(20)).toBe(100);
  });

  it("computes margin percent and median", () => {
    expect(marginPercent(10_000, 8_000)).toBe(20);
    expect(marginPercent(0, 10)).toBeNull();
    expect(median([])).toBeNull();
    expect(median([300, 100, 200])).toBe(200);
    expect(median([100, 200])).toBe(150);
    expect(unitsPerWeek(30, 30)).toBe(7);
    expect(unitsPerWeek(1, 30)).toBe(0.2);
  });

  it("suggests a range inside the margin band, on price points and above cost", () => {
    // cost Rs 80: 15% -> 94.12 -> 95; 25% -> 106.67 -> 109
    const r = suggestPriceRange(8_000, [])!;
    expect(r.low_paise).toBe(9_500);
    expect(r.high_paise).toBe(10_900);
    expect(r.low_margin_percent).toBe(15.8);
    expect(r.nudged_toward_siblings).toBe(false);
    for (const cost of [1, 50, 333, 8_000, 99_999]) {
      const range = suggestPriceRange(cost, [])!;
      expect(range.low_paise).toBeGreaterThan(cost);
      expect(range.high_paise).toBeGreaterThanOrEqual(range.low_paise);
      expect([0, 5, 9]).toContain((range.low_paise / 100) % 10);
    }
  });

  it("nudges toward the sibling median within the floor and cap margins", () => {
    const high = suggestPriceRange(8_000, [10_900, 12_000, 20_000])!;
    expect(high.nudged_toward_siblings).toBe(true);
    expect(high.high_paise).toBeGreaterThan(10_900);
    expect(marginPercent(high.high_paise, 8_000)!).toBeLessThanOrEqual(CAP_MARGIN_PERCENT);
    const lowSib = suggestPriceRange(8_000, [8_100, 8_200])!;
    expect(lowSib.low_paise).toBeLessThan(9_500);
    expect(lowSib.low_paise).toBeGreaterThan(8_000);
    expect(marginPercent(lowSib.low_paise, 8_000)!).toBeGreaterThanOrEqual(FLOOR_MARGIN_PERCENT - 1);
    const cheap = suggestPriceRange(8_000, [1_000])!;
    expect(cheap.low_paise).toBeGreaterThan(8_000);
  });

  it("returns no range when cost is missing", () => {
    expect(suggestPriceRange(null, [10_000])).toBeNull();
    expect(suggestPriceRange(0, [10_000])).toBeNull();
  });

  it("clearance discount follows idle days and never goes below cost", () => {
    expect(clearanceDiscount(10_000, 5_000, 35)).toEqual({ discount_percent: 10, clearance_price_paise: 9_000, capped_by_cost: false });
    expect(clearanceDiscount(10_000, 5_000, 75).discount_percent).toBe(20);
    expect(clearanceDiscount(10_000, 5_000, null).discount_percent).toBe(20);
    const thin = clearanceDiscount(10_000, 9_500, 90);
    expect(thin.discount_percent).toBe(5);
    expect(thin.capped_by_cost).toBe(true);
    expect(thin.clearance_price_paise!).toBeGreaterThanOrEqual(9_500);
    const none = clearanceDiscount(10_000, 10_000, 90);
    expect(none.discount_percent).toBe(0);
    expect(none.clearance_price_paise).toBe(10_000);
    expect(clearanceDiscount(10_000, null, 90).discount_percent).toBe(20);
  });
});

describe("registry", () => {
  it("is owner-only so counter guardrails refuse these tools", () => {
    const defined = OWNER_PRICING_TOOLS.map((t) => t.function.name);
    for (const name of NAMES) {
      expect(defined).toContain(name);
      expect(OWNER_ONLY_TOOL_NAMES).toContain(name);
      expect(isOwnerOnlyTool(name)).toBe(true);
    }
  });

  it("has the three chips and triggers in all 11 languages", () => {
    const labels = OWNER_AI_DEFAULT_FAVORITES.map((f) => f.label);
    for (const label of ["Best margin", "Price suggestion", "Clearance"]) expect(labels).toContain(label);
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) {
      const addon = ownerLanguageSystemAddon(id);
      for (const name of NAMES) expect(addon, `${id} ${name}`).toContain(name);
    }
    expect(ownerLanguageSystemAddon("hinglish")).toMatch(/zyada munafa|kitne mein bechu|sale lagao/);
  });

  it("keeps the addon free of em dashes and says expiry is not available and nothing is written", () => {
    expect(PRICING_SYSTEM_ADDON).not.toMatch(/—/);
    expect(PRICING_SYSTEM_ADDON).toMatch(/Expiry tracking is not available/);
    expect(PRICING_SYSTEM_ADDON).toMatch(/update_sku or bulk_price_change/);
  });
});

describe("best_margin_items", () => {
  it("ranks by percent and by rupees and counts SKUs excluded for missing cost", async () => {
    await product("PRC-A", { price: 10_000, cost: 5_000 }); // 2 units * 10000 -> margin 50%, profit 10000
    await product("PRC-B", { price: 20_000, cost: 16_000 }); // 3 units * 20000 -> margin 20%, profit 12000
    await product("PRC-C", { price: 5_000, cost: null });
    await sell("PRC-A", 0, 2);
    await sell("PRC-B", 0, 3);
    await sell("PRC-C", 0, 4);
    const { json } = await run("best_margin_items", { period: "7d", limit: 5 });
    expect(json.ranked_count).toBe(2);
    expect(json.excluded_missing_cost_count).toBe(1);
    expect(json.excluded_missing_cost[0].sku).toBe("PRC-C");
    expect(json.by_margin_percent[0]).toMatchObject({ sku: "PRC-A", margin_percent: 50, profit_paise: 10_000 });
    expect(json.by_profit[0]).toMatchObject({ sku: "PRC-B", margin_percent: 20, profit_paise: 12_000, units_sold: 3 });
    expect(json.summary_sentence).toContain("Test PRC-A at 50%");
    expect(json.summary_sentence).toContain("₹120.00");
    expect(json.summary_sentence).toContain("1 sold SKU left out for missing cost");
  });

  it("honours limit and handles no sales", async () => {
    const empty = await run("best_margin_items", {});
    expect(empty.json.summary_sentence).toMatch(/No counted sales/);
    await product("PRC-A", { price: 10_000, cost: 5_000 });
    await product("PRC-B", { price: 10_000, cost: 6_000 });
    await sell("PRC-A", 0, 1);
    await sell("PRC-B", 0, 1);
    const one = await run("best_margin_items", { limit: 1 });
    expect(one.json.by_margin_percent).toHaveLength(1);
    expect((await run("best_margin_items", { period: "bogus" })).out.ok).toBe(false);
  });

  it("says margins cannot be ranked when every sold SKU lacks cost", async () => {
    await product("PRC-C", { price: 5_000, cost: null });
    await sell("PRC-C", 0, 1);
    const { json } = await run("best_margin_items", {});
    expect(json.ranked_count).toBe(0);
    expect(json.summary_sentence).toContain("no cost set");
  });
});

describe("suggest_price", () => {
  it("returns current numbers, velocity, siblings and a labelled range, and writes nothing", async () => {
    await product("PRC-A", { price: 9_000, cost: 8_000, group: "prc-grp", name: "Prc Alpha" });
    await product("PRC-S1", { price: 11_000, cost: 9_000, group: "prc-grp" });
    await product("PRC-S2", { price: 12_000, cost: 9_000, group: "prc-grp" });
    await sell("PRC-A", 1, 10);
    await sell("PRC-A", 40, 99); // outside the 30 day window
    const before = await productRows();
    const { json, out } = await run("suggest_price", { sku: "PRC-A" });
    expect(out.ok).toBe(true);
    expect(json.label).toBe("suggestion");
    expect(json.current_price_paise).toBe(9_000);
    expect(json.cost_paise).toBe(8_000);
    expect(json.current_margin_percent).toBe(11.1);
    expect(json.units_last_30_days).toBe(10);
    expect(json.units_per_week).toBe(2.3);
    expect(json.sibling_prices.map((s: any) => s.sku)).toEqual(["PRC-S1", "PRC-S2"]);
    expect(json.sibling_median_paise).toBe(11_500);
    expect(json.suggested_range.low_paise).toBeGreaterThan(8_000);
    expect(json.suggested_range.nudged_toward_siblings).toBe(true);
    expect(json.apply_with).toContain("update_sku or bulk_price_change");
    expect(json.summary_sentence).toContain("Suggestion for Prc Alpha");
    expect(json.summary_sentence).toContain("The current price is below it");
    expect(await productRows()).toBe(before);
  });

  it("says so when cost is missing and gives only sibling and sales info", async () => {
    await product("PRC-N", { price: 9_000, cost: null, group: "prc-grp2" });
    await product("PRC-M", { price: 10_000, cost: 7_000, group: "prc-grp2" });
    const { json } = await run("suggest_price", { sku: "prc-n" });
    expect(json.cost_missing).toBe(true);
    expect(json.suggested_range).toBeNull();
    expect(json.sibling_median_paise).toBe(10_000);
    expect(json.summary_sentence).toContain("no cost set");
  });

  it("resolves by name, asks on ambiguity, and reports unknown products", async () => {
    await product("PRC-A", { price: 9_000, cost: 8_000, name: "Prc Alpha" });
    searchAnswer = { count: 1, ambiguous: false, results: [{ sku: "PRC-A", name: "Prc Alpha", price_paise: 9_000 }] };
    expect((await run("suggest_price", { name: "alpha" })).json.sku).toBe("PRC-A");
    searchAnswer = {
      count: 2,
      ambiguous: true,
      results: [
        { sku: "PRC-A", name: "Prc Alpha", price_paise: 9_000 },
        { sku: "PRC-B", name: "Prc Alpha Big", price_paise: 19_000 },
      ],
    };
    const amb = await run("suggest_price", { name: "alpha" });
    expect(amb.json.ambiguous).toBe(true);
    expect(amb.json.summary_sentence).toContain("Ask which one");
    searchAnswer = { count: 0, ambiguous: false, results: [] };
    expect((await run("suggest_price", { name: "zzz" })).out.ok).toBe(false);
    expect((await run("suggest_price", {})).out.ok).toBe(false);
    expect((await run("suggest_price", { sku: "NOPE-1" })).out.ok).toBe(false);
  });
});

describe("clearance_suggestions", () => {
  it("lists idle stock with value tied up, discount, bundle idea and missing cost flags, and writes nothing", async () => {
    await product("PRC-OLD", { price: 10_000, cost: 5_000, onHand: 100_004, group: "prc-grp" }); // never sold: 20%
    await product("PRC-MID", { price: 10_000, cost: 9_800, onHand: 100_003, group: "prc-grp" }); // sold 40 days ago: 10% capped to 2%
    await product("PRC-NC", { price: 2_000, cost: null, onHand: 100_005 });
    await product("PRC-HOT", { price: 10_000, cost: 6_000, onHand: 9, group: "prc-grp" });
    await product("PRC-ZERO", { price: 10_000, cost: 6_000, onHand: 0 });
    await sell("PRC-MID", 40, 2);
    await sell("PRC-HOT", 2, 12);
    const before = await productRows();
    const { json, out } = await run("clearance_suggestions", { days: 30, limit: 50 });
    expect(out.ok).toBe(true);
    const by = (sku: string) => json.skus.find((s: any) => s.sku === sku);
    expect(by("PRC-HOT")).toBeUndefined();
    expect(by("PRC-ZERO")).toBeUndefined();
    expect(by("PRC-OLD")).toMatchObject({
      value_tied_up_paise: 100_004 * 5_000,
      value_basis: "cost",
      suggested_discount_percent: 20,
      clearance_price_paise: 8_000,
      cost_missing: false,
      bundle_with: { sku: "PRC-HOT" },
    });
    expect(by("PRC-OLD").idea).toContain("bundle with Test PRC-HOT");
    expect(by("PRC-MID")).toMatchObject({ idle_days: 40, suggested_discount_percent: 2, discount_capped_by_cost: true });
    expect(by("PRC-MID").clearance_price_paise).toBeGreaterThanOrEqual(9_800);
    expect(by("PRC-NC")).toMatchObject({ cost_missing: true, value_basis: "price", value_tied_up_paise: 100_005 * 2_000 });
    expect(by("PRC-NC").cost_note).toContain("Cost not set");
    expect(json.missing_cost_count).toBeGreaterThanOrEqual(1);
    expect(json.expiry_tracking).toBe(EXPIRY_TRACKING);
    expect(json.expiry_note).toContain("never invent expiry dates");
    expect(json.summary_sentence).toContain("Expiry tracking is not available");
    expect(await productRows()).toBe(before);
  });

  it("defaults to 10 rows and a 30 day window", async () => {
    const { json } = await run("clearance_suggestions");
    expect(json.window_days).toBe(30);
    expect(json.skus.length).toBeLessThanOrEqual(10);
  });
});

describe("transcript and money check", () => {
  it("answers 'kitne mein bechu' from the tool, without writing", async () => {
    await product("PRC-A", { price: 9_000, cost: 8_000, name: "Prc Alpha" });
    searchAnswer = { count: 1, ambiguous: false, results: [{ sku: "PRC-A", name: "Prc Alpha", price_paise: 9_000 }] };
    const before = await productRows();
    script = [
      () => ({ content: "", tool: { name: "suggest_price", args: { name: "prc alpha" } } }),
      (messages) => {
        const tool = [...messages].reverse().find((m) => m.role === "tool");
        return { content: String((JSON.parse(String(tool!.content)) as { summary_sentence: string }).summary_sentence) };
      },
      // The English tool sentence in a Hinglish reply is regenerated once; the model repeats it here.
      (messages) => {
        const tool = [...messages].reverse().find((m) => m.role === "tool");
        return { content: String((JSON.parse(String(tool!.content)) as { summary_sentence: string }).summary_sentence) };
      },
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "Prc Alpha kitne mein bechu?", null, { preferred_language: "hinglish" });
    expect(result.message).toContain("Suggestion for Prc Alpha");
    expect(result.tool_trace[0]!.name).toBe("suggest_price");
    expect(result.pending_action ?? null).toBeNull();
    expect(await productRows()).toBe(before);
    expect(String(seen[0]![0]!.content)).toContain("best_margin_items");
  });

  it("accepts the tool's own amounts in a reply", async () => {
    await product("PRC-A", { price: 9_000, cost: 8_000, name: "Prc Alpha" });
    const { out, json } = await run("suggest_price", { sku: "PRC-A" });
    const reply = `Try ₹${(json.suggested_range.low_paise / 100).toFixed(2)}.`;
    expect(checkReplyNumbers(reply, [{ name: "suggest_price", content: out.content }])).toBe(reply);
  });
});
