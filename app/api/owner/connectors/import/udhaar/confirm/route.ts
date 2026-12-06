import { applyLedgerPlan, planLedgerImport, type Resolutions } from "../../../../../../../lib/connectors/khatabook";
import { isConfirmed, json, ownerRoute, readUpload } from "../../../../../../../lib/connectors/route";
import { HttpError } from "../../../../../../../lib/http-error";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. Preview fields plus confirm=yes and resolutions (JSON party key -> customer id | "new" | "skip"). */
export async function POST(request: Request) {
  return ownerRoute(async () => {
    const up = await readUpload(request);
    if (!isConfirmed(up.form)) throw new HttpError(400, "Send confirm=yes to write the import");
    let resolutions: Resolutions = {};
    const raw = up.form.get("resolutions");
    if (typeof raw === "string" && raw) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
        resolutions = Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Resolutions;
      } catch {
        throw new HttpError(400, "resolutions must be a JSON object");
      }
    }
    const plan = await planLedgerImport(up.shopId, up.sheet, up.bytes, up.mapping);
    return json(await applyLedgerPlan(up.shopId, plan, resolutions));
  });
}
