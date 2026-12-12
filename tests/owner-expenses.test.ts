import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
let signedIn = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Step = (messages: Msg[]) => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  const base = (await import("./helpers/transcript")).sieMock(actual);
  return {
    ...base,
    async chat() {
      const step = script.shift();
      if (!step) throw new Error("unscripted chat call");
      const out = step([]);
      const toolCalls = out.tool
        ? [{ id: `call_${script.length}`, type: "function", function: { name: out.tool.name, arguments: JSON.stringify(out.tool.args) } }]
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

import { readFileSync } from "node:fs";
import path from "node:path";
import { OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import { buildBriefData, renderBrief } from "../lib/daily-brief";
import { buildExport } from "../lib/connectors/exports";
import { OWNER_AI_DEFAULT_FAVORITES } from "../lib/owner-ai-favorites";
import { ownerLanguageSystemAddon } from "../lib/owner-assistant-language";
import { CHAT_LANGUAGE_PREFERENCE_IDS } from "../lib/chat-language-preference";
import { runOwnerAssistant, OWNER_WRITE_TOOL_NAMES } from "../lib/owner-assistant";
import { expenseReportTool, resolveExpensePeriod, tryRunExpenseTool, withExpenseSource } from "../lib/owner-assistant-expenses";
import { buildMarginReport, marginReportTool } from "../lib/owner-assistant-reports";
import { getOwnerAnalytics } from "../lib/owner-ops";
import { getOwnerCharts } from "../lib/owner-charts";
import { overviewCardData } from "../lib/overview-data";
import { OVERVIEW_CARD_IDS, DEFAULT_LAYOUT } from "../lib/overview-cards";
import { pathRequiresOwnerAuth } from "../lib/owner-auth";
import {
  addExpense,
  expenseTotals,
  expensesByMonth,
  expensesTotalPaise,
  listExpenses,
  monthRange,
  profitPair,
  resolveExpenseCategory,
} from "../lib/owner-expenses";
import { periodProfit } from "../lib/owner-profit";
import { shopCalendar } from "../lib/shop-calendar";
import { OWNER_BOT_COMMANDS } from "../lib/telegram-connect";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const ROOT = path.join(__dirname, "..");
const today = () => shopCalendar().today;
const daysAgo = (n: number) => {
  const [y, m, d] = today().split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - n)).toISOString().slice(0, 10);
};
const call = (name: string, args: Record<string, unknown> = {}) => ({ id: "t", type: "function" as const, function: { name, arguments: JSON.stringify(args) } });

beforeEach(async () => {
  signedIn = true;
  script = [];
  await resetOrders();
  await sql(`DELETE FROM expenses WHERE shop_id = $1`, [SHOP_ID]);
  await sql(`DELETE FROM sales_daily WHERE shop_id = $1`, [SHOP_ID]);
});

describe("migration 037", () => {
  const migration = readFileSync(path.join(ROOT, "db/migrations/037_counter_expenses.sql"), "utf8");

  it("creates the expenses table with the shop and date index", async () => {
    const cols = await sql(`SELECT column_name FROM information_schema.columns WHERE table_name = 'expenses'`);
    expect(cols.map((c) => c.column_name).sort()).toEqual(
      ["amount_paise", "category", "created_at", "created_by", "id", "note", "paid_by", "shop_id", "spent_on"].sort(),
    );
    const idx = await sql(`SELECT indexdef FROM pg_indexes WHERE tablename = 'expenses' AND indexname = 'expenses_shop_spent_on_idx'`);
    expect(String(idx[0]!.indexdef)).toContain("(shop_id, spent_on)");
  });

  it("is idempotent", async () => {
    const { database } = await import("./helpers/transcript");
    const db = await database();
    await db.exec(migration);
    await db.exec(migration);
    expect(await sql(`SELECT count(*)::int AS n FROM expenses`)).toBeTruthy();
  });

  it("refuses bad rows at the database", async () => {
    const insert = (amount: number, category: string, paidBy: string, by: string) =>
      sql(`INSERT INTO expenses (shop_id, amount_paise, category, paid_by, created_by) VALUES ($1, $2, $3, $4, $5)`, [SHOP_ID, amount, category, paidBy, by]);
    await expect(insert(0, "rent", "cash", "web")).rejects.toThrow();
    await expect(insert(-5, "rent", "cash", "web")).rejects.toThrow();
    await expect(insert(100, "snacks", "cash", "web")).rejects.toThrow();
    await expect(insert(100, "rent", "card", "web")).rejects.toThrow();
    await expect(insert(100, "rent", "cash", "robot")).rejects.toThrow();
    await insert(100, "rent", "upi", "telegram");
    expect(await sql(`SELECT 1 FROM expenses WHERE shop_id = $1`, [SHOP_ID])).toHaveLength(1);
  });
});

describe("save, list and totals", () => {
  it("saves an expense dated today by default and returns it", async () => {
    const saved = await addExpense(SHOP_ID, { amountPaise: 5000, category: "tea_snacks", note: "  chai   for staff ", createdBy: "web" });
    expect(saved).toMatchObject({ amount_paise: 5000, amount_display: "₹50.00", category: "tea_snacks", paid_by: "cash", spent_on: today(), note: "chai for staff", created_by: "web" });
  });

  it("validates amount, category, payer, date and source", async () => {
    const bad = (input: Partial<Parameters<typeof addExpense>[1]>) =>
      addExpense(SHOP_ID, { amountPaise: 100, category: "rent", ...input } as Parameters<typeof addExpense>[1]);
    await expect(bad({ amountPaise: 0 })).rejects.toThrow(/above zero/);
    await expect(bad({ amountPaise: 1.5 })).rejects.toThrow();
    await expect(bad({ amountPaise: 999_999_999_999 })).rejects.toThrow(/too large/);
    await expect(bad({ category: "mystery" as never })).rejects.toThrow(/category/);
    await expect(bad({ paidBy: "card" as never })).rejects.toThrow(/cash or upi/);
    await expect(bad({ spentOn: "2026-02-30" })).rejects.toThrow(/YYYY-MM-DD/);
    await expect(bad({ spentOn: "2999-01-01" })).rejects.toThrow(/future/);
    await expect(bad({ createdBy: "robot" as never })).rejects.toThrow();
    await expect(addExpense("not-a-uuid", { amountPaise: 100, category: "rent" })).rejects.toThrow(/uuid/);
    expect(await sql(`SELECT 1 FROM expenses WHERE shop_id = $1`, [SHOP_ID])).toHaveLength(0);
  });

  it("lists by month and category, newest first, and totals by day and category", async () => {
    await addExpense(SHOP_ID, { amountPaise: 5000, category: "tea_snacks", spentOn: "2026-03-05" });
    await addExpense(SHOP_ID, { amountPaise: 2000, category: "tea_snacks", spentOn: "2026-03-05", paidBy: "upi" });
    await addExpense(SHOP_ID, { amountPaise: 120000, category: "electricity", spentOn: "2026-03-20" });
    await addExpense(SHOP_ID, { amountPaise: 9900, category: "rent", spentOn: "2026-04-01" });
    const march = monthRange("2026-03");
    expect(march).toEqual({ from: "2026-03-01", to: "2026-03-31" });
    const list = await listExpenses(SHOP_ID, march);
    expect(list.total).toBe(3);
    expect(list.items.map((e) => e.spent_on)).toEqual(["2026-03-20", "2026-03-05", "2026-03-05"]);
    expect((await listExpenses(SHOP_ID, { ...march, category: "tea_snacks" })).total).toBe(2);
    const totals = await expenseTotals(SHOP_ID, march.from, march.to);
    expect(totals.total_paise).toBe(127000);
    expect(totals.count).toBe(3);
    expect(totals.by_category.map((c) => [c.category, c.total_paise])).toEqual([["electricity", 120000], ["tea_snacks", 7000]]);
    expect(totals.by_day).toEqual([{ day: "2026-03-05", total_paise: 7000 }, { day: "2026-03-20", total_paise: 120000 }]);
    expect(await expensesTotalPaise(SHOP_ID, "2026-03-01", "2026-04-30")).toBe(136900);
    expect(monthRange("2026-12").to).toBe("2026-12-31");
    expect(() => monthRange("2026-13")).toThrow();
  });

  it("totals by month for the last months, oldest first", async () => {
    await addExpense(SHOP_ID, { amountPaise: 1000, category: "rent", spentOn: daysAgo(0) });
    const months = await expensesByMonth(SHOP_ID, 3);
    expect(months).toHaveLength(3);
    expect(months.at(-1)).toEqual({ month: today().slice(0, 7), total_paise: expect.any(Number) });
    expect(months.at(-1)!.total_paise).toBeGreaterThanOrEqual(1000);
  });

  it("maps typed categories", () => {
    expect(resolveExpenseCategory("Tea & Snacks")).toBe("tea_snacks");
    expect(resolveExpenseCategory("chai")).toBe("tea_snacks");
    expect(resolveExpenseCategory("bijli")).toBe("electricity");
    expect(resolveExpenseCategory("nonsense")).toBeNull();
  });
});

describe("profit maths: Counter profit and Actual profit", () => {
  it("takes expenses off Counter profit and keeps an unknown Counter profit unknown", () => {
    expect(profitPair(10000, 2500)).toMatchObject({ counter_profit_paise: 10000, expenses_paise: 2500, actual_profit_paise: 7500, actual_profit_display: "₹75.00" });
    expect(profitPair(1000, 2500).actual_profit_paise).toBe(-1500);
    expect(profitPair(null, 2500)).toMatchObject({ counter_profit_paise: null, actual_profit_paise: null });
  });

  async function sell(sku: string, qty: number, day: string) {
    await sql(
      `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
       SELECT $1, id, $3::date, $4, true FROM products WHERE shop_id = $1 AND sku = $2
       ON CONFLICT (shop_id, product_id, day) DO UPDATE SET qty = $4`,
      [SHOP_ID, sku, day, qty],
    );
  }

  it("periodProfit, margin_report, Analytics, charts, brief and Overview all show both figures", async () => {
    await sql(`UPDATE products SET price_paise = 1000, cost_paise = 600, cost_is_placeholder = false WHERE shop_id = $1 AND sku = 'BISC-MONACO'`, [SHOP_ID]);
    await sell("BISC-MONACO", 10, today());
    await addExpense(SHOP_ID, { amountPaise: 1500, category: "transport" });
    await addExpense(SHOP_ID, { amountPaise: 500, category: "tea_snacks" });
    // 10 units x (1000 - 600) = 4000 Counter profit, 2000 expenses, 2000 Actual profit.
    const pair = await periodProfit(SHOP_ID, today(), today());
    expect(pair).toMatchObject({ counter_profit_paise: 4000, expenses_paise: 2000, actual_profit_paise: 2000 });

    const margin = JSON.parse((await marginReportTool(SHOP_ID, { period: "today" })).content);
    expect(margin).toMatchObject({ profit_paise: 4000, counter_profit_paise: 4000, expenses_paise: 2000, actual_profit_paise: 2000, actual_profit_display: "₹20.00" });
    expect(margin.summary_sentence).toContain("Counter profit");
    expect(margin.summary_sentence).toContain("Actual profit");

    const analytics = await getOwnerAnalytics(SHOP_ID);
    expect((analytics.margin as Record<string, unknown>).actual_profit_display).toBeTruthy();
    expect((analytics.margin as Record<string, unknown>).expenses_paise).toBe(2000);

    const charts = await getOwnerCharts(SHOP_ID);
    expect(charts.expenses).toMatchObject({ total_paise: 2000, counter_profit_paise: 4000, actual_profit_paise: 2000 });
    expect(charts.expenses.by_day).toHaveLength(30);
    expect(charts.expenses.by_category.map((c) => c.category).sort()).toEqual(["tea_snacks", "transport"]);
    expect(charts.expenses.by_month).toHaveLength(6);

    const cards = await overviewCardData(SHOP_ID, ["sales_today", "expenses"]);
    expect(cards.sales_today).toMatchObject({ counter_profit_display: "₹40.00", expenses_display: "₹20.00", actual_profit_display: "₹20.00" });
    expect(cards.expenses).toMatchObject({ total: 2, total_display: "₹20.00", counter_profit_display: expect.any(String), actual_profit_display: expect.any(String) });

    const brief = await buildBriefData(SHOP_ID, { day: today() });
    expect(brief.margin).toMatchObject({ margin_paise: 4000, expenses_paise: 2000, actual_profit_paise: 2000 });
    const text = renderBrief({ ...brief, sales: { ...brief.sales, order_count: 1 } }, "en");
    expect(text).toContain("Counter profit");
    expect(text).toContain("Actual profit (Counter profit minus expenses): ₹20.00");
  });

  it("buildMarginReport keeps old callers working and reports both figures", () => {
    const period = { from: "2026-12-01", to: "2026-12-01", label: "today", days: 1 };
    const lines = [{ sku: "A", name: "A", units: 2, revenue_paise: 2000, cost_paise: 600 }];
    const none = buildMarginReport(period, lines);
    expect(none).toMatchObject({ profit_paise: 800, expenses_paise: 0, actual_profit_paise: 800 });
    const some = buildMarginReport(period, lines, 300);
    expect(some).toMatchObject({ counter_profit_paise: 800, actual_profit_paise: 500 });
    expect(some.summary_sentence).toContain("Actual profit (Counter profit minus expenses) is ₹5.00");
    const noCost = buildMarginReport(period, [{ sku: "B", name: "B", units: 1, revenue_paise: 500, cost_paise: null }], 300);
    expect(noCost.actual_profit_paise).toBeNull();
    expect(noCost.summary_sentence).toContain("Expenses in today were ₹3.00");
  });

  it("keeps the estimated-cost caveat next to the two profits", async () => {
    await sql(`UPDATE products SET price_paise = 1000, cost_paise = 850, cost_is_placeholder = true WHERE shop_id = $1 AND sku = 'BISC-MONACO'`, [SHOP_ID]);
    await sell("BISC-MONACO", 2, today());
    const out = JSON.parse((await expenseReportTool(SHOP_ID, { period: "today" })).content);
    expect(out.summary_sentence).toContain("estimated cost");
    const brief = await buildBriefData(SHOP_ID, { day: today() });
    expect(brief.margin.estimated_cost_skus).toBe(1);
  });
});

describe("owner expenses API", () => {
  const post = (body: unknown) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const get = (query: string) => new Request(`http://localhost/x?${query}`);
  const route = () => import("../app/api/owner/expenses/route");

  it("is owner-only", async () => {
    expect(pathRequiresOwnerAuth("/api/owner/expenses", new URLSearchParams())).toBe(true);
    signedIn = false;
    expect((await (await route()).GET(get(`shop_id=${SHOP_ID}`))).status).toBe(401);
    expect((await (await route()).POST(post({ shop_id: SHOP_ID, amount_rupees: 5, category: "rent" }))).status).toBe(401);
    expect(await sql(`SELECT 1 FROM expenses WHERE shop_id = $1`, [SHOP_ID])).toHaveLength(0);
  });

  it("saves an expense from the web and lists it with totals and both profits", async () => {
    const res = await (await route()).POST(post({ shop_id: SHOP_ID, amount_rupees: "50.50", category: "tea_snacks", note: "chai", paid_by: "upi" }));
    expect(res.status).toBe(201);
    expect((await res.json()).expense).toMatchObject({ amount_paise: 5050, paid_by: "upi", created_by: "web", category: "tea_snacks" });
    const listed = await (await (await route()).GET(get(`shop_id=${SHOP_ID}&month=${today().slice(0, 7)}`))).json();
    expect(listed.total).toBe(1);
    expect(listed.totals.total_paise).toBe(5050);
    expect(listed.profit).toHaveProperty("actual_profit_paise");
    expect(listed.profit).toHaveProperty("counter_profit_paise");
    const filtered = await (await (await route()).GET(get(`shop_id=${SHOP_ID}&category=rent`))).json();
    expect(filtered.total).toBe(0);
  });

  it("rejects bad input without a raw error", async () => {
    for (const body of [
      { shop_id: SHOP_ID, amount_rupees: 0, category: "rent" },
      { shop_id: SHOP_ID, amount_rupees: "abc", category: "rent" },
      { shop_id: SHOP_ID, amount_rupees: 5, category: "mystery" },
      { shop_id: SHOP_ID, amount_rupees: 5, category: "rent", paid_by: "card" },
      { shop_id: SHOP_ID, amount_rupees: 5, category: "rent", spent_on: "2999-01-01" },
      { amount_rupees: 5, category: "rent" },
    ]) {
      expect((await (await route()).POST(post(body))).status, JSON.stringify(body)).toBe(400);
    }
    expect((await (await route()).GET(get(`shop_id=${SHOP_ID}&month=2026-99`))).status).toBe(400);
    expect((await (await route()).GET(get(`shop_id=${SHOP_ID}&category=zzz`))).status).toBe(400);
    expect(await sql(`SELECT 1 FROM expenses WHERE shop_id = $1`, [SHOP_ID])).toHaveLength(0);
  });
});

describe("Owner AI: add_expense and expense_report", () => {
  it("is registered as an owner-only write and a read, with triggers in all 11 languages", () => {
    expect(OWNER_WRITE_TOOL_NAMES).toContain("add_expense");
    expect(OWNER_WRITE_TOOL_NAMES).not.toContain("expense_report");
    for (const name of ["add_expense", "expense_report"]) expect(OWNER_ONLY_TOOL_NAMES).toContain(name);
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) {
      const addon = ownerLanguageSystemAddon(id);
      expect(addon, id).toContain("add_expense");
      expect(addon, id).toContain("expense_report");
      expect(addon, id).toContain("Actual profit");
    }
    expect(OWNER_AI_DEFAULT_FAVORITES.length).toBeGreaterThan(0);
  });

  it("proposes a plan and writes nothing until Confirm, then saves with source ai", async () => {
    script = [
      () => ({ content: "", tool: { name: "add_expense", args: { amount_rupees: 50, category: "tea_snacks", note: "chai" } } }),
      () => ({ content: "Confirm to save ₹50 for tea." }),
      () => ({ content: "Confirm to save ₹50 for tea." }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "aaj chai pe 50 kharcha", null, { preferred_language: "en" });
    expect(planned.pending_action).not.toBeNull();
    expect(planned.pending_action!.tool).toBe("add_expense");
    expect(planned.pending_action!.summary).toContain("₹50.00");
    expect(await sql(`SELECT 1 FROM expenses WHERE shop_id = $1`, [SHOP_ID])).toHaveLength(0);
    script = [() => ({ content: "Saved." })];
    const done = await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    expect(done.activity_lines?.join(" ")).toContain("Recorded a ₹50.00");
    const rows = await sql(`SELECT amount_paise, category, note, paid_by, created_by, spent_on::text AS day FROM expenses WHERE shop_id = $1`, [SHOP_ID]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount_paise: 5000, category: "tea_snacks", note: "chai", paid_by: "cash", created_by: "ai", day: today() });
  });

  it("a Telegram confirm saves the row with source telegram", async () => {
    script = [
      () => ({ content: "", tool: { name: "add_expense", args: { amount_rupees: 120, category: "transport", paid_by: "upi" } } }),
      () => ({ content: "Please confirm." }),
      () => ({ content: "Please confirm." }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "/expense 120 auto", null, { preferred_language: "en" });
    script = [() => ({ content: "Saved." })];
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: withExpenseSource(planned.pending_action, "telegram") });
    const rows = await sql(`SELECT created_by, paid_by FROM expenses WHERE shop_id = $1`, [SHOP_ID]);
    expect(rows).toEqual([{ created_by: "telegram", paid_by: "upi" }]);
  });

  it("refuses unclear categories, bad amounts and future dates without writing", async () => {
    for (const args of [
      { amount_rupees: 0, category: "rent" },
      { amount_rupees: 50, category: "mystery" },
      { amount_rupees: 50, category: "rent", paid_by: "card" },
      { amount_rupees: 50, category: "rent", spent_on: "2999-01-01" },
      { amount_rupees: 50, category: "rent", spent_on: "yesterday" },
    ]) {
      const out = await tryRunExpenseTool(SHOP_ID, call("add_expense", args));
      expect(out!.ok, JSON.stringify(args)).toBe(false);
      expect((out as { pending?: unknown }).pending ?? null).toBeNull();
    }
    expect(await sql(`SELECT 1 FROM expenses WHERE shop_id = $1`, [SHOP_ID])).toHaveLength(0);
  });

  it("expense_report totals a period and category and gives both profits", async () => {
    await addExpense(SHOP_ID, { amountPaise: 5000, category: "tea_snacks", spentOn: today() });
    await addExpense(SHOP_ID, { amountPaise: 20000, category: "rent", spentOn: today() });
    await addExpense(SHOP_ID, { amountPaise: 99900, category: "rent", spentOn: "2020-01-15" });
    const month = JSON.parse((await tryRunExpenseTool(SHOP_ID, call("expense_report", {})))!.content);
    expect(month).toMatchObject({ total_paise: 25000, entry_count: 2 });
    expect(month.summary_sentence).toContain("Expenses for this month: ₹250.00");
    const rent = JSON.parse((await tryRunExpenseTool(SHOP_ID, call("expense_report", { period: "custom", from: "2020-01-01", to: "2020-01-31", category: "rent" })))!.content);
    expect(rent).toMatchObject({ total_paise: 99900, category: "rent" });
    const bad = await tryRunExpenseTool(SHOP_ID, call("expense_report", { period: "forever" }));
    expect(bad!.ok).toBe(false);
    const none = JSON.parse((await tryRunExpenseTool(SHOP_ID, call("expense_report", { period: "last_month" })))!.content);
    expect(none.summary_sentence).toContain("No expenses");
  });

  it("resolves calendar periods in shop time with Monday weeks", () => {
    const cal = shopCalendar();
    expect(resolveExpensePeriod({ period: "this month" })).toMatchObject(cal.this_month);
    expect(resolveExpensePeriod({ period: "last_week" })).toMatchObject(cal.last_week);
    expect(resolveExpensePeriod({})).toMatchObject({ from: cal.this_month.from });
    expect(resolveExpensePeriod({ period: "custom", from: "2026-01-01", to: "2026-01-31" })).toMatchObject({ from: "2026-01-01", to: "2026-01-31" });
    expect(resolveExpensePeriod({ period: "nope" })).toHaveProperty("error");
  });
});

