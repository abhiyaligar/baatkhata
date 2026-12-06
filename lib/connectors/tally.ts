/**
 * Tally Prime / ERP 9 voucher import XML plus a day-book CSV.
 * Assumptions are documented in docs/tally-export.md. Amounts are exact 2-decimal strings from integer paise.
 */
import { getPool } from "../db";
import { HttpError } from "../http-error";
import { resolvePeriod } from "./exports";
import { paiseToRupees, type Table } from "./sheet";

export type TallyMode = "daily" | "order";

export type TallyLedgerNames = {
  sales: string;
  purchase: string;
  cash: string;
  upi: string;
};

export const DEFAULT_LEDGER_NAMES: TallyLedgerNames = { sales: "Sales", purchase: "Purchase", cash: "Cash", upi: "UPI" };

export type Voucher = {
  type: "Sales" | "Purchase";
  /** YYYYMMDD */
  date: string;
  number: string;
  /** Ledger debited for Sales (the party/tender), credited for Purchase. */
  party: string;
  /** Sales or Purchase ledger. */
  counter: string;
  amountPaise: number;
  narration: string;
};

export type TallyOptions = {
  from: string;
  to: string;
  mode?: TallyMode;
  ledgers?: Partial<TallyLedgerNames>;
  company?: string;
};

export function parseLedgerNames(input: Partial<Record<keyof TallyLedgerNames, string | null | undefined>>): TallyLedgerNames {
  const out = { ...DEFAULT_LEDGER_NAMES };
  for (const key of Object.keys(out) as Array<keyof TallyLedgerNames>) {
    const raw = input[key];
    if (raw == null || raw.trim() === "") continue;
    const value = raw.replace(/\s+/g, " ").trim();
    if (value.length > 100) throw new HttpError(400, `${key} ledger name must be at most 100 characters`);
    out[key] = value;
  }
  return out;
}

/** XML 1.0 text: drop characters that are not allowed, then escape the five special ones. */
export function xmlEscape(text: string): string {
  return text
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const compact = (day: string) => day.replace(/-/g, "");

export type TallyShop = { name: string; gstNumber: string };

export async function loadTallyShop(shopId: string): Promise<TallyShop> {
  const result = await getPool().query(`SELECT name, gst_number FROM shops WHERE id = $1`, [shopId]);
  if (result.rows.length === 0) throw new HttpError(404, "Shop not found");
  return { name: String(result.rows[0]!.name ?? ""), gstNumber: result.rows[0]!.gst_number ? String(result.rows[0]!.gst_number).trim() : "" };
}

/** Sales vouchers from paid and on-credit orders, purchase vouchers from vendor bills (reversed bills left out). */
export async function buildVouchers(shopId: string, options: TallyOptions): Promise<Voucher[]> {
  const names = { ...DEFAULT_LEDGER_NAMES, ...options.ledgers };
  const mode = options.mode === "order" ? "order" : "daily";
  const vouchers: Voucher[] = [];

  const orders = await getPool().query(
    `SELECT o.id, to_char((coalesce(o.paid_at, o.created_at) AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
            o.status, o.pay_method, o.total_paise, c.name AS customer
     FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.shop_id = $1 AND o.status IN ('paid', 'on_credit') AND o.total_paise > 0
       AND (coalesce(o.paid_at, o.created_at) AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
     ORDER BY day ASC, o.created_at ASC, o.id ASC`,
    [shopId, options.from, options.to],
  );
  type Tender = { party: string; key: string; label: string };
  const tenderOf = (row: Record<string, unknown>): Tender => {
    if (row.status === "on_credit") {
      const party = row.customer ? String(row.customer).trim() : "";
      return { party: party || "Udhaar customers", key: `CR-${party || "UDHAAR"}`, label: "credit" };
    }
    return row.pay_method === "upi" ? { party: names.upi, key: "UPI", label: "UPI" } : { party: names.cash, key: "CASH", label: "cash" };
  };
  if (mode === "order") {
    for (const row of orders.rows) {
      const t = tenderOf(row);
      vouchers.push({
        type: "Sales",
        date: compact(String(row.day)),
        number: `BK-${String(row.id).slice(0, 8)}`,
        party: t.party,
        counter: names.sales,
        amountPaise: Number(row.total_paise),
        narration: `Baatkhata order ${String(row.id).slice(0, 8)} (${t.label})`,
      });
    }
  } else {
    const groups = new Map<string, Voucher & { count: number }>();
    for (const row of orders.rows) {
      const t = tenderOf(row);
      const day = compact(String(row.day));
      const key = `${day}|${t.key}`;
      const found = groups.get(key);
      if (found) {
        found.amountPaise += Number(row.total_paise);
        found.count += 1;
      } else {
        groups.set(key, {
          type: "Sales",
          date: day,
          number: `BK-S-${day}-${groups.size + 1}`,
          party: t.party,
          counter: names.sales,
          amountPaise: Number(row.total_paise),
          narration: "",
          count: 1,
        });
      }
    }
    for (const g of groups.values()) {
      const { count, ...v } = g;
      vouchers.push({ ...v, narration: `Baatkhata daily sales, ${count} order${count === 1 ? "" : "s"}` });
    }
  }

  const bills = await getPool().query(
    `SELECT l.id, to_char((l.created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day, l.amount_paise, l.reference, s.name AS vendor
     FROM vendor_ledger l JOIN suppliers s ON s.id = l.vendor_id
     WHERE l.shop_id = $1 AND l.kind = 'bill'
       AND NOT EXISTS (SELECT 1 FROM vendor_ledger r WHERE r.reversed_of = l.id)
       AND (l.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
     ORDER BY l.created_at ASC, l.id ASC`,
    [shopId, options.from, options.to],
  );
  for (const row of bills.rows) {
    const ref = row.reference ? String(row.reference).trim() : "";
    vouchers.push({
      type: "Purchase",
      date: compact(String(row.day)),
      number: ref ? ref.slice(0, 40) : `BK-P-${String(row.id).slice(0, 8)}`,
      party: String(row.vendor),
      counter: names.purchase,
      amountPaise: Number(row.amount_paise),
      narration: `Baatkhata vendor bill${ref ? ` ${ref}` : ""}`,
    });
  }
  vouchers.sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));
  return vouchers;
}

