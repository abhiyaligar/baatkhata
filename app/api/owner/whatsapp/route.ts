import { json, ownerRoute } from "../../../../lib/connectors/route";
import { HttpError } from "../../../../lib/http-error";
import { saveWhatsAppConfig, whatsappStatus } from "../../../../lib/whatsapp-config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. Whether each WhatsApp Cloud API value is set and where it comes from. Never the values. */
export async function GET() {
  return ownerRoute(async () => json(await whatsappStatus()));
}

/**
 * Owner-only. Body: { token?, phone_number_id?, verify_token?, app_secret?, clear?: [...] }.
 * An omitted field keeps its saved value. Returns the status view only.
 */
export async function PUT(request: Request) {
  return ownerRoute(async () => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "JSON body is required");
    await saveWhatsAppConfig(body);
    return json(await whatsappStatus());
  });
}
