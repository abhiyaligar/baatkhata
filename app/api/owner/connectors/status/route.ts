import { loadTelegramConfig } from "../../../../../lib/telegram-config";
import { loadWhatsAppConfig } from "../../../../../lib/whatsapp-config";
import { connectorStatuses } from "../../../../../lib/connectors/status";
import { json, ownerRoute } from "../../../../../lib/connectors/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. Connector cards with real status. */
export async function GET() {
  return ownerRoute(async () => {
    await loadTelegramConfig();
    await loadWhatsAppConfig();
    return json({ connectors: connectorStatuses() });
  });
}
