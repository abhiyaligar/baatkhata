import { parseFormat } from "../../../../../lib/connectors/generate";
import { productTemplateTable } from "../../../../../lib/connectors/product-import";
import { fileResponse, ownerRoute } from "../../../../../lib/connectors/route";
import { renderTable } from "../../../../../lib/connectors/sheet";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. Product import template: ?format=xlsx|csv */
export async function GET(request: Request) {
  return ownerRoute(async () => {
    const format = parseFormat(new URL(request.url).searchParams.get("format"));
    const out = await renderTable(productTemplateTable(), format);
    return fileResponse({ filename: `baatkhata-product-template.${out.ext}`, contentType: out.contentType, body: out.body });
  });
}
