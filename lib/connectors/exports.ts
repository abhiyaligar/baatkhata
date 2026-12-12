/**
 * Table builders for Excel / CSV exports. Each returns a Table (headers + rows); sheet.ts renders it.
 * Money columns are rupees with exactly two decimals (from integer paise). Reads go through the existing
 * helpers (listProducts, soldSkuLines, listBalances, getCustomerLedger, vendorDues, vendorAccount).
 */
import { getPool } from "../db";
import { HttpError } from "../http-error";
import { listProducts } from "../products";
import { soldSkuLines } from "../sales-source";
import { getCustomerLedger, listBalances } from "../udhaar";
import { vendorAccount, vendorDues } from "../vendor-payables";
import { MAX_EXPORT_ROWS, moneyCell, type Table } from "./sheet";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IST_OFFSET_MS = 330 * 60_000;

export const EXPORT_KINDS = ["stock", "sales", "orders", "udhaar", "udhaar-ledger", "vendors", "vendor-ledger", "expenses"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

export function isExportKind(value: string): value is ExportKind {
  return (EXPORT_KINDS as readonly string[]).includes(value);
}

export const PERIODS = ["today", "7d", "30d", "last_month", "custom"] as const;
export type Period = (typeof PERIODS)[number];

export type DateRange = { from: string; to: string; label: string };

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** A real YYYY-MM-DD calendar date, or null. */
export function parseIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || isoDate(parsed.getTime()) !== value ? null : value;
}

/** Shop days run on India time. `now` is injectable for tests. */
export function resolvePeriod(period: string | null | undefined, from?: string | null, to?: string | null, now = Date.now()): DateRange {
  const today = isoDate(now + IST_OFFSET_MS);
  const dayMs = 86_400_000;
  const back = (days: number) => isoDate(Date.parse(`${today}T00:00:00Z`) - days * dayMs);
  switch (period || "30d") {
    case "today":
      return { from: today, to: today, label: "today" };
    case "7d":
      return { from: back(6), to: today, label: "last-7-days" };
    case "30d":
      return { from: back(29), to: today, label: "last-30-days" };
    case "last_month": {
      const first = new Date(`${today.slice(0, 8)}01T00:00:00Z`);
      const lastPrev = new Date(first.getTime() - dayMs);
      const start = new Date(Date.UTC(lastPrev.getUTCFullYear(), lastPrev.getUTCMonth(), 1));
      return { from: isoDate(start.getTime()), to: isoDate(lastPrev.getTime()), label: "last-month" };
    }
    case "custom": {
      const f = parseIsoDate(from);
      const t = parseIsoDate(to);
      if (!f || !t) throw new HttpError(400, "from and to must be dates like 2026-04-01");
      if (f > t) throw new HttpError(400, "from must be on or before to");
      if ((Date.parse(`${t}T00:00:00Z`) - Date.parse(`${f}T00:00:00Z`)) / dayMs > 366) {
        throw new HttpError(400, "Choose a range of at most 366 days");
      }
      return { from: f, to: t, label: `${f}_to_${t}` };
    }
    default:
      throw new HttpError(400, `period must be one of ${PERIODS.join(", ")}`);
  }
}

function capRows(rows: unknown[][]): void {
  if (rows.length > MAX_EXPORT_ROWS) throw new HttpError(413, `Export is larger than ${MAX_EXPORT_ROWS} rows. Choose a shorter period`);
}

export async function stockTable(shopId: string): Promise<Table> {
  const products = await listProducts(shopId);
  const costs = await getPool().query(`SELECT sku, cost_paise FROM products WHERE shop_id = $1`, [shopId]);
  const costBySku = new Map(costs.rows.map((r) => [String(r.sku), r.cost_paise == null ? null : Number(r.cost_paise)]));
  const rows = products.map((p) => [
    String(p.sku),
    String(p.name),
    String(p.unit),
    moneyCell(Number(p.price_paise)),
    moneyCell(costBySku.get(String(p.sku)) ?? null),
    Number(p.on_hand),
    Number(p.safety_days),
    p.supplier_name ? String(p.supplier_name) : "",
    p.substitute_group ? String(p.substitute_group) : "",
    Array.isArray(p.aliases) ? (p.aliases as string[]).join(" | ") : "",
    p.active === false ? "no" : "yes",
  ]);
  capRows(rows);
  return {
    name: "Stock",
    headers: ["SKU", "Name", "Unit", "Price (Rs)", "Cost (Rs)", "On hand", "Safety days", "Vendor", "Substitute group", "Aliases", "Active"],
    rows,
  };
}

