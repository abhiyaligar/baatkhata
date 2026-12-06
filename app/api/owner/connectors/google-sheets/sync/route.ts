import { buildExport, isExportKind } from "../../../../../../lib/connectors/exports";
import { pushTable } from "../../../../../../lib/connectors/google-sheets";
import { json, ownerRoute, requireShopId } from "../../../../../../lib/connectors/route";
import { HttpError } from "../../../../../../lib/http-error";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. JSON { shop_id, kind, period?, from?, to? }: replaces that export's tab in the connected Google Sheet. */
export async function POST(request: Request) {
  return ownerRoute(async () => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") throw new HttpError(400, "JSON body required");
    const kind = String(body.kind ?? "");
    if (!isExportKind(kind)) throw new HttpError(400, "Unknown export kind");
    const str = (v: unknown) => (typeof v === "string" ? v : undefined);
    const { table } = await buildExport(requireShopId(str(body.shop_id)), kind, { period: str(body.period), from: str(body.from), to: str(body.to) });
    return json(await pushTable(table));
  });
}
