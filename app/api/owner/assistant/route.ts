import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ReadInputError, MediaReadError, type MediaFile } from "../../../../lib/agent/read";
import {
  runOwnerAssistant,
  type OwnerChatTurn,
  type OwnerSessionMemory,
  type PendingOwnerAction,
} from "../../../../lib/owner-assistant";
import {
  normalizeSessionMemory,
  parsePendingAction,
} from "../../../../lib/owner-assistant-ops";
import { stripDraftMarker } from "../../../../lib/owner-assistant-language";
import { transcribeOwnerVoiceNote } from "../../../../lib/owner-assistant-voice";
import { httpFailure } from "../../../../lib/orders";
import { openStatusStream } from "../../../../lib/inbound-stream";
import type { OwnerStatusEvent } from "../../../../lib/owner-progress";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { SieAuthError, SieConfigError } from "../../../../lib/sie";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** In-route Owner gate — do not rely on proxy alone. */
async function requireOwnerAssistantSession() {
  const jar = await cookies();
  if (!hasValidOwnerSession(jar)) {
    return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
  }
  return null;
}

/**
 * The owner sees the reply without the internal "[draft ...]" marker. `history_message` carries the full text so
 * the panel can send it back as history and recoverDraftFromHistory still finds the draft.
 */
function forOwner<T extends { message: string }>(result: T, transcript: string | null): Record<string, unknown> {
  const shown = stripDraftMarker(result.message);
  return {
    ...result,
    message: shown,
    ...(shown !== result.message ? { history_message: result.message } : {}),
    ...(transcript ? { transcript } : {}),
  };
}

function asHistory(value: unknown): OwnerChatTurn[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const role = row.role === "assistant" || row.role === "user" ? row.role : null;
    const content = typeof row.content === "string" ? row.content : "";
    if (!role || !content.trim()) return [];
    return [{ role, content }];
  });
}

function asSession(value: unknown): OwnerSessionMemory {
  return normalizeSessionMemory(value);
}

function asConfirmAction(value: unknown): PendingOwnerAction | null {
  return parsePendingAction(value);
}

