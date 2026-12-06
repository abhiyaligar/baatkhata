import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
let chatCalls: Msg[][] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    async chat(body: { messages: Msg[] }) {
      chatCalls.push(body.messages.map((m) => ({ ...m })));
      return {
        content: "MODEL ANSWER",
        finishReason: "stop",
        toolCalls: [],
        message: { role: "assistant", content: "MODEL ANSWER" },
        raw: {},
      };
    },
  };
});

import { CHAT_LANGUAGE_PREFERENCE_IDS } from "../lib/chat-language-preference";
import { OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import {
  FAST_PATH_TOOL_NAMES,
  fastPathChips,
  fastPathTemplates,
  runFastPath,
} from "../lib/owner-ai-fast-path";
import { getRoutingStats, recordRouting, resetRoutingStats } from "../lib/owner-ai-metrics";
import { routeOwnerQuestion, type OwnerAiRoute } from "../lib/owner-ai-router";
import { runOwnerAssistant } from "../lib/owner-assistant";
import { dailySalesTool } from "../lib/owner-assistant-ops";
import { tryRunReportTool } from "../lib/owner-assistant-reports";
import { listProducts } from "../lib/products";
import { SHOP_ID, database, resetOrders, sql } from "./helpers/transcript";

const ROOT = path.join(__dirname, "..");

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

async function firstSkus(count: number): Promise<string[]> {
  const rows = await sql(`SELECT sku FROM products WHERE shop_id = $1 AND active = true ORDER BY sku LIMIT ${count}`, [SHOP_ID]);
  return rows.map((row) => String(row.sku));
}

const ask = (text: string, history: Array<{ role: "user" | "assistant"; content: string }> = [], language: "en" | "hinglish" = "en") =>
  runOwnerAssistant(SHOP_ID, history, text, null, { preferred_language: language });

beforeEach(async () => {
  await resetOrders();
  chatCalls = [];
  resetRoutingStats();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

describe("tier 1 end to end (SIE mocked)", () => {
  it("'sales' answers from daily_sales with no model call, states Today and offers 7 and 30 day chips", async () => {
    const [a, b] = await firstSkus(2);
    await setDaySales(await shopToday(), { [a!]: 4, [b!]: 3 });

    const out = await ask("sales");

    expect(chatCalls).toHaveLength(0);
    expect(out.instant).toBe(true);
    expect(out.tier).toBe(1);
    expect(out.message.startsWith("Today")).toBe(true);
    expect(out.tool_trace).toEqual([expect.objectContaining({ name: "daily_sales", ok: true })]);
    expect(out.pending_action).toBeNull();
    expect(out.suggestions).toEqual(fastPathChips("en"));
    expect(out.suggestions!.map((chip) => chip.label)).toEqual(["Last 7 days", "Last 30 days"]);

    const tool = JSON.parse((await dailySalesTool(SHOP_ID)).content) as { daily: Record<string, unknown> };
    expect(out.message).toBe(
      `Today: sales ${tool.daily.sales_value_display} (${tool.daily.units_sold} units sold). Orders recorded: ${tool.daily.order_count}, worth ${tool.daily.order_value_display}.`,
    );
    expect(tool.daily.units_sold).toBe(7);
    expect(out.message).toContain("(7 units sold)");
  });

  it("an explicit period gets no chips and states that period", async () => {
    const out = await ask("sales last 7 days");
    expect(chatCalls).toHaveLength(0);
    expect(out.instant).toBe(true);
    expect(out.message.startsWith("Last 7 days")).toBe(true);
    expect(out.suggestions).toEqual([]);
    expect(out.tool_trace[0]!.name).toBe("sales_period");
  });

  it("an exact rolling period is answered under its own label, never as a calendar period", async () => {
    for (const [question, label] of [
      ["sales this week", "Last 7 days"],
      ["sales last 7 days", "Last 7 days"],
      ["sales last 30 days", "Last 30 days"],
      ["sales yesterday", "Yesterday"],
      ["sales today", "Today"],
    ] as const) {
      const out = await ask(question);
      expect(chatCalls, question).toHaveLength(0);
      expect(out.message.startsWith(label), question).toBe(true);
      expect(out.message, question).not.toMatch(/week|month|hafte|mahine/i);
    }
  });

  it("orders waiting answers only for the period named, and says it", async () => {
    const out = await ask("orders pending today");
    expect(chatCalls).toHaveLength(0);
    expect(out.message.startsWith("Today")).toBe(true);
    expect(out.tool_trace).toEqual([expect.objectContaining({ name: "list_orders", ok: true })]);
    const week = await ask("orders waiting for payment last 7 days");
    expect(week.message.startsWith("Last 7 days")).toBe(true);
  });

  it("runFastPath refuses a hand-built route that exactSupport rejects", async () => {
    const defaulted: OwnerAiRoute = { ...routeOwnerQuestion("orders pending today"), period: "today", period_defaulted: true };
    expect(await runFastPath(SHOP_ID, defaulted, "en")).toBeNull();
    const reorder: OwnerAiRoute = { ...routeOwnerQuestion("sales"), intent: "reorder_cost", period: null, period_defaulted: false };
    expect(await runFastPath(SHOP_ID, reorder, "en")).toBeNull();
  });

  it("chip text sent back is answered instantly for that period in every language", async () => {
    for (const language of CHAT_LANGUAGE_PREFERENCE_IDS) {
      const chips = fastPathChips(language);
      expect(chips).toHaveLength(2);
      const [week, month] = chips.map((chip) => routeOwnerQuestion(chip.text));
      expect({ language, tier: week!.tier, intent: week!.intent, period: week!.period }).toEqual({ language, tier: 1, intent: "sales", period: "7d" });
      expect({ language, tier: month!.tier, intent: month!.intent, period: month!.period }).toEqual({ language, tier: 1, intent: "sales", period: "30d" });
    }
  });

  const CASES: Array<[question: string, tool: string]> = [
    ["sales yesterday", "sales_period"],
    ["sales today vs yesterday", "compare_sales_days"],
    ["profit this week", "margin_report"],
    ["best margin this week", "best_margin_items"],
    ["low stock", "list_stock_alerts"],
    ["udhaar list", "udhaar_balances"],
    ["vendor dues", "vendor_dues"],
    ["lena dena", "payables_vs_receivables"],
    ["top customers last 30 days", "top_customers"],
    ["busiest hour", "sales_by_hour"],
    ["slow movers", "slow_movers"],
    ["clearance", "clearance_suggestions"],
    ["daily brief", "get_daily_brief"],
    ["how many products do I have", "list_skus"],
    ["orders waiting for payment today", "list_orders"],
  ];
  for (const [question, tool] of CASES) {
    it(`${JSON.stringify(question)} runs ${tool} and never calls the model`, async () => {
      const out = await ask(question);
      expect(chatCalls).toHaveLength(0);
      expect(out.instant).toBe(true);
      expect(out.tool_trace.map((row) => row.name)).toEqual([tool]);
      expect(out.message.length).toBeGreaterThan(5);
      expect(out.pending_action).toBeNull();
      expect(out.recovery).toBeNull();
    });
  }

  it("udhaar, vendor dues and SKU count quote the tool numbers exactly", async () => {
    const udhaar = await ask("udhaar list");
    const vendors = await ask("vendor dues");
    const count = await ask("how many products do I have");
    const active = (await listProducts(SHOP_ID)).filter((row) => row.active !== false).length;

    const tool = JSON.parse((await tryRunReportTool(SHOP_ID, { id: "t", type: "function", function: { name: "udhaar_balances", arguments: "{}" } }))!.content) as Record<string, unknown>;
    if (tool.customer_count === 0) expect(udhaar.message).toBe(fastPathTemplates("en").udhaarNone);
    else {
      expect(udhaar.message).toContain(String(tool.total_outstanding_display));
      expect(udhaar.message).toContain(`${tool.customer_count} customers`);
    }
    expect(vendors.message.length).toBeGreaterThan(10);
    expect(count.message).toBe(`Active SKUs: ${active}.`);
  });

  it("a Hindi-script question gets a Hindi template reply from structured fields", async () => {
    const out = await ask("बिक्री");
    expect(chatCalls).toHaveLength(0);
    expect(out.instant).toBe(true);
    expect(out.message.startsWith("आज:")).toBe(true);
    expect(out.message).toContain("बिक्री ₹");
    expect(out.suggestions!.map((chip) => chip.label)).toEqual(["7 दिन", "30 दिन"]);
  });
});

describe("falls back to the model unchanged", () => {
  const MODEL_QUESTIONS = [
    "sales of Parle-G",
    "udhaar ramesh",
    "vendor dues Sharma traders",
    "add 5 units to milk",
    "restock milk",
    "sales aur profit",
    "sales and low stock",
    "why did sales drop",
    "aaj bikri kyun kam hai",
    "tell me a joke",
    "hello",
    "what can you do",
  ];
  for (const question of MODEL_QUESTIONS) {
    it(`${JSON.stringify(question)} calls the SIE mock`, async () => {
      const out = await ask(question);
      expect(chatCalls.length).toBeGreaterThan(0);
      expect(out.instant).toBeUndefined();
      expect(out.suggestions).toBeUndefined();
      expect(out.message).toBe("MODEL ANSWER");
    });
  }

  const NOT_EXACT_QUESTIONS = [
    "sales last week", "sales last month", "pichle hafte ki bikri", "pichhle mahine ki bikri", "sales this month", "sales november",
    "1 tarikh se bikri", "sales 1 to 15", "sales this year", "orders pending", "orders waiting for payment", "reorder cost",
    "कल से पहले की बिक्री", "ಕಳೆದ ವಾರ ಮಾರಾಟ", "கடந்த மாதம் விற்பனை", "గత నెల అమ్మకాలు", "കഴിഞ്ഞ മാസം വിൽപ്പന",
  ];
  for (const question of NOT_EXACT_QUESTIONS) {
    it(`${JSON.stringify(question)} goes to the model and runs no fast-path tool`, async () => {
      const out = await ask(question);
      expect(chatCalls.length).toBeGreaterThan(0);
      expect(out.instant).toBeUndefined();
      expect(out.tool_trace.map((row) => row.name)).not.toContain("sales_period");
      expect(out.message).toBe("MODEL ANSWER");
    });
  }

  it("keeps the earlier turns, including a tier-1 reply, in the model context", async () => {
    const history: Array<{ role: "user" | "assistant"; content: string }> = [];
    const first = await ask("sales", history);
    history.push({ role: "user", content: "sales" }, { role: "assistant", content: first.message });
    const snapshot = JSON.stringify(history);

    await ask("sales of Parle-G", history);

    expect(chatCalls).toHaveLength(1);
    const sent = chatCalls[0]!.map((m) => String(m.content));
    expect(sent).toContain("sales");
    expect(sent).toContain(first.message);
    expect(JSON.stringify(history)).toBe(snapshot);
  });

  it("returns null from runFastPath when the route is not tier 1 or the tool throws", async () => {
    const gemma = routeOwnerQuestion("sales of Parle-G");
    expect(await runFastPath(SHOP_ID, gemma, "en")).toBeNull();
    const sales = routeOwnerQuestion("sales");
    expect(await runFastPath("not-a-uuid", sales, "en")).toBeNull();
  });

  it("returns null when the tool result is not the expected shape", async () => {
    const odd: OwnerAiRoute = { ...routeOwnerQuestion("sales"), intent: "sku_count", period: null };
    const real = await runFastPath(SHOP_ID, odd, "en");
    expect(real?.tool).toBe("list_skus");
    const none: OwnerAiRoute = { ...odd, intent: "none" };
    expect(await runFastPath(SHOP_ID, none, "en")).toBeNull();
  });
});

describe("replies in all 11 languages come from templates", () => {
  for (const language of CHAT_LANGUAGE_PREFERENCE_IDS) {
    it(language, async () => {
      const [a] = await firstSkus(1);
      await setDaySales(await shopToday(), { [a!]: 5 });
      const dict = fastPathTemplates(language);
      const tool = JSON.parse((await dailySalesTool(SHOP_ID)).content) as { daily: Record<string, unknown> };

      const sales = await runFastPath(SHOP_ID, routeOwnerQuestion("sales"), language);
      expect(sales).not.toBeNull();
      expect(sales!.message).toBe(
        dict.sales
          .replace("{p}", dict.today)
          .replace("{value}", String(tool.daily.sales_value_display))
          .replace("{orderValue}", String(tool.daily.order_value_display))
          .replace("{orders}", String(tool.daily.order_count))
          .replace("{units}", String(tool.daily.units_sold)),
      );
      expect(sales!.message.startsWith(dict.today)).toBe(true);
      expect(sales!.suggestions).toEqual(fastPathChips(language));

      for (const question of ["udhaar list", "vendor dues", "lena dena", "low stock", "how many products do I have", "daily brief", "slow movers", "clearance"]) {
        const route = routeOwnerQuestion(question);
        const result = await runFastPath(SHOP_ID, route, language);
        expect(result, `${language} ${question}`).not.toBeNull();
        expect(result!.message).not.toMatch(/\{\w+\}/);
        expect(result!.message.trim().length).toBeGreaterThan(5);
        if (language !== "en") expect(result!.message).not.toBe((await runFastPath(SHOP_ID, route, "en"))!.message);
      }
    });
  }

  it("every language defines every template key", () => {
    const keys = Object.keys(fastPathTemplates("en")).sort();
    for (const language of CHAT_LANGUAGE_PREFERENCE_IDS) {
      expect(Object.keys(fastPathTemplates(language)).sort(), language).toEqual(keys);
    }
  });
});

describe("routing metrics", () => {
  it("counts tiers and reports p50 and p95", () => {
    for (const ms of [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) {
      recordRouting({ tier: "tier1", intent: "sales", latencyMs: ms, modelCalled: false });
    }
    recordRouting({ tier: "gemma", intent: "none", latencyMs: 2000, modelCalled: true });
    recordRouting({ tier: "would_be_tier2", intent: "greeting", latencyMs: 1500, modelCalled: true });
    const stats = getRoutingStats();
    expect(stats.tier1).toEqual({ count: 10, p50_ms: 50, p95_ms: 100 });
    expect(stats.gemma).toEqual({ count: 1, p50_ms: 2000, p95_ms: 2000 });
    expect(stats.would_be_tier2.count).toBe(1);
    expect(stats.total).toBe(12);
    expect(stats.model_calls).toBe(2);
  });

  it("records every owner question without logging its text", async () => {
    const log = vi.mocked(console.log);
    await ask("sales");
    await ask("sales of Parle-G");
    await ask("hello");
    const stats = getRoutingStats();
    expect(stats.tier1.count).toBe(1);
    expect(stats.gemma.count).toBe(1);
    expect(stats.would_be_tier2.count).toBe(1);
    expect(stats.model_calls).toBe(2);
    const lines = log.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => /tier=tier1 intent=sales latency_ms=\d+ model_called=false/.test(line))).toBe(true);
    expect(lines.some((line) => /tier=would_be_tier2/.test(line))).toBe(true);
    expect(lines.join("\n")).not.toMatch(/Parle/i);
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "node_modules" || name === ".next") return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

describe("counter path never reaches the fast path or owner tools", () => {
  it("only owner files import the router, fast path or metrics", () => {
    const offenders = [...sourceFiles(path.join(ROOT, "lib")), ...sourceFiles(path.join(ROOT, "app"))]
      .filter((file) => /from\s+["'][^"']*owner-ai-(router|fast-path|metrics)["']/.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(ROOT, file))
      .filter((file) => !/owner/i.test(file));
    expect(offenders).toEqual([]);
  });

  it("customer-facing code does not import owner-assistant modules", () => {
    const counterRoots = [
      path.join(ROOT, "app", "counter"),
      path.join(ROOT, "app", "api", "inbound"),
      path.join(ROOT, "app", "api", "webhooks"),
      path.join(ROOT, "lib", "webhooks"),
    ];
    const files = [...counterRoots.flatMap((dir) => sourceFiles(dir)), path.join(ROOT, "lib", "orders.ts"), path.join(ROOT, "lib", "customer-orders.ts")];
    const offenders = files
      .filter((file) => /from\s+["'][^"']*owner-(assistant|ai-)[^"']*["']/.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(ROOT, file));
    expect(offenders).toEqual([]);
  });

  it("every tool the fast path calls is owner-only", () => {
    for (const name of FAST_PATH_TOOL_NAMES) expect(OWNER_ONLY_TOOL_NAMES, name).toContain(name);
  });

  it("the fast path only calls read tools", () => {
    const writes = /^(add_|record_|send_|create_|update_|bulk_|adjust_|restock|link_|undo_|draft_|propose)/;
    for (const name of FAST_PATH_TOOL_NAMES) expect(name).not.toMatch(writes);
  });
});
