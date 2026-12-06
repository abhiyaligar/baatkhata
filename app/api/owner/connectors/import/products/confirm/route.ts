import { applyProductPlan, planProductImport } from "../../../../../../../lib/connectors/product-import";
import { isConfirmed, json, ownerRoute, readUpload } from "../../../../../../../lib/connectors/route";
import { HttpError } from "../../../../../../../lib/http-error";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. Same multipart as preview plus confirm=yes. The file is re-parsed and re-validated here. */
export async function POST(request: Request) {
  return ownerRoute(async () => {
    const up = await readUpload(request);
    if (!isConfirmed(up.form)) throw new HttpError(400, "Send confirm=yes to write the import");
    const plan = await planProductImport(up.shopId, up.sheet, up.mapping);
    return json(await applyProductPlan(up.shopId, plan));
  });
}