async function imageDataUrlFrom(form: FormData): Promise<string | null> {
  const file = form.get("image");
  if (!(file instanceof File) || file.size <= 0) return null;
  if (file.size > 8 * 1024 * 1024) {
    throw Object.assign(new Error("Image must be under 8 MB"), { status: 400 });
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const mime = file.type && file.type.startsWith("image/") ? file.type : "image/jpeg";
  return `data:${mime};base64,${buffer.toString("base64")}`;
}

async function audioField(value: FormDataEntryValue | null): Promise<MediaFile | null> {
  if (!value || typeof value === "string") return null;
  if (typeof value.arrayBuffer !== "function" || value.size <= 0) return null;
  return {
    bytes: Buffer.from(await value.arrayBuffer()),
    filename: value.name || "voice.webm",
    mime: value.type || "audio/webm",
  };
}

export async function POST(request: Request) {
  try {
    const denied = await requireOwnerAssistantSession();
    if (denied) return denied;

    const contentType = request.headers.get("content-type") ?? "";
    let shopId = "";
    let text = "";
    let history: OwnerChatTurn[] = [];
    let imageDataUrl: string | null = null;
    let session: OwnerSessionMemory = normalizeSessionMemory(null);
    let confirmAction: PendingOwnerAction | null = null;
    let cancelPending = false;
    let audio: MediaFile | null = null;
    let transcript: string | null = null;
    let streamFlag = false;

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      shopId = String(form.get("shop_id") ?? "").trim();
      text = String(form.get("text") ?? "").trim();
      const historyRaw = String(form.get("history") ?? "");
      if (historyRaw) {
        try {
          history = asHistory(JSON.parse(historyRaw));
        } catch {
          return NextResponse.json({ error: "history must be JSON" }, { status: 400 });
        }
      }
      const sessionRaw = String(form.get("session") ?? "");
      if (sessionRaw) {
        try {
          session = asSession(JSON.parse(sessionRaw));
        } catch {
          return NextResponse.json({ error: "session must be JSON" }, { status: 400 });
        }
      }
      const confirmRaw = String(form.get("confirm_action") ?? "");
      if (confirmRaw) {
        try {
          confirmAction = asConfirmAction(JSON.parse(confirmRaw));
        } catch {
          return NextResponse.json({ error: "confirm_action must be JSON" }, { status: 400 });
        }
      }
      cancelPending = String(form.get("cancel_pending") ?? "") === "true";
      imageDataUrl = await imageDataUrlFrom(form);
      audio = await audioField(form.get("audio"));
      streamFlag = String(form.get("stream") ?? "") === "1";
    } else {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return NextResponse.json({ error: "JSON or multipart body is required" }, { status: 400 });
      }
      const record = body as Record<string, unknown>;
      shopId = typeof record.shop_id === "string" ? record.shop_id.trim() : "";
      text = typeof record.text === "string" ? record.text.trim() : "";
      history = asHistory(record.history);
      session = asSession(record.session);
      confirmAction = asConfirmAction(record.confirm_action);
      cancelPending = record.cancel_pending === true;
      imageDataUrl = typeof record.image_data_url === "string" ? record.image_data_url : null;
      streamFlag = record.stream === 1 || record.stream === "1" || record.stream === true;
    }

    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });

    // Voice notes reuse Counter talk/whisper. Keep audio exclusive of image (text caption ok only for photos).
    if (audio && imageDataUrl) {
      return NextResponse.json({ error: "Send a voice note or a photo, not both." }, { status: 400 });
    }
    if (audio && text) {
      return NextResponse.json(
        { error: "Send a voice note alone (like Counter talk), or type text without audio." },
        { status: 400 },
      );
    }

    if (audio) {
      const voiced = await transcribeOwnerVoiceNote(audio);
      transcript = voiced.transcript;
      text = voiced.transcript;
    }

    if (!text && !imageDataUrl && !confirmAction && !cancelPending) {
      return NextResponse.json(
        { error: "Send text, a voice note, a product image, or a confirm/cancel action." },
        { status: 400 },
      );
    }

    const accept = request.headers.get("accept") ?? "";
    const wantsStream = streamFlag || new URL(request.url).searchParams.get("stream") === "1" || accept.includes("text/event-stream");
    const run = (onStatus?: (event: OwnerStatusEvent) => void) =>
      runOwnerAssistant(shopId, history, text, imageDataUrl, {
        session,
        confirm_action: confirmAction,
        cancel_pending: cancelPending,
        ...(onStatus ? { onStatus } : {}),
      });
    if (wantsStream) {
      // Same owner session gate as above. Status events carry only the model and a plain phrase.
      return openStatusStream(async (emitStatus) => {
        try {
          const result = await run((event) => emitStatus(event.text, { model: event.model, stage: event.stage }));
          return forOwner(result, transcript) as unknown as Record<string, unknown>;
        } catch (err) {
          throw new Error(failureFor(err).body.error);
        }
      });
    }
    const result = await run();
    return NextResponse.json(forOwner(result, transcript));
  } catch (err) {
    return failureResponse(err);
  }
}

/** Maps a failure to the JSON error response. The stream path uses the same mapping for its `error` event. */
function failureFor(err: unknown): { status: number; body: { error: string } } {
  if (err instanceof ReadInputError) return { status: 400, body: { error: err.message } };
  if (err instanceof MediaReadError) return { status: 502, body: { error: err.message } };
  if (err instanceof SieConfigError || err instanceof SieAuthError) return { status: 503, body: { error: err.message } };
  if (err && typeof err === "object" && "status" in err && Number((err as { status: number }).status) === 400) {
    return { status: 400, body: { error: err instanceof Error ? err.message : "Bad request" } };
  }
  return httpFailure(err);
}

function failureResponse(err: unknown) {
  const failure = failureFor(err);
  return NextResponse.json(failure.body, { status: failure.status });
}
