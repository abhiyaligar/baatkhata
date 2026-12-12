/**
 * Counter expenses: money the shop spends to run the counter (tea, transport, electricity, rent, salary, packing,
 * repairs). Separate from stock purchases and vendor payables. Days are shop-local (Asia/Kolkata) YYYY-MM-DD.
 *
 * Profit definitions used everywhere profit is shown:
 *   Counter profit = sales - cost of goods (the existing gross profit, margin_report / Analytics / daily brief).
 *   Actual profit  = counter profit - expenses for the same period.
 */
import { formatPaiseDisplay } from "./analytics";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, type ExpenseCategory } from "./expense-categories";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { addDays, shopCalendar } from "./shop-calendar";
import { shopCalendarDay } from "./shop-time";
import { MAX_ENTRY_PAISE } from "./udhaar";
import { rupeesToPaise } from "./udhaar-input";

export { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, type ExpenseCategory } from "./expense-categories";
export const EXPENSE_PAID_BY = ["cash", "upi"] as const;
export type ExpensePaidBy = (typeof EXPENSE_PAID_BY)[number];
export const EXPENSE_SOURCES = ["web", "telegram", "ai"] as const;
export type ExpenseSource = (typeof EXPENSE_SOURCES)[number];


const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_NOTE = 200;

export type Expense = {
  id: string;
  amount_paise: number;
  amount_display: string;
  category: ExpenseCategory;
  category_label: string;
  note: string | null;
  paid_by: ExpensePaidBy;
  spent_on: string;
  created_at: string;
  created_by: ExpenseSource;
};

export type ExpenseInput = {
  amountPaise: number;
  category: ExpenseCategory;
  note?: string | null;
  paidBy?: ExpensePaidBy;
  /** Shop-local day. Defaults to today in India. Future days are refused. */
  spentOn?: string | null;
  createdBy?: ExpenseSource;
};

export type ExpenseTotals = {
  from: string;
  to: string;
  total_paise: number;
  total_display: string;
  count: number;
  by_category: Array<{ category: ExpenseCategory; label: string; total_paise: number; count: number }>;
  by_day: Array<{ day: string; total_paise: number }>;
};

export function isExpenseCategory(value: unknown): value is ExpenseCategory {
  return typeof value === "string" && (EXPENSE_CATEGORIES as readonly string[]).includes(value);
}

function assertShop(shopId: string): void {
  if (!UUID_RE.test(shopId)) throw new HttpError(400, "shop_id must be a uuid");
}

export function isRealDay(value: string): boolean {
  if (!ISO_DAY.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d!));
  return utc.getUTCFullYear() === y && utc.getUTCMonth() === m! - 1 && utc.getUTCDate() === d;
}

