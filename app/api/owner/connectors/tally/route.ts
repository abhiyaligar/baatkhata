import { generate } from "../../../../../lib/connectors/generate";
import { fileResponse, ownerRoute, requireShopId } from "../../../../../lib/connectors/route";
import { HttpError } from "../../../../../lib/http-error";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. ?shop_id&from&to[&period]&mode=daily|order&format=xml|csv&company&sales_ledger&purchase_ledger&cash_ledger&upi_ledger */
export async function GET(request: Request) {
  return ownerRoute(async () => {
    const q = new URL(request.url).searchParams;
    const format = q.get("format") ?? "xml";
    if (format !== "xml" && format !== "csv") throw new HttpError(400, "format must be xml or csv");
    const file = await generate({
      kind: "tally",
      shop_id: requireShopId(q.get("shop_id")),
      format,
      period: q.get("period") ?? undefined,
      from: q.get("from") ?? undefined,
      to: q.get("to") ?? undefined,
      mode: q.get("mode") ?? undefined,
      company: q.get("company") ?? undefined,
      sales_ledger: q.get("sales_ledger") ?? undefined,
      purchase_ledger: q.get("purchase_ledger") ?? undefined,
      cash_ledger: q.get("cash_ledger") ?? undefined,
      upi_ledger: q.get("upi_ledger") ?? undefined,
    });
    return fileResponse(file);
  });
}
