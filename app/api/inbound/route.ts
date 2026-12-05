import { NextResponse } from "next/server";
import { getChatThreadForCustomer } from "../../../lib/chats";
import {
  counterOwnerToolRefusalMessage,
  findOwnerScopedCounterFields,
} from "../../../lib/counter-guardrails";
import { MediaReadError, previewMedia, ReadInputError } from "../../../lib/agent/read";
import { openInboundStream } from "../../../lib/inbound-stream";
import { handleInbound, httpFailure, type MediaFile } from "../../../lib/orders";
import { requireCustomerSession } from "../../../lib/customer-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const session = await requireCustomerSession();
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
    return openInboundStream(async (emitStatus) => {
      try {
        return (await handleInbound(input, { onStatus: emitStatus })) as Record<string, unknown>;
      } catch (err) {
        throw new Error(httpFailure(err).body.error);
      }
    });
  } catch (err) {
    if (err instanceof ReadInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    if (err instanceof MediaReadError) {
      return NextResponse.json({ error: "We could not read that. Try again or type the list." }, { status: 502 });
    }
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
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
