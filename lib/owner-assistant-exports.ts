/**
 * Owner AI export tools (read-only): export_data and export_tally. They build the file once to count rows
 * and check the request, then return a signed 10 minute link to the existing owner-only download route.
 * Nothing is written. Owner-only: names are listed in lib/counter-guardrails.ts. Imports stay UI-only.
 */
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import { buildExport, parseIsoDate, resolvePeriod, type ExportKind } from "./connectors/exports";
import { createDownloadToken, generate, type DownloadTarget } from "./connectors/generate";
import { HttpError } from "./http-error";

export const EXPORT_DATA_KINDS = ["stock", "sales", "udhaar", "vendor_dues", "orders"] as const;
export type ExportDataKind = (typeof EXPORT_DATA_KINDS)[number];

const KIND_TO_EXPORT: Record<ExportDataKind, ExportKind> = {
  stock: "stock",
  sales: "sales",
  udhaar: "udhaar",
  vendor_dues: "vendors",
  orders: "orders",
};

const PERIOD_KINDS: readonly ExportDataKind[] = ["sales", "orders"];
const EXPORT_PERIODS = ["today", "7d", "30d", "last_month"] as const;

export const DOWNLOAD_PATH = "/api/owner/connectors/download";

export const OWNER_EXPORT_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "export_data",
      description:
        "Make an Excel (xlsx) or CSV file of stock, sales, udhaar, vendor_dues or orders ('stock ka Excel bhejo', 'sales ki sheet', 'udhaar csv download'). Pass kind and format (xlsx default). period (today, 7d, 30d, last_month; default 30d) only applies to sales and orders. Read-only. Returns download_url, a private link that works for 10 minutes for the signed in owner. Give the owner download_url exactly as returned, on its own line, without changing it.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...EXPORT_DATA_KINDS] },
          format: { type: "string", enum: ["xlsx", "csv"] },
          period: { type: "string", enum: [...EXPORT_PERIODS], description: "Only for sales and orders. Default 30d" },
        },
        required: ["kind"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "export_tally",
      description:
        "Make a Tally import file (XML vouchers) for a date range ('Tally ke liye export', 'tally xml 1 April se 30 April'). Pass from and to as YYYY-MM-DD, at most 366 days apart. Read-only. Returns download_url, a private link that works for 10 minutes for the signed in owner. Give the owner download_url exactly as returned, on its own line, without changing it.",
      parameters: {
        type: "object",
        properties: {
          from: { type: "string", description: "YYYY-MM-DD" },
          to: { type: "string", description: "YYYY-MM-DD" },
        },
        required: ["from", "to"],
        additionalProperties: false,
      },
    },
  },
];

export const OWNER_EXPORT_TOOL_NAMES: readonly string[] = OWNER_EXPORT_TOOLS.map((tool) => tool.function.name);

export const EXPORT_SYSTEM_ADDON = `Exports (excel, sheet, csv, download, export, tally, "report bhejo", "stock ka excel", "sales ki sheet", "udhaar ka csv", "tally ke liye"): export_data (kind stock, sales, udhaar, vendor_dues or orders; format xlsx or csv; period for sales and orders) and export_tally (from, to) build a file and return download_url. Both are read-only. Paste download_url on its own line, exactly as returned, with no markdown, and say it works for 10 minutes. Importing files is done in the Connectors panel, not here.`;

type ReadResult = { ok: boolean; content: string; summary: string };

function fail(error: string): ReadResult {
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

function linkResult(target: DownloadTarget, filename: string, rows: number, what: string): ReadResult {
  const token = createDownloadToken(target);
  if (!token) return fail("Downloads need the owner PIN to be set up first.");
  const downloadUrl = `${DOWNLOAD_PATH}?token=${token}`;
  const sentence = `${what} is ready: ${rows} row${rows === 1 ? "" : "s"} in ${filename}. The link works for 10 minutes.`;
  return {
    ok: true,
    content: JSON.stringify({ download_url: downloadUrl, filename, rows, expires_in_minutes: 10, summary_sentence: sentence }),
    summary: sentence,
  };
}

export async function exportDataTool(shopId: string, args: Record<string, unknown>): Promise<ReadResult> {
  const kind = typeof args.kind === "string" ? args.kind.trim().toLowerCase() : "";
  if (!(EXPORT_DATA_KINDS as readonly string[]).includes(kind)) return fail(`kind must be one of ${EXPORT_DATA_KINDS.join(", ")}.`);
  const dataKind = kind as ExportDataKind;
  const format = typeof args.format === "string" && args.format.trim() ? args.format.trim().toLowerCase() : "xlsx";
  if (format !== "xlsx" && format !== "csv") return fail("format must be xlsx or csv.");
  let period: string | undefined;
  if (PERIOD_KINDS.includes(dataKind)) {
    period = typeof args.period === "string" && args.period.trim() ? args.period.trim().toLowerCase() : "30d";
    if (!(EXPORT_PERIODS as readonly string[]).includes(period)) return fail(`period must be one of ${EXPORT_PERIODS.join(", ")}.`);
  }
  try {
    const exportKind = KIND_TO_EXPORT[dataKind];
    const { table } = await buildExport(shopId, exportKind, { period });
    const target: DownloadTarget = { kind: "export", shop_id: shopId, export_kind: exportKind, format, ...(period ? { period } : {}) };
    const file = await generate(target);
    return linkResult(target, file.filename, table.rows.length, `The ${dataKind.replace("_", " ")} ${format === "csv" ? "CSV" : "Excel"} file`);
  } catch (err) {
    if (err instanceof HttpError) return fail(err.message);
    return fail("Could not make that file right now. Please try again.");
  }
}

export async function exportTallyTool(shopId: string, args: Record<string, unknown>): Promise<ReadResult> {
  const from = parseIsoDate(args.from);
  const to = parseIsoDate(args.to);
  if (!from || !to) return fail("Give from and to as dates like 2026-04-01.");
  try {
    resolvePeriod("custom", from, to);
    const target: DownloadTarget = { kind: "tally", shop_id: shopId, format: "xml", period: "custom", from, to };
    const file = await generate(target);
    const vouchers = (file.body.toString().match(/<VOUCHER[ >]/g) ?? []).length;
    return linkResult(target, file.filename, vouchers, `The Tally import file for ${from} to ${to}`);
  } catch (err) {
    if (err instanceof HttpError) return fail(err.message);
    return fail("Could not make that file right now. Please try again.");
  }
}

/** Run an export tool; null when the name is not one of them. */
export async function tryRunExportTool(shopId: string, call: ChatToolCall): Promise<ReadResult | null> {
  const name = call.function.name;
  if (!OWNER_EXPORT_TOOL_NAMES.includes(name)) return null;
  const args = parseArgs(call.function.arguments);
  return name === "export_data" ? exportDataTool(shopId, args) : exportTallyTool(shopId, args);
}