function voucherXml(v: Voucher, gstin: string): string {
  const amount = paiseToRupees(v.amountPaise);
  const sales = v.type === "Sales";
  // Tally: a debit entry has ISDEEMEDPOSITIVE Yes and a negative amount; a credit entry has No and a positive amount.
  const partyEntry = `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xmlEscape(v.party)}</LEDGERNAME><ISDEEMEDPOSITIVE>${sales ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${sales ? "-" : ""}${amount}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
  const counterEntry = `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xmlEscape(v.counter)}</LEDGERNAME><ISDEEMEDPOSITIVE>${sales ? "No" : "Yes"}</ISDEEMEDPOSITIVE><AMOUNT>${sales ? "" : "-"}${amount}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
  const gst = gstin ? `<GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE><CMPGSTIN>${xmlEscape(gstin)}</CMPGSTIN>` : "";
  return [
    `<TALLYMESSAGE xmlns:UDF="TallyUDF">`,
    `<VOUCHER VCHTYPE="${v.type}" ACTION="Create" OBJVIEW="Accounting Voucher View">`,
    `<DATE>${v.date}</DATE>`,
    `<VOUCHERTYPENAME>${v.type}</VOUCHERTYPENAME>`,
    `<VOUCHERNUMBER>${xmlEscape(v.number)}</VOUCHERNUMBER>`,
    `<PARTYLEDGERNAME>${xmlEscape(v.party)}</PARTYLEDGERNAME>`,
    `<NARRATION>${xmlEscape(v.narration)}</NARRATION>`,
    `<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>`,
    gst,
    partyEntry,
    counterEntry,
    `</VOUCHER>`,
    `</TALLYMESSAGE>`,
  ].join("");
}

export function renderTallyXml(vouchers: Voucher[], shop: TallyShop, company?: string): string {
  const companyName = (company?.trim() || shop.name).slice(0, 100);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<ENVELOPE>`,
    `<HEADER><TALLYREQUEST>Import Data</TALLYREQUEST><TYPE>Data</TYPE><ID>Vouchers</ID></HEADER>`,
    `<BODY><IMPORTDATA>`,
    `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${xmlEscape(companyName)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`,
    `<REQUESTDATA>`,
    ...vouchers.map((v) => voucherXml(v, shop.gstNumber)),
    `</REQUESTDATA>`,
    `</IMPORTDATA></BODY>`,
    `</ENVELOPE>`,
    ``,
  ].join("\n");
}

export function dayBookTable(vouchers: Voucher[]): Table {
  return {
    name: "Day book",
    headers: ["Date", "Voucher type", "Voucher no", "Party ledger", "Counter ledger", "Amount (Rs)", "Narration"],
    rows: vouchers.map((v) => [`${v.date.slice(0, 4)}-${v.date.slice(4, 6)}-${v.date.slice(6, 8)}`, v.type, v.number, v.party, v.counter, Number(paiseToRupees(v.amountPaise)), v.narration]),
  };
}

export type TallyParams = {
  period?: string | null;
  from?: string | null;
  to?: string | null;
  mode?: string | null;
  company?: string | null;
  ledgers?: Partial<Record<keyof TallyLedgerNames, string | null | undefined>>;
};

export async function buildTally(shopId: string, params: TallyParams): Promise<{ vouchers: Voucher[]; shop: TallyShop; label: string; company?: string }> {
  const range = resolvePeriod(params.period ?? "custom", params.from, params.to);
  const shop = await loadTallyShop(shopId);
  const vouchers = await buildVouchers(shopId, {
    from: range.from,
    to: range.to,
    mode: params.mode === "order" ? "order" : "daily",
    ledgers: parseLedgerNames(params.ledgers ?? {}),
  });
  return { vouchers, shop, label: range.label, company: params.company ?? undefined };
}
