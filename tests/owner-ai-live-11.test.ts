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

import { correctSkuCount, runOwnerAssistant } from "../lib/owner-assistant";
import { SHOP_ID, database, resetOrders, sql } from "./helpers/transcript";

const lastTool = (messages: Msg[]): Record<string, unknown> => {
  const tool = [...messages].reverse().find((m) => m.role === "tool");
  return JSON.parse(String(tool?.content ?? "{}")) as Record<string, unknown>;
};
const systemOf = (messages: Msg[]): string => String(messages[0]?.content ?? "");

async function shopToday(): Promise<string> {
  const rows = await sql(`SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS d`);
  return String(rows[0]!.d);
}

async function setDaySales(day: string, qtys: Record<string, number>): Promise<void> {
  const db = await database();
  await db.query(`DELETE FROM sales_daily WHERE shop_id = $1 AND day = $2::date`, [SHOP_ID, day]);
  for (const [sku, qty] of Object.entries(qtys)) {
    await db.query(
      `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
       SELECT $1, id, $2::date, $3, true FROM products WHERE shop_id = $1 AND sku = $4`,
      [SHOP_ID, day, qty, sku],
    );
  }
}

beforeEach(async () => {
  script = [];
  seen = [];
  await resetOrders();
});

describe("owner AI issue 11a: compare_sales_days direction", () => {
  it("returns day_a minus day_b with an explicit sentence the answer quotes", async () => {
    const today = await shopToday();
    const [a, b] = (await sql(`SELECT sku FROM products WHERE shop_id = $1 AND active ORDER BY sku LIMIT 2`, [SHOP_ID])).map((r) => String(r.sku));
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    await setDaySales(today, { [a!]: 4, [b!]: 2 });
    await setDaySales(yesterday, { [a!]: 3 });

    script = [
      () => ({ content: "", tool: { name: "compare_sales_days", args: { day_a: "today", day_b: "yesterday" } } }),
      (messages) => {
        const compare = lastTool(messages).compare as { summary: string };
        return { content: compare.summary };
      },
      // The English tool sentence in a Hinglish reply is regenerated once; the model repeats it here.
      (messages) => ({ content: (lastTool(messages).compare as { summary: string }).summary }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "Aaj kitni sale hui aur kal se compare karo", null, { preferred_language: "hinglish" });

    const compare = lastTool(seen[1]!).compare as { delta_units: number; direction: string; summary: string };
    expect(compare.delta_units).toBe(3);
    expect(compare.direction).toBe("day_a_higher");
    expect(compare.summary).toContain(`${today} sold 6 units and ${yesterday} sold 3 units`);
    expect(compare.summary).toContain("3 units MORE");
    expect(result.tool_trace[0]!.summary).toContain("3 units MORE");
    expect(result.tool_trace[0]!.summary).not.toContain("-3");
    expect(systemOf(seen[0]!)).toMatch(/day_a minus day_b/);
  });

  it("says FEWER when day_a sold less", async () => {
    const today = await shopToday();
    const [a] = (await sql(`SELECT sku FROM products WHERE shop_id = $1 AND active ORDER BY sku LIMIT 1`, [SHOP_ID])).map((r) => String(r.sku));
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    await setDaySales(today, { [a!]: 1 });
    await setDaySales(yesterday, { [a!]: 5 });
    script = [
      () => ({ content: "", tool: { name: "compare_sales_days", args: { day_a: "today", day_b: "yesterday" } } }),
      () => ({ content: "done" }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "compare today and yesterday", null, { preferred_language: "hinglish" });
    expect(result.tool_trace[0]!.summary).toContain("4 units FEWER");
  });
});

describe("owner AI issue 11b: reply language mirrors the owner message", () => {
  it("answers an English question in English even when Settings says Hinglish", async () => {
    script = [() => ({ content: "ok" })];
    await runOwnerAssistant(SHOP_ID, [], "Which items are selling slowly this week and should I stop reordering?", null, {
      preferred_language: "hinglish",
    });
    expect(systemOf(seen[0]!)).toContain("plain English");
    expect(systemOf(seen[0]!)).not.toContain("Hinglish (Latin script)");
  });

  it("still answers Hinglish in Hinglish and falls back to Settings for unclear text", async () => {
    script = [() => ({ content: "ok" }), () => ({ content: "ok" })];
    await runOwnerAssistant(SHOP_ID, [], "Aaj kitni sale hui aur kal se compare karo", null, { preferred_language: "kn" });
    expect(systemOf(seen[0]!)).toContain("Hinglish (Latin script)");
    await runOwnerAssistant(SHOP_ID, [], "???", null, { preferred_language: "kn" });
    expect(systemOf(seen[1]!)).toContain("Kannada");
  });
});

describe("owner AI issue 11c: per-SKU weekly sales tool", () => {
  it("is registered, mentioned in the prompt, and returns slowest SKUs first", async () => {
    const today = await shopToday();
    const skus = (await sql(`SELECT sku FROM products WHERE shop_id = $1 AND active ORDER BY sku`, [SHOP_ID])).map((r) => String(r.sku));
    const db = await database();
    await db.query(`DELETE FROM sales_daily WHERE shop_id = $1`, [SHOP_ID]);
    await setDaySales(today, Object.fromEntries(skus.map((sku, i) => [sku, i === 0 ? 0 : 5])));

    script = [
      () => ({ content: "", tool: { name: "weekly_sku_sales", args: {} } }),
      (messages) => {
        const first = (lastTool(messages).items as Array<{ sku: string; week_qty: number }>)[0]!;
        return { content: `Slowest: ${first.sku} sold ${first.week_qty} this week.` };
      },
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "Which items are selling slowly this week and should I stop reordering?", null, {
      preferred_language: "hinglish",
    });

    const tools = (await import("../lib/owner-assistant-sales")).OWNER_SALES_TOOLS.map((t) => t.function.name);
    expect(tools).toContain("weekly_sku_sales");
    expect(systemOf(seen[0]!)).toContain("weekly_sku_sales");
    const payload = lastTool(seen[1]!) as { active_sku_count: number; items: Array<{ sku: string; week_qty: number; slow: boolean }> };
    expect(payload.active_sku_count).toBe(skus.length);
    expect(payload.items[0]).toMatchObject({ sku: skus[0], week_qty: 0, slow: true });
    expect(payload.items.at(-1)!.slow).toBe(false);
    expect(result.tool_trace[0]).toMatchObject({ name: "weekly_sku_sales", ok: true });
    expect(result.message).toContain(`Slowest: ${skus[0]} sold 0`);
  });
});

describe("owner AI issue 11d: list_skus lists active SKUs only", () => {
  it("excludes retired SKUs and labels the count as active", async () => {
    const db = await database();
    const before = Number((await sql(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1 AND active`, [SHOP_ID]))[0]!.n);
    const retired = String((await sql(`SELECT sku FROM products WHERE shop_id = $1 AND active ORDER BY sku LIMIT 1`, [SHOP_ID]))[0]!.sku);
    await db.query(`UPDATE products SET active = false WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, retired]);

    script = [
      () => ({ content: "", tool: { name: "list_skus", args: {} } }),
      () => ({ content: "done" }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "list all skus", null, { preferred_language: "hinglish" });
    const tool = lastTool(seen[1]!);
    const products = tool.products as Array<{ sku: string }>;
    // The catalogue is larger than one page (50): count is the full active total, the page is the first 50.
    expect(tool.count).toBe(before - 1);
    expect(products).toHaveLength(Math.min(50, before - 1));
    expect(products.some((p) => p.sku === retired)).toBe(false);
    expect(result.tool_trace[0]!.summary).toBe(
      before - 1 > 50 ? `Listed 50 of ${before - 1} active SKUs` : `Listed ${before - 1} active SKUs`,
    );
  });
});

describe("owner AI quotes the SKU count from list_skus", () => {
  it("returns an explicit count and sentence, and replaces a wrong 22 with the tool's number", async () => {
    const n = Number((await sql(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1 AND active`, [SHOP_ID]))[0]!.n);
    script = [
      () => ({ content: "", tool: { name: "list_skus", args: {} } }),
      () => ({ content: `You have ${n + 1} active SKUs in your catalogue.` }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "How many SKUs do I have and list a few", null, { preferred_language: "en" });
    const tool = lastTool(seen[1]!);
    expect(tool.count).toBe(n);
    expect(String(tool.summary_sentence).startsWith(`You have ${n} active SKUs in your catalogue.`)).toBe(true);
    expect(systemOf(seen[0]!)).toMatch(/quote its count field/);
    expect(result.message).toContain(`You have ${n} active SKUs in your catalogue.`);
    expect(result.message).not.toContain(`${n + 1} active`);
  });

  it("leaves a correct count and replies without list_skus alone", () => {
    expect(correctSkuCount("You have 21 active SKUs.", 21)).toBe("You have 21 active SKUs.");
    expect(correctSkuCount("22 SKUs, 3 low items", 21)).toBe("21 SKUs, 3 low items");
  });
});

describe("owner AI stock adjust still waits for confirm", () => {
  it("proposes adjust_stock without writing", async () => {
    const sku = String((await sql(`SELECT sku FROM products WHERE shop_id = $1 AND active ORDER BY sku LIMIT 1`, [SHOP_ID]))[0]!.sku);
    const before = (await sql(`SELECT on_hand FROM products WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, sku]))[0]!.on_hand;
    script = [
      () => ({ content: "", tool: { name: "adjust_stock", args: { sku, delta: 5 } } }),
      () => ({ content: "Added 5 units" }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], `add 5 to ${sku}`, null, { preferred_language: "hinglish" });
    expect(result.pending_action).not.toBeNull();
    expect((await sql(`SELECT on_hand FROM products WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, sku]))[0]!.on_hand).toEqual(before);
  });
});
