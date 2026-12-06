import { createHmac, timingSafeEqual } from "node:crypto";
import type { MediaFile } from "../agent/read";
import { missingBotEnv, providerFailureMessage, WA_VERIFY_GAP } from "../channels";
import {
  loadWhatsAppConfig,
  whatsappAppSecret,
  whatsappConfigUnknown,
  whatsappFields,
  whatsappPhoneNumberId,
  whatsappSecretMustBlock,
  whatsappToken,
  whatsappVerifyToken,
} from "../whatsapp-config";

export type WhatsAppInbound = {
  remoteId: string;
  text: string | null;
  audio: MediaFile | null;
  image: MediaFile | null;
};

type WaMedia = { id?: string; mime_type?: string; caption?: string };
type WaMessage = {
  from?: string;
  type?: string;
  text?: { body?: string };
  audio?: WaMedia;
  voice?: WaMedia;
  image?: WaMedia;
};

type WaChangeValue = {
  messages?: WaMessage[];
  metadata?: { phone_number_id?: string };
};

type WaPayload = {
  object?: string;
  entry?: Array<{ changes?: Array<{ field?: string; value?: WaChangeValue }> }>;
};

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Meta GET handshake. Call loadWhatsAppConfig() first so a dashboard-saved verify token is used. */
export function verifyWhatsAppChallenge(params: URLSearchParams): { ok: true; challenge: string } | { ok: false; error: string; status: number } {
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");
  // Saved settings unknown or the saved verify token unreadable: refuse rather than fall back.
  if (whatsappConfigUnknown() || whatsappFields().verifyToken.source === "unreadable") {
    return { ok: false, error: "WhatsApp settings could not be read. Try again shortly.", status: 503 };
  }
  const expected = whatsappVerifyToken();
  if (!expected) return { ok: false, error: WA_VERIFY_GAP, status: 503 };
  if (mode !== "subscribe" || !challenge) {
    return { ok: false, error: "WhatsApp verification requires hub.mode=subscribe and hub.challenge.", status: 400 };
  }
  if (!token || !sameSecret(token, expected)) {
    return { ok: false, error: "WhatsApp verify token did not match.", status: 403 };
  }
  return { ok: true, challenge };
}

export type SignatureCheck = { ok: true; checked: boolean } | { ok: false; status: number; error: string };

/**
 * X-Hub-Signature-256 check on the raw request body. With an app secret configured a missing or wrong
 * signature is refused. Without one the call is accepted (the dashboard warns). Fails closed when saved
 * settings are unknown or the saved secret cannot be decrypted. Call loadWhatsAppConfig() first.
 */
export function verifyWhatsAppSignature(rawBody: string, header: string | null): SignatureCheck {
  if (whatsappSecretMustBlock()) {
    return { ok: false, status: 503, error: "WhatsApp settings could not be read. Try again shortly." };
  }
  const secret = whatsappAppSecret();
  if (!secret) return { ok: true, checked: false };
  const given = header?.trim() ?? "";
  if (!given.startsWith("sha256=")) return { ok: false, status: 403, error: "WhatsApp signature missing or did not match." };
  const expected = "sha256=" + createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  if (!sameSecret(given.toLowerCase(), expected)) {
    return { ok: false, status: 403, error: "WhatsApp signature missing or did not match." };
  }
  return { ok: true, checked: true };
}

export function describeWhatsAppPayload(body: unknown): {
  remoteId: string;
  text: string | null;
  mediaId: string | null;
  mediaKind: "audio" | "image" | null;
  mime: string | null;
} | null {
  if (!body || typeof body !== "object") return null;
  const payload = body as WaPayload;
  if (payload.object && payload.object !== "whatsapp_business_account") return null;
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field && change.field !== "messages") continue;
      const message = change.value?.messages?.[0];
      if (!message?.from) continue;
      const remoteId = String(message.from).replace(/\D/g, "") || String(message.from);
      const type = (message.type || "").toLowerCase();
      if (type === "text") {
        const text = message.text?.body?.trim() ?? "";
        if (!text) return null;
        return { remoteId, text, mediaId: null, mediaKind: null, mime: null };
      }
      if (type === "audio" || type === "voice") {
        const media = message.audio ?? message.voice;
        if (!media?.id) return null;
        return {
          remoteId,
          text: null,
          mediaId: media.id,
          mediaKind: "audio",
          mime: media.mime_type || "audio/ogg",
        };
      }
      if (type === "image") {
        const media = message.image;
        if (!media?.id) return null;
        const caption = media.caption?.trim() || null;
        return {
          remoteId,
          text: caption,
          mediaId: media.id,
          mediaKind: "image",
          mime: media.mime_type || "image/jpeg",
        };
      }
    }
  }
  return null;
}

export async function loadWhatsAppInbound(body: unknown): Promise<WhatsAppInbound | null> {
  const described = describeWhatsAppPayload(body);
  if (!described) return null;
  if (described.mediaId && described.mediaKind === "audio") {
    const audio = await downloadWhatsAppMedia(described.mediaId, described.mime || "audio/ogg", "voice.ogg");
    return { remoteId: described.remoteId, text: null, audio, image: null };
  }
  if (described.mediaId && described.mediaKind === "image") {
    const image = await downloadWhatsAppMedia(described.mediaId, described.mime || "image/jpeg", "photo.jpg");
    return { remoteId: described.remoteId, text: described.text, audio: null, image };
  }
  if (described.text) {
    return { remoteId: described.remoteId, text: described.text, audio: null, image: null };
  }
  return null;
}

export async function downloadWhatsAppMedia(mediaId: string, mime: string, filename: string): Promise<MediaFile> {
  await loadWhatsAppConfig();
  const gap = missingBotEnv("whatsapp");
  if (gap) throw new Error(gap);
  const token = whatsappToken();
  const metaRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const meta = (await metaRes.json().catch(() => null)) as { url?: string; mime_type?: string; error?: unknown } | null;
  if (!metaRes.ok) {
    throw new Error(providerFailureMessage("WhatsApp", meta, "WhatsApp did not return media metadata."));
  }
  if (!meta?.url) throw new Error("WhatsApp media URL was missing.");
  const fileRes = await fetch(meta.url, { headers: { Authorization: `Bearer ${token}` } });
  if (!fileRes.ok) throw new Error("WhatsApp media download failed.");
  const bytes = Buffer.from(await fileRes.arrayBuffer());
  return { bytes, filename, mime: meta.mime_type || mime };
}

export async function sendWhatsAppText(to: string, text: string): Promise<void> {
  await loadWhatsAppConfig();
  const gap = missingBotEnv("whatsapp");
  if (gap) throw new Error(gap);
  const token = whatsappToken();
  const phoneId = whatsappPhoneNumberId();
  const digits = to.replace(/\D/g, "");
  if (!digits) throw new Error("WhatsApp needs a phone number with digits.");
  const response = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: digits,
      type: "text",
      text: { body: text.slice(0, 4000) },
    }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(providerFailureMessage("WhatsApp", body, "WhatsApp did not accept the reply."));
  }
}
