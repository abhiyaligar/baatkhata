import { ledgerPreviewBody, planLedgerImport } from "../../../../../../../lib/connectors/khatabook";
import { json, ownerRoute, readUpload } from "../../../../../../../lib/connectors/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. multipart: file, shop_id, optional mapping. Writes nothing. */
export async function POST(request: Request) {
  return ownerRoute(async () => {
    const up = await readUpload(request);
    return json({ ...ledgerPreviewBody(await planLedgerImport(up.shopId, up.sheet, up.bytes, up.mapping)), headers: up.sheet.headers });
  });
}
