import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock((await orig()) as Record<string, unknown>));

import { buildExport, parseIsoDate, resolvePeriod } from "../lib/connectors/exports";
import { createDownloadToken, generate, verifyDownloadToken } from "../lib/connectors/generate";
import { MAX_DATA_ROWS, MAX_FILE_BYTES, paiseToRupees, parseCsv, parseUpload, sanitizeCell, toCsv, toXlsx } from "../lib/connectors/sheet";
import { connectorStatuses } from "../lib/connectors/status";
import { buildTally, buildVouchers, renderTallyXml, xmlEscape } from "../lib/connectors/tally";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

describe("sheet helpers", () => {
  it("neutralises formula-leading cells", () => {
    for (const bad of ["=1+1", "+5", "-5", "@SUM(A1)", "\tx", "\rx"]) expect(sanitizeCell(bad)).toBe(`'${bad}`);
    expect(sanitizeCell("Rice")).toBe("Rice");
    expect(sanitizeCell(-5)).toBe(-5);
  });

  it("writes RFC 4180 csv and reads it back", () => {
    const table = { name: "t", headers: ["a", "b"], rows: [['say "hi", ok', "line1\nline2"], ["=cmd", 5]] };
    const text = toCsv(table);
    expect(text).toContain('"say ""hi"", ok"');
    expect(text).toContain("'=cmd");
    const grid = parseCsv(text);
    expect(grid[1]).toEqual(['say "hi", ok', "line1\nline2"]);
    expect(grid[2]).toEqual(["'=cmd", "5"]);
  });

  it("converts paise to rupees exactly", () => {
    expect(paiseToRupees(0)).toBe("0.00");
    expect(paiseToRupees(5)).toBe("0.05");
    expect(paiseToRupees(123456789)).toBe("1234567.89");
    expect(paiseToRupees(-250)).toBe("-2.50");
  });

  it("writes xlsx that exceljs reads back, with the guard applied", async () => {
    const buf = await toXlsx([{ name: "Stock", headers: ["SKU", "Name"], rows: [["A1", "=HYPERLINK(\"x\")"], ["A2", "Dal"]] }]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buf as unknown as ExcelJS.Buffer);
    const sheet = book.getWorksheet("Stock")!;
    expect(sheet.getRow(2).getCell(2).value).toBe("'=HYPERLINK(\"x\")");
    const parsed = await parseUpload(buf, "x.xlsx");
    expect(parsed.headers).toEqual(["SKU", "Name"]);
    expect(parsed.rows[0]).toEqual(["A1", '=HYPERLINK("x")']);
  });

  it("enforces the size and row limits", async () => {
    await expect(parseUpload(Buffer.alloc(MAX_FILE_BYTES + 1, 97), "big.csv")).rejects.toMatchObject({ status: 413 });
    const rows = Array.from({ length: MAX_DATA_ROWS + 1 }, (_, i) => `S${i},N${i}`).join("\n");
    await expect(parseUpload(Buffer.from(`sku,name\n${rows}`), "many.csv")).rejects.toMatchObject({ status: 413 });
    const ok = Array.from({ length: MAX_DATA_ROWS }, (_, i) => `S${i},N${i}`).join("\n");
    expect((await parseUpload(Buffer.from(`sku,name\n${ok}`), "ok.csv")).rows).toHaveLength(MAX_DATA_ROWS);
    await expect(parseUpload(Buffer.from("x"), "a.pdf")).rejects.toMatchObject({ status: 400 });
  });
});

describe("periods", () => {
  const now = Date.parse("2026-05-15T10:00:00Z");
  it("resolves named periods and validates custom ranges", () => {
    expect(resolvePeriod("today", null, null, now)).toMatchObject({ from: "2026-05-15", to: "2026-05-15" });
    expect(resolvePeriod("7d", null, null, now).from).toBe("2026-05-09");
    expect(resolvePeriod("30d", null, null, now).from).toBe("2026-04-16");
    expect(resolvePeriod("last_month", null, null, now)).toMatchObject({ from: "2026-04-01", to: "2026-04-30" });
    expect(resolvePeriod("custom", "2026-01-01", "2026-01-31", now).label).toBe("2026-01-01_to_2026-01-31");
    expect(() => resolvePeriod("custom", "2026-02-30", "2026-03-01", now)).toThrow();
    expect(() => resolvePeriod("custom", "2026-03-02", "2026-03-01", now)).toThrow();
    expect(() => resolvePeriod("custom", "2024-01-01", "2026-03-01", now)).toThrow();
    expect(() => resolvePeriod("yearly", null, null, now)).toThrow();
    expect(parseIsoDate("2026-13-01")).toBeNull();
  });
});

