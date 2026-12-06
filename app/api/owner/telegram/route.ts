import { json, ownerRoute } from "../../../../lib/connectors/route";
import { HttpError } from "../../../../lib/http-error";
import { saveTelegramConfig, telegramStatus } from "../../../../lib/telegram-config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. Per-bot status: whether a token and secret are set and where they come from. Never the values. */
export async function GET() {
  return ownerRoute(async () => json(await telegramStatus()));
}

/**
 * Owner-only. Body: { bot: "user"|"owner", token?, webhook_secret?, owner_chat_ids?, clear?: [...] }.
 * An omitted field keeps its saved value. Returns the status view only.
 */
export async function PUT(request: Request) {
  return ownerRoute(async () => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "JSON body is required");
    await saveTelegramConfig({ ...body, bot: body.bot });
    return json(await telegramStatus());
  });
}