describe("Overview, Telegram menu and export", () => {
  it("has an Expenses card in the catalogue but not in the default layout", () => {
    expect(OVERVIEW_CARD_IDS).toContain("expenses");
    expect(DEFAULT_LAYOUT).not.toContain("expenses");
  });

  it("lists /expense in the owner bot menu", () => {
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("expense");
  });

  it("exports expenses for a period", async () => {
    await addExpense(SHOP_ID, { amountPaise: 12345, category: "repairs", note: "fan", spentOn: today() });
    const { table } = await buildExport(SHOP_ID, "expenses", { period: "today" });
    expect(table.headers).toEqual(["Date", "Category", "Amount (Rs)", "Paid by", "Note", "Added via"]);
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0]).toContain("repairs");
    expect(table.rows[0]).toContain("fan");
  });
});

describe("owner desk wiring", () => {
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

  it("adds an Expenses area, panel, dialog and the Add expense button next to Sell at counter", async () => {
    const { OWNER_AREAS, areaIdForTab } = await import("../app/owner/desk-areas");
    expect(OWNER_AREAS.map((a) => a.id)).toContain("expenses");
    expect(areaIdForTab("expenses")).toBe("expenses");
    expect(read("app/owner/page.tsx")).toMatch(/<TabsContent value="expenses"/);
    const panel = read("app/owner/ExpensesPanel.tsx");
    expect(panel).toMatch(/\/api\/owner\/expenses/);
    expect(panel).toMatch(/Counter profit/);
    expect(panel).toMatch(/Actual profit/);
    expect(panel).toMatch(/Pager/);
    expect(read("app/owner/AddExpenseDialog.tsx")).toMatch(/Paid by/);
    const desk = read("app/owner/OrdersDesk.tsx");
    expect(desk.indexOf("Sell at counter")).toBeGreaterThan(-1);
    expect(desk.indexOf("Add expense")).toBeGreaterThan(desk.indexOf("Sell at counter"));
  });

  it("shows Counter profit and Actual profit side by side in Analytics and charts", () => {
    const panels = read("app/owner/panels.tsx");
    expect(panels).toMatch(/Counter profit \(7d\)/);
    expect(panels).toMatch(/Actual profit \(7d\)/);
    const charts = read("app/owner/OwnerCharts.tsx");
    expect(charts).toMatch(/Counter profit/);
    expect(charts).toMatch(/Actual profit/);
    expect(charts).toMatch(/Expenses by category/);
  });
});