describe("exports and tally", () => {
  beforeEach(async () => {
    await resetOrders();
  });

  it("exports stock with exact rupees and guarded text", async () => {
    await sql(`UPDATE products SET name = '=EVIL()' WHERE sku = (SELECT sku FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 1)`, [SHOP_ID]);
    const { table } = await buildExport(SHOP_ID, "stock");
    expect(table.headers).toContain("Price (Rs)");
    const first = table.rows[0]!;
    const price = (await sql(`SELECT price_paise FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 1`, [SHOP_ID]))[0]!.price_paise;
    expect(first[3]).toBe(Number(paiseToRupees(Number(price))));
    const file = await generate({ kind: "export", shop_id: SHOP_ID, export_kind: "stock", format: "csv" });
    expect(String(file.body)).toContain("'=EVIL()");
    expect(file.filename).toMatch(/^baatkhata-stock-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it("exports udhaar balances and ledger", async () => {
    const c = await sql(`INSERT INTO customers (shop_id, name, phone, language) VALUES ($1, 'Asha', '9876500001', 'en') RETURNING id`, [SHOP_ID]);
    const { addCredit, recordPayment } = await import("../lib/udhaar");
    await addCredit(SHOP_ID, String(c[0]!.id), 12345, { note: "rice" });
    await recordPayment(SHOP_ID, String(c[0]!.id), 345, "cash");
    const bal = (await buildExport(SHOP_ID, "udhaar")).table;
    expect(bal.rows[0]![2]).toBe(120);
    const ledger = (await buildExport(SHOP_ID, "udhaar-ledger")).table;
    expect(ledger.rows.map((r) => r[4]).sort()).toEqual([-3.45, 123.45]);
    const one = (await buildExport(SHOP_ID, "udhaar-ledger", { customerId: String(c[0]!.id) })).table;
    expect(one.rows).toHaveLength(2);
  });

  async function order(status: string, payMethod: string | null, total: number, customerId: string | null = null) {
    await sql(
      `INSERT INTO orders (shop_id, customer_id, status, pay_method, subtotal_paise, total_paise, input_format, raw_text, paid_at)
       VALUES ($1, $2, $3, $4, $5, $5, 'text', 'x', now())`,
      [SHOP_ID, customerId, status, payMethod, total],
    );
  }

  it("builds well-formed Tally XML whose amounts match the database in paise", async () => {
    const cust = await sql(`INSERT INTO customers (shop_id, name, language) VALUES ($1, 'Ramesh & Sons <Co>', 'en') RETURNING id`, [SHOP_ID]);
    await order("paid", "counter", 10001);
    await order("paid", "counter", 2599);
    await order("paid", "upi", 5005);
    await order("on_credit", null, 7777, String(cust[0]!.id));
    await order("rejected", null, 99999);
    const vendor = await sql(`SELECT id FROM suppliers WHERE shop_id = $1 LIMIT 1`, [SHOP_ID]);
    const { addBill } = await import("../lib/vendor-payables");
    await addBill(SHOP_ID, String(vendor[0]!.id), 88801, { billNo: "INV-<1>" });

    const range = resolvePeriod("7d");
    const vouchers = await buildVouchers(SHOP_ID, { from: range.from, to: range.to });
    const sales = vouchers.filter((v) => v.type === "Sales");
    expect(sales.map((v) => v.amountPaise).sort((a, b) => a - b)).toEqual([5005, 7777, 12600]);
    // Demo vendor bills may exist in the seeded database, so look for ours by reference.
    const mine = vouchers.filter((v) => v.type === "Purchase" && v.number === "INV-<1>");
    expect(mine.map((v) => v.amountPaise)).toEqual([88801]);
    expect(mine[0]!.party).toBeTruthy();

    const tally = await buildTally(SHOP_ID, { period: "7d" });
    const xml = renderTallyXml(tally.vouchers, tally.shop);
    expect(xml).toContain("<TALLYREQUEST>Import Data</TALLYREQUEST>");
    expect(xml).toContain("<ID>Vouchers</ID>");
    expect(xml).toContain("<REPORTNAME>Vouchers</REPORTNAME>");
    expect(xml.match(/<VOUCHER /g)).toHaveLength(tally.vouchers.length);
    expect(xml).toContain("<VOUCHERNUMBER>INV-&lt;1&gt;</VOUCHERNUMBER>");
    expect(xml).toContain("<AMOUNT>-126.00</AMOUNT>");
    expect(xml).toContain("<AMOUNT>126.00</AMOUNT>");
    expect(xml).toContain("<AMOUNT>-888.01</AMOUNT>");
    expect(xml).toContain("Ramesh &amp; Sons &lt;Co&gt;");
    expect(xml).not.toContain("<Co>");
    expect(xml).toContain("<LEDGERNAME>Cash</LEDGERNAME>");
    expect(xml).toContain("<LEDGERNAME>UPI</LEDGERNAME>");
    // Debits and credits balance inside every voucher.
    for (const block of xml.split("<VOUCHER ").slice(1)) {
      const amounts = [...block.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((m) => Math.round(Number(m[1]) * 100));
      expect(amounts.reduce((a, b) => a + b, 0)).toBe(0);
    }
    // Well formed: balanced tags with a simple stack check.
    const stack: string[] = [];
    for (const m of xml.replace(/<\?xml[^>]*\?>/, "").matchAll(/<(\/?)([A-Za-z.]+)[^>]*?(\/?)>/g)) {
      if (m[3]) continue;
      if (m[1]) expect(stack.pop()).toBe(m[2]);
      else stack.push(m[2]!);
    }
    expect(stack).toHaveLength(0);
  });

  it("supports per-order mode, ledger names and the day-book csv", async () => {
    await order("paid", "counter", 100);
    await order("paid", "counter", 250);
    const tally = await buildTally(SHOP_ID, { period: "today", mode: "order", ledgers: { sales: "Kirana Sales", cash: "Cash in Hand" } });
    const sales = tally.vouchers.filter((v) => v.type === "Sales");
    expect(sales).toHaveLength(2);
    expect(sales[0]!.counter).toBe("Kirana Sales");
    expect(sales[0]!.party).toBe("Cash in Hand");
    const csv = await generate({ kind: "tally", shop_id: SHOP_ID, format: "csv", period: "today", mode: "order", cash_ledger: "Cash in Hand" });
    expect(String(csv.body)).toContain("Cash in Hand");
    expect(csv.filename).toMatch(/daybook/);
    await expect(buildTally(SHOP_ID, { period: "today", ledgers: { sales: "x".repeat(101) } })).rejects.toMatchObject({ status: 400 });
  });

  it("emits GST fields only when the shop has a GSTIN", async () => {
    await order("paid", "counter", 100);
    await sql(`UPDATE shops SET gst_number = NULL WHERE id = $1`, [SHOP_ID]);
    let t = await buildTally(SHOP_ID, { period: "today" });
    expect(renderTallyXml(t.vouchers, t.shop)).not.toMatch(/GST/);
    await sql(`UPDATE shops SET gst_number = '29ABCDE1234F1Z5' WHERE id = $1`, [SHOP_ID]);
    t = await buildTally(SHOP_ID, { period: "today" });
    expect(renderTallyXml(t.vouchers, t.shop)).toContain("<CMPGSTIN>29ABCDE1234F1Z5</CMPGSTIN>");
    await sql(`UPDATE shops SET gst_number = NULL WHERE id = $1`, [SHOP_ID]);
  });

  it("escapes xml text and strips illegal characters", () => {
    expect(xmlEscape(`a&b<c>"d"'e'\u0001`)).toBe("a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;");
  });
});

describe("download tokens", () => {
  it("round-trips, expires and rejects tampering", () => {
    process.env.OWNER_PIN = "4321";
    const target = { kind: "export", shop_id: SHOP_ID, export_kind: "stock", format: "csv" } as const;
    const now = Date.now();
    const token = createDownloadToken(target, now)!;
    expect(verifyDownloadToken(token, now)).toEqual(target);
    expect(verifyDownloadToken(token, now + 601_000)).toBeNull();
    expect(verifyDownloadToken(`${token}x`, now)).toBeNull();
    expect(verifyDownloadToken("junk", now)).toBeNull();
    delete process.env.OWNER_PIN;
    expect(createDownloadToken(target, now)).toBeNull();
  });
});

describe("connector status", () => {
  const keys = ["TELEGRAM_BOT_TOKEN", "WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN", "RESEND_API_KEY", "SENDGRID_API_KEY", "MAIL_FROM", "EMAIL_FROM", "GOOGLE_SERVICE_ACCOUNT_JSON", "GOOGLE_SHEETS_SPREADSHEET_ID"];
  const byId = () => Object.fromEntries(connectorStatuses().map((c) => [c.id, c]));
  beforeEach(() => {
    for (const k of keys) delete process.env[k];
  });

  it("reflects real env config", () => {
    let s = byId();
    expect(s.whatsapp).toMatchObject({ state: "needs_setup", label: "Needs keys" });
    expect(s.telegram.state).toBe("needs_setup");
    expect(s.email.state).toBe("needs_setup");
    expect(s.google_sheets.state).toBe("needs_setup");
    process.env.TELEGRAM_BOT_TOKEN = "t";
    process.env.RESEND_API_KEY = "k";
    process.env.MAIL_FROM = "Shop <onboarding@resend.dev>";
    s = byId();
    expect(s.telegram.state).toBe("connected");
    expect(s.email.state).toBe("limited");
    process.env.MAIL_FROM = "Shop <hello@myshop.in>";
    expect(byId().email.state).toBe("ready");
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "a@b.iam", private_key: "k" });
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID = "abc";
    expect(byId().google_sheets.state).toBe("connected");
    expect(JSON.stringify(connectorStatuses())).not.toContain("\"k\"");
  });

  it("lists fixed coming-soon entries with a needs note", () => {
    const soon = connectorStatuses().filter((c) => c.state === "coming_soon");
    expect(soon.map((c) => c.id)).toEqual(["razorpay", "phonepe", "paytm", "gpay", "ondc", "google_business"]);
    for (const c of soon) expect(c.note).toMatch(/Needs/);
  });
});