/** First and last day of a YYYY-MM month. Pure. */
export function monthRange(month: string): { from: string; to: string } {
  if (!ISO_MONTH.test(month)) throw new HttpError(400, "month must be YYYY-MM");
  const from = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${String(y! + 1).padStart(4, "0")}-01-01` : `${String(y).padStart(4, "0")}-${String(m! + 1).padStart(2, "0")}-01`;
  return { from, to: addDays(next, -1) };
}

/** Normalizes a category typed by a person or a model ("Tea", "chai", "tea & snacks") to a known one, or null. Pure. */
export function resolveExpenseCategory(raw: unknown): ExpenseCategory | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim().toLowerCase().replace(/[\s&-]+/g, "_").replace(/_+/g, "_");
  if (isExpenseCategory(text)) return text;
  const aliases: Record<string, ExpenseCategory> = {
    tea: "tea_snacks", chai: "tea_snacks", snacks: "tea_snacks", tea_and_snacks: "tea_snacks", tea_snack: "tea_snacks", nashta: "tea_snacks",
    travel: "transport", transportation: "transport", fuel: "transport", petrol: "transport", auto: "transport", delivery: "transport",
    bijli: "electricity", power: "electricity", electric: "electricity", light_bill: "electricity", current: "electricity",
    kiraya: "rent", shop_rent: "rent",
    wages: "salary", wage: "salary", pagaar: "salary", staff: "salary", payroll: "salary",
    bags: "packing", packaging: "packing", carry_bags: "packing", thaili: "packing",
    repair: "repairs", maintenance: "repairs", marammat: "repairs",
    misc: "other", miscellaneous: "other", others: "other",
  };
  return aliases[text] ?? null;
}

function cleanNote(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim().slice(0, MAX_NOTE);
  return text || null;
}

function toExpense(row: Record<string, unknown>): Expense {
  const category = isExpenseCategory(row.category) ? row.category : "other";
  const amount = Number(row.amount_paise ?? 0);
  return {
    id: String(row.id),
    amount_paise: amount,
    amount_display: formatPaiseDisplay(amount),
    category,
    category_label: EXPENSE_CATEGORY_LABELS[category],
    note: row.note == null ? null : String(row.note),
    paid_by: row.paid_by === "upi" ? "upi" : "cash",
    spent_on: String(row.spent_on),
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    created_by: (EXPENSE_SOURCES as readonly string[]).includes(String(row.created_by)) ? (row.created_by as ExpenseSource) : "web",
  };
}

const COLUMNS = `id, amount_paise, category, note, paid_by, to_char(spent_on, 'YYYY-MM-DD') AS spent_on, created_at, created_by`;

/** Validates and saves one expense. */
export async function addExpense(shopId: string, input: ExpenseInput, now: Date = new Date()): Promise<Expense> {
  assertShop(shopId);
  const amount = input.amountPaise;
  if (!Number.isInteger(amount) || amount <= 0) throw new HttpError(400, "Amount must be above zero");
  if (amount > MAX_ENTRY_PAISE) throw new HttpError(400, "Amount is too large");
  if (!isExpenseCategory(input.category)) throw new HttpError(400, `category must be one of ${EXPENSE_CATEGORIES.join(", ")}`);
  const paidBy = input.paidBy ?? "cash";
  if (!(EXPENSE_PAID_BY as readonly string[]).includes(paidBy)) throw new HttpError(400, "paid_by must be cash or upi");
  const createdBy = input.createdBy ?? "web";
  if (!(EXPENSE_SOURCES as readonly string[]).includes(createdBy)) throw new HttpError(400, "created_by must be web, telegram or ai");
  const today = shopCalendarDay(now);
  const spentOn = input.spentOn ? input.spentOn.trim() : today;
  if (!isRealDay(spentOn)) throw new HttpError(400, "Date must be YYYY-MM-DD");
  if (spentOn > today) throw new HttpError(400, "An expense cannot be dated in the future");
  const result = await getPool().query(
    `INSERT INTO expenses (shop_id, amount_paise, category, note, paid_by, spent_on, created_by)
     VALUES ($1, $2, $3, $4, $5, $6::date, $7)
     RETURNING ${COLUMNS}`,
    [shopId, amount, input.category, cleanNote(input.note), paidBy, spentOn, createdBy],
  );
  return toExpense(result.rows[0]!);
}

export type ExpenseListOptions = { from?: string; to?: string; category?: ExpenseCategory | null; limit?: number; offset?: number };

/** Expenses newest first, optionally limited to a day range and one category. */
export async function listExpenses(shopId: string, options: ExpenseListOptions = {}): Promise<{ items: Expense[]; total: number; limit: number; offset: number }> {
  assertShop(shopId);
  const limit = Math.min(100, Math.max(1, options.limit ?? 25));
  const offset = Math.max(0, options.offset ?? 0);
  const where = [`shop_id = $1`];
  const params: unknown[] = [shopId];
  if (options.from) {
    params.push(options.from);
    where.push(`spent_on >= $${params.length}::date`);
  }
  if (options.to) {
    params.push(options.to);
    where.push(`spent_on <= $${params.length}::date`);
  }
  if (options.category) {
    params.push(options.category);
    where.push(`category = $${params.length}`);
  }
  const clause = where.join(" AND ");
  const pool = getPool();
  const [rows, count] = await Promise.all([
    pool.query(`SELECT ${COLUMNS} FROM expenses WHERE ${clause} ORDER BY spent_on DESC, created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`, params),
    pool.query(`SELECT count(*)::int AS n FROM expenses WHERE ${clause}`, params),
  ]);
  return { items: rows.rows.map(toExpense), total: Number(count.rows[0]?.n ?? 0), limit, offset };
}

/** Total, per category and per day for a day range, optionally one category. Days without spend are absent from by_day. */
export async function expenseTotals(shopId: string, from: string, to: string, category: ExpenseCategory | null = null): Promise<ExpenseTotals> {
  assertShop(shopId);
  if (!isRealDay(from) || !isRealDay(to) || from > to) throw new HttpError(400, "from and to must be YYYY-MM-DD, from not after to");
  const params: unknown[] = [shopId, from, to];
  let extra = "";
  if (category) {
    params.push(category);
    extra = ` AND category = $4`;
  }
  const base = `FROM expenses WHERE shop_id = $1 AND spent_on BETWEEN $2::date AND $3::date${extra}`;
  const pool = getPool();
  const [cats, days] = await Promise.all([
    pool.query(`SELECT category, sum(amount_paise)::bigint AS total, count(*)::int AS n ${base} GROUP BY category ORDER BY total DESC, category`, params),
    pool.query(`SELECT to_char(spent_on, 'YYYY-MM-DD') AS day, sum(amount_paise)::bigint AS total ${base} GROUP BY spent_on ORDER BY spent_on`, params),
  ]);
  const by_category = cats.rows.map((r) => {
    const key: ExpenseCategory = isExpenseCategory(r.category) ? r.category : "other";
    return { category: key, label: EXPENSE_CATEGORY_LABELS[key], total_paise: Number(r.total), count: Number(r.n) };
  });
  const total = by_category.reduce((sum, r) => sum + r.total_paise, 0);
  return {
    from,
    to,
    total_paise: total,
    total_display: formatPaiseDisplay(total),
    count: by_category.reduce((sum, r) => sum + r.count, 0),
    by_category,
    by_day: days.rows.map((r) => ({ day: String(r.day), total_paise: Number(r.total) })),
  };
}

/** Total expenses for a day range, in paise. */
export async function expensesTotalPaise(shopId: string, from: string, to: string): Promise<number> {
  assertShop(shopId);
  const r = await getPool().query(`SELECT coalesce(sum(amount_paise), 0)::bigint AS total FROM expenses WHERE shop_id = $1 AND spent_on BETWEEN $2::date AND $3::date`, [shopId, from, to]);
  return Number(r.rows[0]?.total ?? 0);
}

/** Monthly totals for the last `months` months including this one (oldest first). */
export async function expensesByMonth(shopId: string, months = 6, now: Date = new Date()): Promise<Array<{ month: string; total_paise: number }>> {
  assertShop(shopId);
  const today = shopCalendar(now).today;
  let cursor = `${today.slice(0, 7)}-01`;
  const keys: string[] = [];
  for (let i = 0; i < months; i++) {
    keys.unshift(cursor.slice(0, 7));
    cursor = `${addDays(cursor, -1).slice(0, 7)}-01`;
  }
  const r = await getPool().query(
    `SELECT to_char(spent_on, 'YYYY-MM') AS month, sum(amount_paise)::bigint AS total FROM expenses
     WHERE shop_id = $1 AND spent_on BETWEEN $2::date AND $3::date GROUP BY 1`,
    [shopId, `${keys[0]}-01`, today],
  );
  const byMonth = new Map(r.rows.map((row) => [String(row.month), Number(row.total)]));
  return keys.map((month) => ({ month, total_paise: byMonth.get(month) ?? 0 }));
}

export type ProfitPair = {
  counter_profit_paise: number | null;
  counter_profit_display: string | null;
  expenses_paise: number;
  expenses_display: string;
  actual_profit_paise: number | null;
  actual_profit_display: string | null;
};

/** Counter profit (sales - cost of goods) and Actual profit (counter profit - expenses). Null counter profit stays null. Pure. */
export function profitPair(counterProfitPaise: number | null, expensesPaise: number): ProfitPair {
  const actual = counterProfitPaise == null ? null : counterProfitPaise - expensesPaise;
  return {
    counter_profit_paise: counterProfitPaise,
    counter_profit_display: counterProfitPaise == null ? null : formatPaiseDisplay(counterProfitPaise),
    expenses_paise: expensesPaise,
    expenses_display: formatPaiseDisplay(expensesPaise),
    actual_profit_paise: actual,
    actual_profit_display: actual == null ? null : formatPaiseDisplay(actual),
  };
}

/** Parses the POST body of /api/owner/expenses: { amount_rupees, category, note?, paid_by?, spent_on? }. Throws HttpError(400). */
export function parseExpenseBody(body: Record<string, unknown> | null, createdBy: ExpenseSource = "web"): ExpenseInput {
  if (!body) throw new HttpError(400, "Send a JSON body");
  const category = resolveExpenseCategory(body.category);
  if (!category) throw new HttpError(400, `category must be one of ${EXPENSE_CATEGORIES.join(", ")}`);
  const paidBy = body.paid_by == null || body.paid_by === "" ? "cash" : String(body.paid_by).toLowerCase();
  if (!(EXPENSE_PAID_BY as readonly string[]).includes(paidBy)) throw new HttpError(400, "paid_by must be cash or upi");
  const spentOn = body.spent_on == null || body.spent_on === "" ? null : String(body.spent_on).trim();
  return {
    amountPaise: rupeesToPaise(body.amount_rupees),
    category,
    note: typeof body.note === "string" ? body.note : null,
    paidBy: paidBy as ExpensePaidBy,
    spentOn,
    createdBy,
  };
}
