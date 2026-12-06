import { generate, verifyDownloadToken } from "../../../../../lib/connectors/generate";
import { fileResponse, ownerRoute } from "../../../../../lib/connectors/route";
import { HttpError } from "../../../../../lib/http-error";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only AND a valid 10 minute signed token (?token=). The token carries the export request. */
export async function GET(request: Request) {
  return ownerRoute(async () => {
    const target = verifyDownloadToken(new URL(request.url).searchParams.get("token"));
    if (!target) throw new HttpError(403, "Download link is invalid or expired");
    return fileResponse(await generate(target));
  });
}
