/**
 * Owner AI counter expenses. add_expense only proposes a plan; the expense is saved after the owner's Confirm
 * (confirm_pending_action), like add_vendor_bill. expense_report is a read: totals for a period, by category.
 * Profit questions get both figures from margin_report: Counter profit (sales - cost of goods) and
 * Actual profit (Counter profit - expenses). Owner-only: names are listed in lib/counter-guardrails.ts.
 */
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import { formatPaiseDisplay } from "./analytics";
import { HttpError } from "./http-error";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_PAID_BY,
  addExpense,
  expenseTotals,
  isRealDay,
  resolveExpenseCategory,
  type ExpenseCategory,
  type ExpensePaidBy,
} from "./owner-expenses";
import { planFromSteps, type OpsToolResult, type PendingOwnerAction, type PendingOwnerStep } from "./owner-assistant-ops";
import { resolvePeriod } from "./owner-assistant-reports";
import { periodProfit } from "./owner-profit";
import { shopCalendar } from "./shop-calendar";
import { shopCalendarDay } from "./shop-time";
import { rupeesToPaise as parseRupeesToPaise } from "./udhaar-input";

export const EXPENSE_TOOL_NAMES: readonly string[] = ["add_expense", "expense_report"];

export const OWNER_EXPENSE_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "add_expense",
      description:
        "Record a counter expense, money spent to run the shop ('aaj chai pe 50 kharcha', 'bijli bill 1200 diya'). Pass amount_rupees and category (tea_snacks, transport, electricity, rent, salary, packing, repairs or other; ask if unclear), optional note, paid_by (cash or upi, default cash) and spent_on (YYYY-MM-DD, default today, never in the future). Not for stock purchases or vendor payments. Needs the owner's Confirm before anything is written.",
      parameters: {
        type: "object",
        properties: {
          amount_rupees: { type: "number", description: "Amount in rupees" },
          category: { type: "string", enum: [...EXPENSE_CATEGORIES] },
          note: { type: "string" },
          paid_by: { type: "string", enum: [...EXPENSE_PAID_BY] },
          spent_on: { type: "string", description: "YYYY-MM-DD, shop day. Default today." },
        },
        required: ["amount_rupees", "category"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "expense_report",
      description:
        "Counter expenses for a period ('is mahine kitna kharcha hua?'): total, by category, and Counter profit next to Actual profit for the same days. Pass period (today, yesterday, this_week, last_week, this_month, last_month, 7d, 30d or custom with from and to) and optional category. Read-only. Quote summary_sentence; never add amounts yourself.",
      parameters: {
        type: "object",
        properties: {
          period: { type: "string", description: "today, yesterday, this_week, last_week, this_month, last_month, 7d, 30d or custom. Default this_month." },
          from: { type: "string", description: "Start day YYYY-MM-DD (custom period)" },
          to: { type: "string", description: "End day YYYY-MM-DD, inclusive (custom period)" },
          category: { type: "string", enum: [...EXPENSE_CATEGORIES] },
        },
        additionalProperties: false,
      },
    },
  },
];

export const EXPENSE_SYSTEM_ADDON = `Counter expenses (kharcha, kharch, expense, chai, bijli, kiraya, salary, transport, packing, repairs; ಖರ್ಚು, खर्च): add_expense records one expense and only proposes a plan, nothing is written until the owner confirms; ask the category if it is not clear and ask cash or UPI only if they mention it. expense_report reads totals for a period and category. Counter expenses are not stock purchases and not vendor payments (those are add_vendor_bill and record_vendor_payment). Profit has two figures: Counter profit is sales minus cost of goods, Actual profit is Counter profit minus expenses. For any plain profit or munafa question call margin_report and always give both Counter profit and Actual profit with those names. Quote amounts from summary_sentence only.`;

type ReadResult = { ok: boolean; content: string; summary: string };

function ok(payload: Record<string, unknown> & { summary_sentence: string }): ReadResult {
  return { ok: true, content: JSON.stringify(payload), summary: payload.summary_sentence };
}