export async function salesTable(shopId: string, range: DateRange): Promise<Table> {
  const lines = (await soldSkuLines(shopId, range.from, range.to)).sort((a, b) => b.revenue_paise - a.revenue_paise || a.sku.localeCompare(b.sku));
  const rows = lines.map((l) => [l.sku, l.name, l.units, moneyCell(l.revenue_paise), moneyCell(l.cost_paise), l.cost_is_placeholder ? "estimate" : l.cost_paise == null ? "" : "owner"]);
  capRows(rows);
  return { name: "Sales", headers: ["SKU", "Name", "Units sold", "Revenue (Rs)", "Unit cost (Rs)", "Cost basis"], rows };
}

export async function ordersTable(shopId: string, range: DateRange): Promise<Table> {
  const result = await getPool().query(
    `SELECT o.id, to_char(o.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS at, o.status, o.pay_method, o.total_paise, o.input_format, o.source,
            c.name AS customer, (SELECT count(*) FROM order_lines l WHERE l.order_id = o.id)::int AS lines
     FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.shop_id = $1
       AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
     ORDER BY o.created_at ASC, o.id ASC
     LIMIT ${MAX_EXPORT_ROWS + 1}`,
    [shopId, range.from, range.to],
  );
  const rows = result.rows.map((r) => [String(r.id), String(r.at), r.customer ? String(r.customer) : "", String(r.status), r.pay_method ? String(r.pay_method) : "", Number(r.lines), moneyCell(Number(r.total_paise)), String(r.input_format), String(r.source ?? "unknown")]);
  capRows(rows);
  return { name: "Orders", headers: ["Order id", "Date (IST)", "Customer", "Status", "Payment", "Lines", "Total (Rs)", "Input", "Channel"], rows };
}

export async function udhaarTable(shopId: string): Promise<Table> {
  const rows: Array<Array<string | number | null>> = [];
  for (let offset = 0; ; offset += 100) {
    const page = await listBalances(shopId, { limit: 100, offset, sort: "name" });
    for (const c of page.items) {
      rows.push([c.name, c.phone ?? "", moneyCell(c.balance_paise), c.oldest_unpaid_days ?? "", c.last_entry_at ? c.last_entry_at.slice(0, 10) : ""]);
    }
    if (offset + 100 >= page.total) break;
    capRows(rows);
  }
  capRows(rows);
  return { name: "Udhaar balances", headers: ["Customer", "Phone", "Balance owed (Rs)", "Oldest unpaid (days)", "Last entry"], rows };
}

/** Ledger entries for one customer, or for every customer who owes money when customerId is empty. */
export async function udhaarLedgerTable(shopId: string, customerId?: string | null): Promise<Table> {
  const ids: Array<{ id: string; name: string }> = [];
  if (customerId) {
    if (!UUID_RE.test(customerId)) throw new HttpError(400, "customer_id must be a uuid");
    ids.push({ id: customerId, name: "" });
  } else {
    for (let offset = 0; ; offset += 100) {
      const page = await listBalances(shopId, { limit: 100, offset, sort: "name" });
      ids.push(...page.items.map((c) => ({ id: c.customer_id, name: c.name })));
      if (offset + 100 >= page.total) break;
    }
  }
  const rows: Array<Array<string | number | null>> = [];
  for (const c of ids) {
    for (let offset = 0; ; offset += 100) {
      const page = await getCustomerLedger(shopId, c.id, { limit: 100, offset });
      for (const e of page.items) {
        rows.push([e.created_at.slice(0, 10), page.name, e.kind, e.method ?? "", moneyCell(e.amount_paise * e.sign), e.reversed ? "reversed" : e.reversed_of ? "reversal" : "", e.note ?? ""]);
      }
      if (offset + 100 >= page.total) break;
      capRows(rows);
    }
    capRows(rows);
  }
  rows.sort((a, b) => String(a[1]).localeCompare(String(b[1])) || String(a[0]).localeCompare(String(b[0])));
  return { name: "Udhaar ledger", headers: ["Date", "Customer", "Type", "Method", "Amount (Rs, credit +, payment -)", "Flag", "Note"], rows };
}

