/** One place that turns an export request into a file. Used by the export routes and the signed download route. */
import { HttpError } from "../http-error";
import { signOwnerPayload, verifyOwnerPayload } from "../owner-auth";
import { buildExport, isExportKind, type ExportKind } from "./exports";
import { renderTable, type SheetFormat } from "./sheet";
import { buildTally, dayBookTable, renderTallyXml } from "./tally";

export type FileResult = { filename: string; contentType: string; body: Buffer | string };

export type DownloadTarget =
  | { kind: "export"; shop_id: string; export_kind: ExportKind; format: SheetFormat; period?: string; from?: string; to?: string; customer_id?: string; vendor_id?: string }
  | { kind: "tally"; shop_id: string; format: "xml" | "csv"; period?: string; from?: string; to?: string; mode?: string; company?: string; sales_ledger?: string; purchase_ledger?: string; cash_ledger?: string; upi_ledger?: string };

/** Date stamp for filenames on India time, so a file made after 18:30 UTC is not named for yesterday. */
export const stamp = (now = Date.now()) => new Date(now + 330 * 60_000).toISOString().slice(0, 10);

export function parseFormat(value: string | null | undefined): SheetFormat {
  if (!value || value === "xlsx") return "xlsx";
  if (value === "csv") return "csv";
  throw new HttpError(400, "format must be xlsx or csv");
}

export async function generate(target: DownloadTarget): Promise<FileResult> {
  if (target.kind === "export") {
    if (!isExportKind(target.export_kind)) throw new HttpError(404, "Unknown export");
    const { table, label } = await buildExport(target.shop_id, target.export_kind, {
      period: target.period,
      from: target.from,
      to: target.to,
      customerId: target.customer_id,
      vendorId: target.vendor_id,
    });
    const out = await renderTable(table, parseFormat(target.format));
    return { filename: `baatkhata-${target.export_kind}${label ? `-${label}` : `-${stamp()}`}.${out.ext}`, contentType: out.contentType, body: out.body };
  }
  const tally = await buildTally(target.shop_id, {
    period: target.period ?? "custom",
    from: target.from,
    to: target.to,
    mode: target.mode,
    company: target.company,
    ledgers: { sales: target.sales_ledger, purchase: target.purchase_ledger, cash: target.cash_ledger, upi: target.upi_ledger },
  });
  if (target.format === "csv") {
    const out = await renderTable(dayBookTable(tally.vouchers), "csv");
    return { filename: `baatkhata-tally-daybook-${tally.label}.csv`, contentType: out.contentType, body: out.body };
  }
  if (target.format !== "xml") throw new HttpError(400, "format must be xml or csv");
  return { filename: `baatkhata-tally-vouchers-${tally.label}.xml`, contentType: "application/xml; charset=utf-8", body: renderTallyXml(tally.vouchers, tally.shop, tally.company) };
}

const TOKEN_TTL_SEC = 600;

/** Signed link token for a download target. 10 minutes. Null when OWNER_PIN is unset. */
export function createDownloadToken(target: DownloadTarget, nowMs = Date.now()): string | null {
  const body = Buffer.from(JSON.stringify({ exp: Math.floor(nowMs / 1000) + TOKEN_TTL_SEC, t: target })).toString("base64url");
  const sig = signOwnerPayload(`dl.${body}`);
  return sig ? `${body}.${sig}` : null;
}

export function verifyDownloadToken(token: string | null | undefined, nowMs = Date.now()): DownloadTarget | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts as [string, string];
  if (!verifyOwnerPayload(`dl.${body}`, sig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { exp?: number; t?: DownloadTarget };
    if (!parsed.t || typeof parsed.exp !== "number" || parsed.exp * 1000 <= nowMs) return null;
    return parsed.t;
  } catch {
    return null;
  }
}
