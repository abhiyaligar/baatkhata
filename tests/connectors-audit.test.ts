import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock((await orig()) as Record<string, unknown>));

import { EXPORT_KINDS, buildExport, type ExportKind } from "../lib/connectors/exports";
import { fileResponse } from "../lib/connectors/route";
import { generate, stamp } from "../lib/connectors/generate";
import { planProductImport } from "../lib/connectors/product-import";
import { parseRupeesToPaise, parseUpload, sanitizeCell, toCsv, toXlsx } from "../lib/connectors/sheet";
import { exportDataTool } from "../lib/owner-assistant-exports";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const INDIC = ["गीता किराना", "ಅಕ್ಕಿ", "அரிசி", "చక్కెర", "ਦਾਲ"];

describe("connector audit: csv and xlsx", () => {
  it("round trips Indic text through csv (BOM) and xlsx", async () => {
    const table = { name: "t", headers: ["Name", "Price (Rs)"], rows: INDIC.map((n, i) => [n, i + 0.5]) };
    const csv = toCsv(table);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const fromCsv = await parseUpload(Buffer.from(csv, "utf8"), "a.csv");
    expect(fromCsv.rows.map((r) => r[0])).toEqual(INDIC);
    const fromXlsx = await parseUpload(await toXlsx([table]), "a.xlsx");
    expect(fromXlsx.rows.map((r) => r[0])).toEqual(INDIC);
    expect(fromXlsx.rows.map((r) => r[1])).toEqual(["0.5", "1.5", "2.5", "3.5", "4.5"]);
  });

  it("reads a UTF-16 csv saved by Excel", async () => {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Name,Price\nअक्की,5\n", "utf16le")]);
    const parsed = await parseUpload(bytes, "u.csv");
    expect(parsed.rows[0]).toEqual(["अक्की", "5"]);
  });

  it("keeps negative numbers as numbers and escapes risky text in csv and xlsx", async () => {
    expect(sanitizeCell(-12.5)).toBe(-12.5);
    const table = { name: "t", headers: ["a", "b"], rows: [["=1+1", -50], ["@x", 7]] };
    expect(toCsv(table)).toContain("'=1+1,-50");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await toXlsx([table])) as unknown as ExcelJS.Buffer);
    const row = book.worksheets[0]!.getRow(2);
    expect(row.getCell(1).value).toBe("'=1+1");
    expect(row.getCell(2).value).toBe(-50);
  });

  it("converts rupees to paise without float errors", () => {
    expect(parseRupeesToPaise("19.99")).toBe(1999);
    expect(parseRupeesToPaise("₹1,250.5")).toBe(125050);
    expect(parseRupeesToPaise("Rs. 0.07")).toBe(7);
    expect(parseRupeesToPaise("1.234")).toBeNull();
    expect(parseRupeesToPaise("abc")).toBeNull();
  });

  it("removes float noise from xlsx numbers so prices re-import", async () => {
    const book = new ExcelJS.Workbook();
    const ws = book.addWorksheet("S");
    ws.addRow(["SKU", "Name", "Price"]);
    ws.addRow(["A1", "Dal", 19.990000000000002]);
    const parsed = await parseUpload(Buffer.from(await book.xlsx.writeBuffer()), "n.xlsx");
    expect(parsed.rows[0]![2]).toBe("19.99");
  });

  it("reports spreadsheet row numbers even when blank rows are skipped", async () => {
    const csv = "SKU,Name,Price\nA1,Dal,10\n,,\n\nA1,Dal again,10\nB2,Rice,abc\n";
    const sheet = await parseUpload(Buffer.from(csv), "p.csv");
    expect(sheet.rows).toHaveLength(3);
    expect(sheet.rowNumbers).toEqual([2, 5, 6]);
    const plan = await planProductImport(SHOP_ID, sheet);
    expect(plan.errors.map((e) => [e.row, e.message])).toEqual([
      [5, "Duplicate SKU in this file"],
      [6, expect.stringContaining("not a rupee amount")],
    ]);
    expect(plan.adds.map((a) => a.row)).toEqual([2]);
  });

  it("plans a product import without writing anything", async () => {
    const before = await sql(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1`, [SHOP_ID]);
    const sheet = await parseUpload(Buffer.from("SKU,Name,Price (Rs)\nNEW-1,गीता चावल,45.50\n"), "p.csv");
    const plan = await planProductImport(SHOP_ID, sheet);
    expect(plan.adds[0]!.item.price_paise).toBe(4550);
    const after = await sql(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1`, [SHOP_ID]);
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it("requires the sku, name and price columns", async () => {
    const plan = await planProductImport(SHOP_ID, await parseUpload(Buffer.from("SKU,Name\nA,B\n"), "p.csv"));
    expect(plan.unmapped_required).toEqual(["price"]);
  });
});

describe("connector audit: downloads for every dataset", () => {
  beforeEach(async () => {
    await resetOrders();
  });

  it("names files with an IST date stamp", () => {
    expect(stamp(Date.parse("2026-05-15T20:00:00Z"))).toBe("2026-05-16");
    expect(stamp(Date.parse("2026-05-15T10:00:00Z"))).toBe("2026-05-15");
  });

  for (const kind of EXPORT_KINDS as readonly ExportKind[]) {
    for (const format of ["csv", "xlsx"] as const) {
      it(`${kind} ${format}: content type, safe filename, attachment`, async () => {
        const file = await generate({ kind: "export", shop_id: SHOP_ID, export_kind: kind, format, period: "7d" });
        const res = fileResponse(file);
        expect(res.headers.get("content-type")).toBe(format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        const disposition = res.headers.get("content-disposition")!;
        expect(disposition).toMatch(/^attachment; filename="baatkhata-[a-z-]+(-[a-z0-9_-]+)*\.(csv|xlsx)"$/);
        expect(disposition).toMatch(/[0-9]{4}-[0-9]{2}-[0-9]{2}|last-7-days/);
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
        if (format === "csv") expect(String(file.body).charCodeAt(0)).toBe(0xfeff);
      });
    }
  }

  it("orders export carries the source channel", async () => {
    await sql(
      `INSERT INTO orders (shop_id, status, pay_method, subtotal_paise, total_paise, input_format, raw_text, source, paid_at)
       VALUES ($1, 'paid', 'upi', 5000, 5000, 'text', 'x', 'telegram', now())`,
      [SHOP_ID],
    );
    const { table } = await buildExport(SHOP_ID, "orders", { period: "today" });
    expect(table.headers.at(-1)).toBe("Channel");
    expect(table.rows.map((r) => r.at(-1))).toContain("telegram");
  });

  it("the AI export tool never leaks a raw error", async () => {
    const result = await exportDataTool("not-a-uuid-shop", { kind: "stock" });
    expect(result.ok).toBe(false);
    expect(result.summary).not.toMatch(/invalid input|syntax|relation|stack/i);
  });
});
