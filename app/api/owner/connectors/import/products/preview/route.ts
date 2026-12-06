import { planProductImport, previewBody } from "../../../../../../../lib/connectors/product-import";
import { json, ownerRoute, readUpload } from "../../../../../../../lib/connectors/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. multipart: file, shop_id, optional mapping (JSON field -> column header). Writes nothing. */
export async function POST(request: Request) {
  return ownerRoute(async () => {
    const up = await readUpload(request);
    return json({ ...previewBody(await planProductImport(up.shopId, up.sheet, up.mapping)), headers: up.sheet.headers });
  });
}
