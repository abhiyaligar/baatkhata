import { json, ownerRoute } from "../../../../../lib/connectors/route";
import { HttpError } from "../../../../../lib/http-error";
import { connectTelegramBot } from "../../../../../lib/telegram-connect";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only. Body: { bot: "user"|"owner" }. Registers the webhook with Telegram using the effective token and secret. */
export async function POST(request: Request) {
  return ownerRoute(async () => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "JSON body is required");
    return json(await connectTelegramBot(body.bot));
  });
}