function fail(error: string): OpsToolResult {
  return { ok: false, content: JSON.stringify({ error, summary_sentence: error }), summary: error };
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function rupeesToPaise(raw: unknown): number | null {
  try {
    return parseRupeesToPaise(raw);
  } catch {
    return null;
  }
}

function shortText(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** The tool's own periods plus the calendar ones. Falls back to the shared report periods (today, yesterday, 7d, 30d, custom). */
export function resolveExpensePeriod(args: { period?: unknown; from?: unknown; to?: unknown }, now: Date = new Date()): { from: string; to: string; label: string } | { error: string } {
  const cal = shopCalendar(now);
  const raw = typeof args.period === "string" ? args.period.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
  const hasCustom = (typeof args.from === "string" && args.from.trim()) || (typeof args.to === "string" && args.to.trim());
  const key = raw || (hasCustom ? "custom" : "this_month");
  const calendar: Record<string, { from: string; to: string; label: string }> = {
    this_week: { ...cal.this_week, label: "this week" },
    last_week: { ...cal.last_week, label: "last week" },
    this_month: { ...cal.this_month, label: "this month" },
    last_month: { ...cal.last_month, label: "last month" },
  };
  if (calendar[key]) return calendar[key]!;
  const period = resolvePeriod({ period: key === "custom" ? "custom" : key, from: args.from, to: args.to }, cal.today);
  if ("error" in period) return { error: "period must be today, yesterday, this_week, last_week, this_month, last_month, 7d, 30d or custom with from and to" };
  return { from: period.from, to: period.to, label: period.label };
}

export async function expenseReportTool(shopId: string, args: Record<string, unknown>): Promise<ReadResult | OpsToolResult> {
  const period = resolveExpensePeriod(args);
  if ("error" in period) return fail(period.error);
  let category: ExpenseCategory | null = null;
  if (typeof args.category === "string" && args.category.trim()) {
    category = resolveExpenseCategory(args.category);
    if (!category) return fail(`Unknown expense category "${args.category}". Use one of ${EXPENSE_CATEGORIES.join(", ")}.`);
  }
  const [totals, profit] = await Promise.all([expenseTotals(shopId, period.from, period.to, category), periodProfit(shopId, period.from, period.to)]);
  const where = category ? ` on ${EXPENSE_CATEGORY_LABELS[category].toLowerCase()}` : "";
  let sentence =
    totals.count === 0
      ? `No expenses${where} recorded for ${period.label}.`
      : `Expenses${where} for ${period.label}: ${totals.total_display} in ${totals.count} entr${totals.count === 1 ? "y" : "ies"}.`;
  if (!category && totals.by_category.length > 0) {
    sentence += ` Biggest: ${totals.by_category.slice(0, 3).map((c) => `${c.label} ${formatPaiseDisplay(c.total_paise)}`).join(", ")}.`;
  }
  if (profit.counter_profit_paise != null) {
    sentence += ` Counter profit (sales minus cost of goods) is ${profit.counter_profit_display} and Actual profit (Counter profit minus all expenses) is ${profit.actual_profit_display} for the same days.`;
    if (profit.estimated_cost_skus > 0) sentence += " Some items use an estimated cost (85% of price), so Counter profit is an estimate.";
  }
  return ok({
    period,
    category,
    total_paise: totals.total_paise,
    total_display: totals.total_display,
    entry_count: totals.count,
    by_category: totals.by_category.map((c) => ({ category: c.category, label: c.label, total_paise: c.total_paise, total_display: formatPaiseDisplay(c.total_paise), count: c.count })),
    counter_profit_paise: profit.counter_profit_paise,
    counter_profit_display: profit.counter_profit_display,
    actual_profit_paise: profit.actual_profit_paise,
    actual_profit_display: profit.actual_profit_display,
    summary_sentence: sentence,
  });
}

export function addExpenseTool(args: Record<string, unknown>, now: Date = new Date()): OpsToolResult {
  const amount = rupeesToPaise(args.amount_rupees);
  if (amount == null) return fail("Give the amount in rupees, above zero, with at most two decimals.");
  const category = resolveExpenseCategory(args.category);
  if (!category) return fail(`Ask the owner which category this is: ${EXPENSE_CATEGORIES.map((c) => EXPENSE_CATEGORY_LABELS[c]).join(", ")}.`);
  const paidRaw = typeof args.paid_by === "string" && args.paid_by.trim() ? args.paid_by.trim().toLowerCase() : "cash";
  if (!(EXPENSE_PAID_BY as readonly string[]).includes(paidRaw)) return fail("Paid by must be cash or upi.");
  const paidBy = paidRaw as ExpensePaidBy;
  const today = shopCalendarDay(now);
  const spentOn = typeof args.spent_on === "string" && args.spent_on.trim() ? args.spent_on.trim() : today;
  if (!isRealDay(spentOn)) return fail("Give the date as YYYY-MM-DD.");
  if (spentOn > today) return fail("An expense cannot be dated in the future.");
  const note = shortText(args.note, 200);
  const summary = `Record a ${formatPaiseDisplay(amount)} ${EXPENSE_CATEGORY_LABELS[category].toLowerCase()} expense paid by ${paidBy}${spentOn === today ? " today" : ` on ${spentOn}`}${note ? ` (${note})` : ""}`;
  const pending = planFromSteps(
    [{ tool: "add_expense", summary, args: { amount_paise: amount, category, paid_by: paidBy, spent_on: spentOn, ...(note ? { note } : {}) } }],
    summary,
  );
  return {
    ok: true,
    content: JSON.stringify({ needs_confirmation: true, plan: pending, summary_sentence: `${summary}. Waiting for your Confirm.` }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
  };
}

/** Run an expense tool; null when the name is not one of them. */
export async function tryRunExpenseTool(shopId: string, call: ChatToolCall): Promise<OpsToolResult | ReadResult | null> {
  const name = call.function.name;
  if (!EXPENSE_TOOL_NAMES.includes(name)) return null;
  const args = parseArgs(call.function.arguments);
  return name === "add_expense" ? addExpenseTool(args) : expenseReportTool(shopId, args);
}

/** Marks add_expense and record_counter_purchase steps of a confirmed plan with the channel the owner confirmed on, so the saved row says where it came from. */
export function withExpenseSource(action: PendingOwnerAction | null | undefined, source: "telegram"): PendingOwnerAction | null | undefined {
  if (!action) return action;
  const mark = (step: PendingOwnerStep): PendingOwnerStep => ((step.tool === "add_expense" || step.tool === "record_counter_purchase") ? { ...step, args: { ...step.args, source } } : step);
  return { ...action, args: (action.tool === "add_expense" || action.tool === "record_counter_purchase") ? { ...action.args, source } : action.args, steps: action.steps.map(mark) };
}

function bad(message: string): OpsToolResult {
  return { ok: false, content: JSON.stringify({ error: message }), summary: message };
}

/** Confirmed step: saves the expense. */
export async function runExpenseStep(shopId: string, step: PendingOwnerStep): Promise<OpsToolResult> {
  const amount = typeof step.args.amount_paise === "number" ? step.args.amount_paise : NaN;
  const category = typeof step.args.category === "string" ? resolveExpenseCategory(step.args.category) : null;
  const paidBy = step.args.paid_by === "upi" ? "upi" : "cash";
  if (!Number.isInteger(amount) || amount <= 0 || !category) return bad("Invalid expense plan");
  try {
    const saved = await addExpense(shopId, {
      amountPaise: amount,
      category,
      note: typeof step.args.note === "string" ? step.args.note : null,
      paidBy,
      spentOn: typeof step.args.spent_on === "string" ? step.args.spent_on : null,
      createdBy: step.args.source === "telegram" ? "telegram" : "ai",
    });
    const line = `Recorded a ${saved.amount_display} ${saved.category_label.toLowerCase()} expense (${saved.paid_by}) for ${saved.spent_on}`;
    return { ok: true, content: JSON.stringify({ expense_id: saved.id, summary_sentence: `${line}.` }), summary: line, activity_line: line };
  } catch (err) {
    return bad(err instanceof HttpError || err instanceof Error ? err.message : "Nothing was recorded");
  }
}
