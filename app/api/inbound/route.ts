import { NextResponse } from "next/server";
import { getChatThreadForCustomer } from "../../../lib/chats";
import {
  counterOwnerToolRefusalMessage,
  findOwnerScopedCounterFields,
} from "../../../lib/counter-guardrails";
import { MediaReadError, previewMedia, ReadInputError } from "../../../lib/agent/read";
import { openInboundStream } from "../../../lib/inbound-stream";
import { handleInbound, httpFailure, type MediaFile } from "../../../lib/orders";
import { loadSessionCustomer, requireCustomerSession } from "../../../lib/customer-session";
import { DEFAULT_CHAT_LANGUAGE } from "../../../lib/chat-language-preference";
import { loadCustomerLanguageState } from "../../../lib/chat-language-store";
import { resolveReplyLanguage } from "../../../lib/reply-language";
import { templatesFor } from "../../../lib/reply-templates";
import { isSieOutage, SieAuthError, SieConfigError, SieRequestError } from "../../../lib/sie";

type CustomerSession = Awaited<ReturnType<typeof requireCustomerSession>>;

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  let session: CustomerSession | null = null;
  let media = false;
  try {
    session = await requireCustomerSession();
    const form = await request.formData();
    const smuggled = findOwnerScopedCounterFields(form);
    if (smuggled.length > 0) {
      return NextResponse.json(
        { error: counterOwnerToolRefusalMessage(smuggled) },
        { status: 403 },
      );
    }
    const shopId = stringField(form.get("shop_id"));
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    if (shopId !== session.shopId) {
      return NextResponse.json({ error: "shop_id does not match your session" }, { status: 403 });
    }

    const chatId = stringField(form.get("chat_id"));
    if (!chatId) return NextResponse.json({ error: "chat_id is required" }, { status: 400 });
    const thread = await getChatThreadForCustomer(chatId, session.customerId, session.shopId);
    if (!thread) return NextResponse.json({ error: "Chat not found" }, { status: 404 });

    const text = stringField(form.get("text"));
    const audio = await fileField(form.get("audio"));
    const image = await fileField(form.get("image"));
    const orderId = stringField(form.get("order_id"));
    media = Boolean(audio || image);
    // Preview: read voice/photo to text only, so the shopper can correct it before a bill is built.
    if (form.get("preview") === "1") {
      if (text || (!audio && !image)) {
        return NextResponse.json({ error: "Preview needs one voice note or one photo." }, { status: 400 });
      }
      return NextResponse.json(await previewMedia({ audio, image }));
    }
    const present = [text, audio, image].filter(Boolean).length;
    if (present !== 1) {
      return NextResponse.json({ error: "Send exactly one of text, audio, or image." }, { status: 400 });
    }
    const input = {
      shopId,
      text,
      audio,
      image,
      orderId,
      customerId: session.customerId,
      chatThreadId: chatId,
    };
    const accept = request.headers.get("accept") ?? "";
    const stream = form.get("stream") === "1" || accept.includes("text/event-stream");
    if (!stream) {
      const result = await handleInbound(input);
      return NextResponse.json(result);
    }
    // Progress labels follow the reply language: this message if clear, else the customer's saved default.
    let saved: string | null = null;
    let locked: string | null = null;
    try {
      saved = (await loadSessionCustomer(session))?.language ?? null;
      const state = await loadCustomerLanguageState(session.customerId, session.shopId);
      locked = state?.locked ? state.language : null;
    } catch (err) {
      // Best effort. The default language still reads fine.
      console.warn(`[chat-language] could not load language lock for progress labels: ${err instanceof Error ? err.message : "unknown"}`);
    }
    const statusLanguage = resolveReplyLanguage({ latest: text ?? "", saved, locked });
    return openInboundStream(async (emitStatus) => {
      try {
        return (await handleInbound(input, { onStatus: emitStatus })) as Record<string, unknown>;
      } catch (err) {
        throw new Error((await customerFailure(err, session, media)).body.error);
      }
    }, statusLanguage);
  } catch (err) {
    if (err instanceof ReadInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    const failure = await customerFailure(err, session, media);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

/**
 * Map a failure to what the customer may see. Media read failures and any SIE error become the
 * friendly "send it again" line in the customer's language, and the real cause goes to the log.
 */
async function customerFailure(
  err: unknown,
  session: CustomerSession | null,
  media: boolean,
): Promise<{ status: number; body: { error: string } }> {
  const sieFailure =
    err instanceof MediaReadError ||
    err instanceof SieRequestError ||
    err instanceof SieAuthError ||
    err instanceof SieConfigError ||
    isSieOutage(err);
  if (!sieFailure) return httpFailure(err);
  const cause = err instanceof Error ? `${err.name}: ${err.message}` : "unknown";
  console.warn(`[inbound] ${media ? "media" : "text"} read failed: ${cause.replace(/\s+/g, " ").slice(0, 300)}`);
  let language = DEFAULT_CHAT_LANGUAGE;
  if (session) {
    try {
      language = (await loadSessionCustomer(session))?.language ?? language;
    } catch {
      // Language is best effort. The default copy still reads fine.
    }
  }
  return { status: 502, body: { error: templatesFor(language).unreadable } };
}

function stringField(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

async function fileField(value: FormDataEntryValue | null): Promise<MediaFile | null> {
  if (!value || typeof value === "string") return null;
  if (typeof value.arrayBuffer !== "function" || value.size <= 0) return null;
  return {
    bytes: Buffer.from(await value.arrayBuffer()),
    filename: value.name || "upload",
    mime: value.type || "",
  };
}
