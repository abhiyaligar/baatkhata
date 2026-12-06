import { generate, parseFormat } from "../../../../../../lib/connectors/generate";
import { isExportKind } from "../../../../../../lib/connectors/exports";
import { HttpError } from "../../../../../../lib/http-error";
import { fileResponse, ownerRoute, requireShopId } from "../../../../../../lib/connectors/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. ?shop_id&format=xlsx|csv&period=today|7d|30d|last_month|custom&from&to&customer_id&vendor_id */
export async function GET(request: Request, ctx: { params: Promise<{ kind: string }> }) {
  return ownerRoute(async () => {
    const { kind } = await ctx.params;
    if (!isExportKind(kind)) throw new HttpError(404, "Unknown export");
    const q = new URL(request.url).searchParams;
    const file = await generate({
      kind: "export",
      shop_id: requireShopId(q.get("shop_id")),
      export_kind: kind,
      format: parseFormat(q.get("format")),
      period: q.get("period") ?? undefined,
      from: q.get("from") ?? undefined,
      to: q.get("to") ?? undefined,
      customer_id: q.get("customer_id") ?? undefined,
      vendor_id: q.get("vendor_id") ?? undefined,
    });
    return fileResponse(file);
  });
}
