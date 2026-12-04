import { NextResponse } from "next/server";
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
import { httpFailure } from "../../../../lib/orders";
import { SieAuthError, SieConfigError } from "../../../../lib/sie";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") ?? "";
    let shopId = "";
    let text = "";
    let history: OwnerChatTurn[] = [];
    let imageDataUrl: string | null = null;
    let session: OwnerSessionMemory = normalizeSessionMemory(null);
    let confirmAction: PendingOwnerAction | null = null;
    let cancelPending = false;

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
    }

    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    if (!text && !imageDataUrl && !confirmAction && !cancelPending) {
      return NextResponse.json({ error: "Send text, a product image, or a confirm/cancel action." }, { status: 400 });
    }

    const result = await runOwnerAssistant(shopId, history, text, imageDataUrl, {
      session,
      confirm_action: confirmAction,
      cancel_pending: cancelPending,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    if (err && typeof err === "object" && "status" in err && Number((err as { status: number }).status) === 400) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Bad request" },
        { status: 400 },
      );
    }
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
