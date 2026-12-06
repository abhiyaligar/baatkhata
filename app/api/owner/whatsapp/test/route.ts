import { json, ownerRoute } from "../../../../../lib/connectors/route";
import { probeWhatsAppCloud } from "../../../../../lib/owner-ops";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Owner-only. Checks the effective token and phone number id with Meta. Always 200:
 * { ok: true, display_phone_number, verified_name } or { ok: false, message } with a short scrubbed message.
 */
export async function POST() {
  return ownerRoute(async () => json(await probeWhatsAppCloud()));
}
