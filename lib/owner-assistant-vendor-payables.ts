/**
 * Owner AI vendor payables (what the shop owes its vendors). Reads: vendor_dues, vendor_account,
 * payables_vs_receivables. Writes: add_vendor_bill and record_vendor_payment only propose a plan;
 * the step runs after the owner's Confirm (confirm_pending_action), like add_udhaar.
 * Owner-only: names are listed in lib/counter-guardrails.ts.
 */
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import { formatPaiseDisplay } from "./analytics";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { planFromSteps, type OpsToolResult, type PendingOwnerStep } from "./owner-assistant-ops";
import { matchByName } from "./owner-assistant-reports";
import { listBalances } from "./udhaar";
import { rupeesToPaise as parseRupeesToPaise } from "./udhaar-input";
import {
  addBill,
  getBalance,
  parseDueDate,
  payablesTotals,
  PAYABLES_METHODS,
  recordPayment,
  vendorAccount,
  vendorDues,
  type PayablesMethod,
  type VendorDue,
} from "./vendor-payables";

export const VENDOR_PAYABLES_STEP_TOOLS = ["add_vendor_bill", "record_vendor_payment"] as const;

export const OWNER_VENDOR_PAYABLES_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "vendor_dues",
      description:
        "Which vendors the shop owes money to ('kis vendor ko kitna dena hai'): balance, oldest unpaid bill, overdue amount and next due date, biggest first, with the total payable. Filter with overdue_only or due_within_days (bills falling due in that many days, overdue ones included). Read-only. Quote summary_sentence; never add amounts yourself.",
      parameters: {
        type: "object",
        properties: {
          limit: { type: "number", description: "How many vendors to list, 1 to 50, default 10" },
          overdue_only: { type: "boolean", description: "Only vendors with an overdue amount" },
          due_within_days: { type: "number", description: "Only vendors with a bill due within this many days" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "vendor_account",
      description:
        "One vendor's account: balance, oldest unpaid bill, overdue amount and the latest bills and payments. Pass name (fuzzy). If several vendors match, the result is ambiguous: ask which one. Read-only.",
      parameters: {
        type: "object",
        properties: { name: { type: "string", description: "Vendor name (fuzzy)" } },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "add_vendor_bill",
      description:
        "Record a bill a vendor sent ('Sharma Traders ka 5000 ka bill likho'). Pass vendor, amount_rupees, optional bill_no, due_date (YYYY-MM-DD) or credit_days, note, and reorder_id when it is for a purchase order. Needs the owner's Confirm before anything is written. If several vendors match, ask which one.",
      parameters: {
        type: "object",
        properties: {
          vendor: { type: "string", description: "Vendor name (fuzzy)" },
          amount_rupees: { type: "number", description: "Bill total in rupees" },
          bill_no: { type: "string", description: "The vendor's bill or invoice number" },
          due_date: { type: "string", description: "YYYY-MM-DD" },
          credit_days: { type: "number", description: "Days of credit from today; used when due_date is not given" },
          note: { type: "string" },
          reorder_id: { type: "string", description: "Purchase order (reorder) id this bill is for" },
        },
        required: ["vendor", "amount_rupees"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "record_vendor_payment",
      description:
        "Record a payment the shop made to a vendor ('Sharma ko 2000 UPI se diye'). Pass vendor, amount_rupees, method (cash, upi, bank or cheque; ask if the owner did not say), optional reference and note. Needs the owner's Confirm. Refused when it is more than the vendor is owed, unless the owner explicitly says it is an advance (advance true).",
      parameters: {
        type: "object",
        properties: {
          vendor: { type: "string", description: "Vendor name (fuzzy)" },
          amount_rupees: { type: "number" },
          method: { type: "string", enum: [...PAYABLES_METHODS] },
          reference: { type: "string", description: "UPI or cheque reference" },
          note: { type: "string" },
          advance: { type: "boolean", description: "Only when the owner explicitly says this is an advance beyond what is owed" },
        },
        required: ["vendor", "amount_rupees", "method"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "payables_vs_receivables",
      description:
        "What the shop must pay vendors (payables) against what customers owe the shop (udhaar receivables), with the net. Read-only. Quote summary_sentence; never subtract amounts yourself.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

export const VENDOR_PAYABLES_TOOL_NAMES: readonly string[] = OWNER_VENDOR_PAYABLES_TOOLS.map((tool) => tool.function.name);

export const VENDOR_PAYABLES_SYSTEM_ADDON = `Vendor payables (what the shop owes vendors; vendor ko dena hai, vendor ka baaki, payable, bill, due, supplier dues): vendor_dues (who to pay, optional overdue_only, due_within_days) and vendor_account (one vendor) and payables_vs_receivables (payables against customer udhaar) are reads. add_vendor_bill and record_vendor_payment (ask cash, upi, bank or cheque if not said) only propose a plan; nothing is written until the owner confirms. Never mark a payment as an advance unless the owner says so. If a result is ambiguous, ask which vendor. This is separate from customer udhaar. Quote amounts from summary_sentence only.`;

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

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n === 0) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Same strict parser as the REST routes: at most two decimals, above zero, within the entry limit. */
function rupeesToPaise(raw: unknown): number | null {
  try {
    return parseRupeesToPaise(raw);
  } catch {
    return null;
  }
}

function dueLine(row: { overdue_paise: number; next_due_date: string | null }): string {
  const parts: string[] = [];
  if (row.overdue_paise > 0) parts.push(`${formatPaiseDisplay(row.overdue_paise)} overdue`);
  if (row.next_due_date) parts.push(`next due ${row.next_due_date}`);
  return parts.join(", ");
}

// ---------------------------------------------------------------------------
// Vendor lookup

type VendorRef = { id: string; name: string; phone: string | null };

async function findVendor(
  shopId: string,
  needleRaw: unknown,
): Promise<{ kind: "none" } | { kind: "one"; vendor: VendorRef } | { kind: "ambiguous"; vendors: VendorRef[] }> {
  const needle = typeof needleRaw === "string" ? needleRaw.trim() : "";
  const rows = await getPool().query(`SELECT id, name, phone FROM suppliers WHERE shop_id = $1 ORDER BY name ASC LIMIT 5000`, [shopId]);
  const items: VendorRef[] = rows.rows.map((row) => ({ id: String(row.id), name: String(row.name), phone: row.phone ? String(row.phone) : null }));
  const match = matchByName(needle, items);
  if (match.kind === "none") return { kind: "none" };
  if (match.kind === "one") return { kind: "one", vendor: match.item };
  return { kind: "ambiguous", vendors: match.items };
}

function ambiguousVendorResult(needle: string, vendors: VendorRef[]): ReadResult {
  const candidates = vendors.map((v) => ({ name: v.name, phone_last4: v.phone ? v.phone.replace(/\D/g, "").slice(-4) : null }));
  return {
    ok: true,
    content: JSON.stringify({
      ambiguous: true,
      candidates,
      question: `Which vendor do you mean: ${candidates.map((c) => c.name + (c.phone_last4 ? ` (phone ending ${c.phone_last4})` : "")).join(", ")}?`,
      summary_sentence: `${candidates.length} vendors match "${needle}".`,
    }),
    summary: `${candidates.length} vendors match "${needle}".`,
  };
}

async function pickVendor(shopId: string, raw: unknown): Promise<{ vendor: VendorRef } | { result: OpsToolResult }> {
  const needle = typeof raw === "string" ? raw.trim() : "";
  if (!needle) return { result: fail("Pass the vendor's name.") };
  const found = await findVendor(shopId, needle);
  if (found.kind === "none") return { result: fail(`No vendor matched "${needle}".`) };
  if (found.kind === "ambiguous") return { result: ambiguousVendorResult(needle, found.vendors) };
  return { vendor: found.vendor };
}

// ---------------------------------------------------------------------------
// Reads

async function loadDues(shopId: string, overdueOnly: boolean, withinDays: number | null, limit: number) {
  if (withinDays == null) {
    const page = await vendorDues(shopId, { sort: "balance", dir: "desc", overdueOnly, limit });
    return { shown: page.items, count: page.total, outstanding: page.total_outstanding_paise, overdue: page.total_overdue_paise };
  }
  const horizon = await getPool().query(`SELECT to_char(current_date + $1::int, 'YYYY-MM-DD') AS d`, [withinDays]);
  const last = String(horizon.rows[0]!.d);
  const all: VendorDue[] = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const page = await vendorDues(shopId, { sort: "due", dir: "asc", overdueOnly, limit: 100, offset });
    all.push(...page.items);
    if (page.items.length < 100) break;
  }
  const hits = all.filter((row) => row.next_due_date != null && row.next_due_date <= last);
  return {
    shown: hits.slice(0, limit),
    count: hits.length,
    outstanding: hits.reduce((sum, row) => sum + row.balance_paise, 0),
    overdue: hits.reduce((sum, row) => sum + row.overdue_paise, 0),
  };
}

export async function vendorDuesTool(shopId: string, args: Record<string, unknown>): Promise<ReadResult> {
  const limit = clampInt(args.limit, 10, 1, 50);
  const overdueOnly = args.overdue_only === true;
  const within = Number(args.due_within_days);
  const withinDays = Number.isFinite(within) && within >= 0 && args.due_within_days != null && args.due_within_days !== "" ? Math.min(365, Math.floor(within)) : null;
  const dues = await loadDues(shopId, overdueOnly, withinDays, limit);
  const filters: string[] = [];
  if (overdueOnly) filters.push("overdue");
  if (withinDays != null) filters.push(`due within ${withinDays} days`);
  const filterText = filters.length > 0 ? ` (${filters.join(", ")})` : "";
  const overdueSentence = `${dues.count} vendor${dues.count === 1 ? " has" : "s have"} overdue bills: ${formatPaiseDisplay(dues.overdue)} overdue (${formatPaiseDisplay(dues.outstanding)} total owed to them).`;
  const sentence =
    dues.count === 0
      ? `The shop owes no vendor anything${filterText}.`
      : overdueOnly
        ? overdueSentence
        : `The shop owes ${dues.count} vendor${dues.count === 1 ? "" : "s"} ${formatPaiseDisplay(dues.outstanding)} in total${filterText}, of which ${formatPaiseDisplay(dues.overdue)} is overdue. Biggest is ${dues.shown[0]!.name} with ${formatPaiseDisplay(dues.shown[0]!.balance_paise)}.`;
  return ok({
    vendors: dues.shown.map((row, i) => ({
      rank: i + 1,
      name: row.name,
      balance_paise: row.balance_paise,
      balance_display: formatPaiseDisplay(row.balance_paise),
      overdue_paise: row.overdue_paise,
      overdue_display: formatPaiseDisplay(row.overdue_paise),
      oldest_unpaid_days: row.oldest_unpaid_days,
      next_due_date: row.next_due_date,
    })),
    vendor_count: dues.count,
    shown_count: dues.shown.length,
    total_payable_paise: dues.outstanding,
    total_payable_display: formatPaiseDisplay(dues.outstanding),
    total_overdue_paise: dues.overdue,
    summary_sentence: sentence,
  });
}

export async function vendorAccountTool(shopId: string, args: Record<string, unknown>): Promise<ReadResult> {
  const needle = String(args.name ?? "").trim();
  if (!needle) return { ok: false, content: JSON.stringify({ error: "Pass the vendor's name." }), summary: "Pass the vendor's name." };
  const found = await findVendor(shopId, needle);
  if (found.kind === "none") return { ok: false, ...noVendor(needle) };
  if (found.kind === "ambiguous") return ambiguousVendorResult(needle, found.vendors);
  const account = await vendorAccount(shopId, found.vendor.id, { limit: 10 });
  const age = account.oldest_unpaid_days != null ? ` The oldest unpaid bill is ${account.oldest_unpaid_days} days old.` : "";
  const due = dueLine(account);
  const sentence =
    account.balance_paise > 0
      ? `The shop owes ${account.name} ${formatPaiseDisplay(account.balance_paise)}${due ? ` (${due})` : ""}.${age}`
      : account.balance_paise < 0
        ? `The shop has paid ${account.name} ${formatPaiseDisplay(-account.balance_paise)} in advance.`
        : `The shop owes ${account.name} nothing.`;
  return ok({
    vendor: { name: account.name, credit_days: account.credit_days },
    balance_paise: account.balance_paise,
    balance_display: formatPaiseDisplay(account.balance_paise),
    overdue_paise: account.overdue_paise,
    oldest_unpaid_days: account.oldest_unpaid_days,
    next_due_date: account.next_due_date,
    entries: account.items.map((e) => ({
      kind: e.kind,
      amount_paise: e.amount_paise,
      amount_display: formatPaiseDisplay(e.amount_paise),
      method: e.method,
      reference: e.reference,
      due_date: e.due_date,
      note: e.note,
      reversed: e.reversed,
      at: e.created_at.slice(0, 10),
    })),
    summary_sentence: sentence,
  });
}

function noVendor(needle: string): { content: string; summary: string } {
  const message = `No vendor matched "${needle}".`;
  return { content: JSON.stringify({ found: false, summary_sentence: message }), summary: message };
}

export async function payablesVsReceivablesTool(shopId: string): Promise<ReadResult> {
  const payables = await payablesTotals(shopId);
  const receivables = await listBalances(shopId, { limit: 1 });
  const net = receivables.total_outstanding_paise - payables.total_outstanding_paise;
  const netText =
    net > 0
      ? `customers owe you ${formatPaiseDisplay(net)} more than you owe vendors`
      : net < 0
        ? `you owe vendors ${formatPaiseDisplay(-net)} more than customers owe you`
        : "the two are equal";
  const sentence = `You owe vendors ${formatPaiseDisplay(payables.total_outstanding_paise)} (${formatPaiseDisplay(payables.total_overdue_paise)} overdue) and customers owe you ${formatPaiseDisplay(receivables.total_outstanding_paise)} in udhaar, so ${netText}.`;
  return ok({
    payables_paise: payables.total_outstanding_paise,
    payables_overdue_paise: payables.total_overdue_paise,
    vendors_owed: payables.vendors_owed,
    receivables_paise: receivables.total_outstanding_paise,
    customers_owing: receivables.total,
    net_receivable_paise: net,
    summary_sentence: sentence,
  });
}

// ---------------------------------------------------------------------------
// Writes (confirm-then-act). Nothing is written here.

function pendingResult(tool: "add_vendor_bill" | "record_vendor_payment", summary: string, args: Record<string, unknown>): OpsToolResult {
  const pending = planFromSteps([{ tool, summary, args }], summary);
  return {
    ok: true,
    content: JSON.stringify({ needs_confirmation: true, plan: pending, summary_sentence: `${summary}. Waiting for your Confirm.` }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
  };
}

function shortText(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export async function addVendorBillTool(shopId: string, args: Record<string, unknown>): Promise<OpsToolResult> {
  const amount = rupeesToPaise(args.amount_rupees);
  if (amount == null) return fail("Give the amount in rupees, above zero, with at most two decimals.");
  const picked = await pickVendor(shopId, args.vendor ?? args.name);
  if ("result" in picked) return picked.result;
  const { vendor } = picked;
  let dueDate: string | null;
  try {
    dueDate = parseDueDate(args.due_date);
  } catch {
    return fail("Give the due date as YYYY-MM-DD.");
  }
  const creditRaw = args.credit_days;
  if (!dueDate && creditRaw != null && creditRaw !== "") {
    const days = Number(creditRaw);
    if (!Number.isInteger(days) || days < 0 || days > 365) return fail("Credit days must be a whole number from 0 to 365.");
    const row = await getPool().query(`SELECT to_char(current_date + $1::int, 'YYYY-MM-DD') AS d`, [days]);
    dueDate = String(row.rows[0]!.d);
  }
  const reorderId = shortText(args.reorder_id, 60);
  const billNo = shortText(args.bill_no, 60);
  const note = shortText(args.note, 200);
  const balance = (await getBalance(shopId, vendor.id)).balance_paise;
  const summary = `Record a ${formatPaiseDisplay(amount)} bill from ${vendor.name}${billNo ? ` (bill ${billNo})` : ""}${dueDate ? `, due ${dueDate}` : ""}. The shop owes them ${formatPaiseDisplay(balance)} now and ${formatPaiseDisplay(balance + amount)} after`;
  return pendingResult("add_vendor_bill", summary, {
    vendor_id: vendor.id,
    vendor_name: vendor.name,
    amount_paise: amount,
    ...(billNo ? { bill_no: billNo } : {}),
    ...(dueDate ? { due_date: dueDate } : {}),
    ...(reorderId ? { reorder_id: reorderId } : {}),
    ...(note ? { note } : {}),
  });
}

export async function recordVendorPaymentTool(shopId: string, args: Record<string, unknown>): Promise<OpsToolResult> {
  const amount = rupeesToPaise(args.amount_rupees);
  if (amount == null) return fail("Give the amount in rupees, above zero, with at most two decimals.");
  const method = typeof args.method === "string" ? args.method.trim().toLowerCase() : "";
  if (!(PAYABLES_METHODS as readonly string[]).includes(method)) return fail("Ask the owner whether the payment was cash, upi, bank or cheque.");
  const picked = await pickVendor(shopId, args.vendor ?? args.name);
  if ("result" in picked) return picked.result;
  const { vendor } = picked;
  const advance = args.advance === true;
  const balance = (await getBalance(shopId, vendor.id)).balance_paise;
  if (!advance) {
    if (balance <= 0) return fail(`The shop owes ${vendor.name} nothing, so there is nothing to pay. If this is an advance, ask the owner to say so.`);
    if (amount > balance) return fail(`The shop owes ${vendor.name} only ${formatPaiseDisplay(balance)}, which is less than ${formatPaiseDisplay(amount)}. If this is an advance, ask the owner to say so.`);
  }
  const reference = shortText(args.reference, 60);
  const note = shortText(args.note, 200);
  const after = balance - amount;
  const summary = advance && amount > Math.max(0, balance)
    ? `Record a ${formatPaiseDisplay(amount)} ${method} payment to ${vendor.name} as an advance (owed ${formatPaiseDisplay(Math.max(0, balance))}, so ${formatPaiseDisplay(amount - Math.max(0, balance))} is paid ahead)`
    : `Record a ${formatPaiseDisplay(amount)} ${method} payment to ${vendor.name} (owed ${formatPaiseDisplay(balance)}, then ${formatPaiseDisplay(after)})`;
  return pendingResult("record_vendor_payment", summary, {
    vendor_id: vendor.id,
    vendor_name: vendor.name,
    amount_paise: amount,
    method,
    ...(advance ? { advance: true } : {}),
    ...(reference ? { reference } : {}),
    ...(note ? { note } : {}),
  });
}

/** Run a vendor payables tool; null when the name is not one of them. */
export async function tryRunVendorPayablesTool(shopId: string, call: ChatToolCall): Promise<OpsToolResult | ReadResult | null> {
  const name = call.function.name;
  if (!VENDOR_PAYABLES_TOOL_NAMES.includes(name)) return null;
  const args = parseArgs(call.function.arguments);
  switch (name) {
    case "vendor_dues":
      return vendorDuesTool(shopId, args);
    case "vendor_account":
      return vendorAccountTool(shopId, args);
    case "add_vendor_bill":
      return addVendorBillTool(shopId, args);
    case "record_vendor_payment":
      return recordVendorPaymentTool(shopId, args);
    default:
      return payablesVsReceivablesTool(shopId);
  }
}

// ---------------------------------------------------------------------------
// Confirmed steps

function bad(message: string): OpsToolResult {
  return { ok: false, content: JSON.stringify({ error: message }), summary: message };
}

export async function runVendorPayablesStep(shopId: string, step: PendingOwnerStep): Promise<OpsToolResult> {
  const vendorId = typeof step.args.vendor_id === "string" ? step.args.vendor_id : "";
  const name = typeof step.args.vendor_name === "string" ? step.args.vendor_name : "the vendor";
  const amount = typeof step.args.amount_paise === "number" ? step.args.amount_paise : NaN;
  const note = typeof step.args.note === "string" ? step.args.note : null;
  if (!vendorId || !Number.isInteger(amount) || amount <= 0) return bad("Invalid vendor payables plan");
  try {
    if (step.tool === "add_vendor_bill") {
      const done = await addBill(shopId, vendorId, amount, {
        billNo: typeof step.args.bill_no === "string" ? step.args.bill_no : null,
        dueDate: typeof step.args.due_date === "string" ? step.args.due_date : null,
        reorderId: typeof step.args.reorder_id === "string" ? step.args.reorder_id : null,
        note: note ?? "Added by Owner AI",
        createdBy: "owner",
      });
      const line = `Recorded a ${formatPaiseDisplay(amount)} bill from ${name}. The shop now owes them ${formatPaiseDisplay(done.balance_paise)}`;
      return {
        ok: true,
        content: JSON.stringify({ entry_id: done.id, balance_paise: done.balance_paise, due_date: done.due_date, summary_sentence: `${line}.` }),
        summary: line,
        activity_line: line,
      };
    }
    const method = typeof step.args.method === "string" && (PAYABLES_METHODS as readonly string[]).includes(step.args.method) ? (step.args.method as PayablesMethod) : null;
    if (!method) return bad("Invalid vendor payment plan");
    const done = await recordPayment(shopId, vendorId, amount, method, {
      advance: step.args.advance === true,
      reference: typeof step.args.reference === "string" ? step.args.reference : null,
      note: note ?? "Recorded by Owner AI",
      createdBy: "owner",
    });
    const owing = done.balance_paise >= 0 ? `The shop now owes them ${formatPaiseDisplay(done.balance_paise)}` : `They now hold ${formatPaiseDisplay(-done.balance_paise)} of the shop's money in advance`;
    const line = `Recorded a ${formatPaiseDisplay(amount)} ${method} payment to ${name}. ${owing}`;
    return {
      ok: true,
      content: JSON.stringify({ entry_id: done.id, balance_paise: done.balance_paise, summary_sentence: `${line}.` }),
      summary: line,
      activity_line: line,
    };
  } catch (err) {
    return bad(err instanceof HttpError || err instanceof Error ? err.message : "Nothing was recorded");
  }
}
