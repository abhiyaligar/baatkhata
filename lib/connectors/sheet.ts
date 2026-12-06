/**
 * Spreadsheet helpers shared by every connector: cell sanitiser, CSV writer/reader, xlsx writer/reader, limits.
 * Server side only (exceljs). Money is passed in as paise and written in rupees with exact integer maths.
 */
import ExcelJS from "exceljs";
import { HttpError } from "../http-error";

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_DATA_ROWS = 5000;
/** Safety cap for exports so one request cannot build an unbounded file. */
export const MAX_EXPORT_ROWS = 50_000;

export type Cell = string | number | boolean | null | undefined;
export type Table = { name: string; headers: string[]; rows: Cell[][] };
export type SheetFormat = "xlsx" | "csv";

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const CSV_TYPE = "text/csv; charset=utf-8";

/** Cells that a spreadsheet would run as a formula: = + - @ and tab / carriage return. */
const FORMULA_LEAD = /^[=+\-@\t\r]/;

/** Prefix risky text with ' so Excel / Sheets show it as text instead of running it. Numbers are untouched. */
export function sanitizeCell(value: Cell): string | number | boolean {
  if (value == null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? value : "";
  if (typeof value === "boolean") return value;
  return FORMULA_LEAD.test(value) ? `'${value}` : value;
}

/** Undo sanitizeCell on the way in, so an exported file re-imports cleanly. */
export function unsanitizeCell(text: string): string {
  return /^'[=+\-@\t\r]/.test(text) ? text.slice(1) : text;
}

/** Paise to a rupee string with two decimals, exact for any safe integer. */
export function paiseToRupees(paise: number): string {
  const whole = Math.round(paise);
  const sign = whole < 0 ? "-" : "";
  const abs = Math.abs(whole);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Money cell: a number in rupees (exact to 2 decimals) so spreadsheets can total it. */
export function moneyCell(paise: number | null | undefined): number | null {
  return paise == null ? null : Number(paiseToRupees(paise));
}

function csvField(value: string | number | boolean): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(table: Table): string {
  const lines = [table.headers, ...table.rows].map((row) => row.map((cell) => csvField(sanitizeCell(cell))).join(","));
  // BOM so Excel opens UTF-8 (Hindi / Kannada names) correctly.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export async function toXlsx(tables: Table[]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = "Baatkhata";
  for (const table of tables) {
    const sheet = book.addWorksheet(table.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet1");
    sheet.addRow(table.headers.map((h) => sanitizeCell(h)));
    sheet.getRow(1).font = { bold: true };
    for (const row of table.rows) sheet.addRow(row.map((cell) => sanitizeCell(cell)));
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** Render one table as csv, or as a one-sheet xlsx. */
export async function renderTable(table: Table, format: SheetFormat): Promise<{ body: Buffer | string; contentType: string; ext: string }> {
  if (format === "csv") return { body: toCsv(table), contentType: CSV_TYPE, ext: "csv" };
  return { body: await toXlsx([table]), contentType: XLSX_TYPE, ext: "xlsx" };
}

/** RFC 4180 reader: quoted fields, doubled quotes, CRLF or LF, embedded newlines. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? String(Number(value.toPrecision(12))) : ""; // 19.990000000000002 -> 19.99
  if (typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const v = value as unknown as Record<string, unknown>;
    if (Array.isArray(v.richText)) return v.richText.map((part) => String((part as { text?: unknown }).text ?? "")).join("");
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue); // formula: use the stored value, never evaluate
    if (typeof v.text === "string") return v.text;
  }
  return "";
}

/** `rowNumbers[i]` is the spreadsheet row of rows[i] (blank rows are skipped, so it is not always i + 2). */
export type ParsedSheet = { headers: string[]; rows: string[][]; rowNumbers?: number[] };

/**
 * Read a csv or xlsx upload (first sheet). Enforces the 5 MB and 5000 data row limits.
 * Blank rows are skipped. Cells are text; leading ' from our own export guard is removed.
 */
export async function parseUpload(bytes: Buffer, filename: string): Promise<ParsedSheet> {
  if (bytes.length === 0) throw new HttpError(400, "The file is empty");
  if (bytes.length > MAX_FILE_BYTES) throw new HttpError(413, "File is larger than 5 MB");
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const name = filename.toLowerCase();
  let grid: string[][];
  const gridRows: number[] = [];
  if (isZip || name.endsWith(".xlsx")) {
    if (!isZip) throw new HttpError(400, "That file is not a valid .xlsx workbook");
    const book = new ExcelJS.Workbook();
    try {
      await book.xlsx.load(bytes as unknown as ExcelJS.Buffer);
    } catch {
      throw new HttpError(400, "Could not read that .xlsx file");
    }
    const sheet = book.worksheets[0];
    if (!sheet) throw new HttpError(400, "The workbook has no sheets");
    if (sheet.rowCount > MAX_DATA_ROWS + 1000) throw new HttpError(413, `More than ${MAX_DATA_ROWS} rows`);
    grid = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const width = row.cellCount;
      const out: string[] = [];
      for (let c = 1; c <= width; c += 1) out.push(cellText(row.getCell(c).value));
      grid.push(out);
      gridRows.push(row.number);
    });
  } else if (name.endsWith(".csv") || name.endsWith(".txt") || name === "") {
    // Excel's "Unicode Text" / UTF-16 saves start with a BOM; read them instead of showing garbage.
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
    grid = parseCsv(utf16 ? bytes.toString("utf16le") : bytes.toString("utf8"));
    for (let i = 0; i < grid.length; i += 1) gridRows.push(i + 1);
  } else {
    throw new HttpError(400, "Upload a .csv or .xlsx file");
  }
  const cleaned: string[][] = [];
  const cleanedRows: number[] = [];
  grid.forEach((raw, i) => {
    const row = raw.map((cell) => unsanitizeCell(String(cell ?? "").trim()));
    if (!row.some((cell) => cell !== "")) return;
    cleaned.push(row);
    cleanedRows.push(gridRows[i] ?? i + 1);
  });
  if (cleaned.length === 0) throw new HttpError(400, "The file has no rows");
  const [headers, ...rows] = cleaned;
  if (rows.length > MAX_DATA_ROWS) throw new HttpError(413, `More than ${MAX_DATA_ROWS} rows. Split the file and import in parts`);
  if (rows.length === 0) throw new HttpError(400, "The file has a header row but no data rows");
  return { headers: headers!.map((h) => h.trim()), rows, rowNumbers: cleanedRows.slice(1) };
}

/** Header normaliser for column guessing: lowercase letters and digits only. */
export function normHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export type ColumnMapping = Record<string, string>;

/**
 * Resolve field -> column index. `manual` (field -> header text) always wins over the guess.
 * Unknown manual headers are an error so a typo cannot silently drop a column.
 */
export function resolveColumns(
  headers: string[],
  synonyms: Record<string, string[]>,
  manual: ColumnMapping = {},
): Record<string, number> {
  const out: Record<string, number> = {};
  const normed = headers.map(normHeader);
  for (const [field, wanted] of Object.entries(manual)) {
    if (!(field in synonyms)) throw new HttpError(400, `Unknown field in mapping: ${field}`);
    if (wanted === "" || wanted == null) continue;
    const idx = headers.findIndex((h) => h === wanted);
    if (idx < 0) throw new HttpError(400, `Column "${String(wanted).slice(0, 60)}" is not in the file`);
    out[field] = idx;
  }
  const used = new Set(Object.values(out));
  for (const [field, names] of Object.entries(synonyms)) {
    if (field in out || field in manual) continue;
    const idx = normed.findIndex((h, i) => !used.has(i) && names.includes(h));
    if (idx >= 0) {
      out[field] = idx;
      used.add(idx);
    }
  }
  return out;
}

/** Parse a mapping JSON string from a form field. */
export function parseMapping(raw: unknown): ColumnMapping {
  if (raw == null || raw === "") return {};
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "mapping must be valid JSON");
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "mapping must be an object");
  const out: ColumnMapping = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (typeof val !== "string") throw new HttpError(400, "mapping values must be column names");
    out[key] = val;
  }
  return out;
}

/** Rupee text such as "1,250.50", "Rs 40", "₹40" to whole paise. Null when it is not a clean amount. */
export function parseRupeesToPaise(raw: string): number | null {
  const text = raw.replace(/[₹,\s]/g, "").replace(/^(rs\.?|inr)/i, "");
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || 0);
}