export async function vendorsTable(shopId: string): Promise<Table> {
  const rows: Array<Array<string | number | null>> = [];
  for (let offset = 0; ; offset += 100) {
    const page = await vendorDues(shopId, { limit: 100, offset, sort: "name" });
    for (const v of page.items) {
      rows.push([v.name, v.phone ?? "", moneyCell(v.balance_paise), moneyCell(v.overdue_paise), v.next_due_date ?? "", v.credit_days ?? "", v.oldest_unpaid_days ?? ""]);
    }
    if (offset + 100 >= page.total) break;
    capRows(rows);
  }
  return { name: "Vendor dues", headers: ["Vendor", "Phone", "Owed (Rs)", "Overdue (Rs)", "Next due", "Credit days", "Oldest unpaid (days)"], rows };
}

/** Ledger entries for one vendor, or for every vendor the shop owes when vendorId is empty. */
export async function vendorLedgerTable(shopId: string, vendorId?: string | null): Promise<Table> {
  const ids: string[] = [];
  if (vendorId) {
    if (!UUID_RE.test(vendorId)) throw new HttpError(400, "vendor_id must be a uuid");
    ids.push(vendorId);
  } else {
    for (let offset = 0; ; offset += 100) {
      const page = await vendorDues(shopId, { limit: 100, offset, sort: "name" });
      ids.push(...page.items.map((v) => v.vendor_id));
      if (offset + 100 >= page.total) break;
    }
  }
  const rows: Array<Array<string | number | null>> = [];
  for (const id of ids) {
    for (let offset = 0; ; offset += 100) {
      const page = await vendorAccount(shopId, id, { limit: 100, offset });
      for (const e of page.items) {
        rows.push([e.created_at.slice(0, 10), page.name, e.kind, e.method ?? "", moneyCell(e.amount_paise * e.sign), e.reference ?? "", e.due_date ?? "", e.reversed ? "reversed" : e.reversed_of ? "reversal" : "", e.note ?? ""]);
      }
      if (offset + 100 >= page.total) break;
      capRows(rows);
    }
    capRows(rows);
  }
  rows.sort((a, b) => String(a[1]).localeCompare(String(b[1])) || String(a[0]).localeCompare(String(b[0])));
  return { name: "Vendor ledger", headers: ["Date", "Vendor", "Type", "Method", "Amount (Rs, bill +, payment -)", "Reference", "Due date", "Flag", "Note"], rows };
}

/** Counter expenses in a period, oldest first. */
export async function expensesTable(shopId: string, range: DateRange): Promise<Table> {
  const result = await getPool().query(
    `SELECT to_char(spent_on, 'YYYY-MM-DD') AS day, category, amount_paise, paid_by, note, created_by
     FROM expenses WHERE shop_id = $1 AND spent_on BETWEEN $2::date AND $3::date
     ORDER BY spent_on ASC, created_at ASC, id ASC
     LIMIT ${MAX_EXPORT_ROWS + 1}`,
    [shopId, range.from, range.to],
  );
  const rows = result.rows.map((r) => [String(r.day), String(r.category), moneyCell(Number(r.amount_paise)), String(r.paid_by), r.note ? String(r.note) : "", String(r.created_by)]);
  capRows(rows);
  return { name: "Expenses", headers: ["Date", "Category", "Amount (Rs)", "Paid by", "Note", "Added via"], rows };
}

export type ExportParams = { period?: string | null; from?: string | null; to?: string | null; customerId?: string | null; vendorId?: string | null };

/** Build the table for an export kind. Returns the label used in the filename. */
export async function buildExport(shopId: string, kind: ExportKind, params: ExportParams = {}): Promise<{ table: Table; label: string }> {
  switch (kind) {
    case "stock":
      return { table: await stockTable(shopId), label: "" };
    case "sales": {
      const range = resolvePeriod(params.period, params.from, params.to);
      return { table: await salesTable(shopId, range), label: range.label };
    }
    case "orders": {
      const range = resolvePeriod(params.period, params.from, params.to);
      return { table: await ordersTable(shopId, range), label: range.label };
    }
    case "udhaar":
      return { table: await udhaarTable(shopId), label: "" };
    case "udhaar-ledger":
      return { table: await udhaarLedgerTable(shopId, params.customerId), label: "" };
    case "vendors":
      return { table: await vendorsTable(shopId), label: "" };
    case "vendor-ledger":
      return { table: await vendorLedgerTable(shopId, params.vendorId), label: "" };
    case "expenses": {
      const range = resolvePeriod(params.period, params.from, params.to);
      return { table: await expensesTable(shopId, range), label: range.label };
    }
  }
}
