import { ownerBotTokenValue, ownerWebhookSecret, userBotToken, userWebhookSecret } from "./telegram-config-values";
import { whatsappPhoneNumberId, whatsappToken, whatsappVerifyToken } from "./whatsapp-config-values";

export const CHANNELS = ["none", "whatsapp", "telegram"] as const;
export type ShopChannel = (typeof CHANNELS)[number];
export type BotChannel = "whatsapp" | "telegram";

/** Vendor PO destinations: Telegram and/or email (WhatsApp kept for existing rows). Not SMS. */
export const VENDOR_CHANNELS = ["none", "telegram", "email", "whatsapp"] as const;
export type VendorChannel = (typeof VENDOR_CHANNELS)[number];

export function parseChannel(value: unknown): ShopChannel {
  if (value === "none" || value === "whatsapp" || value === "telegram") return value;
  throw new Error("channel must be none, whatsapp, or telegram");
}

/** Which Telegram bot an owner chat id belongs to. Anything unknown is the customer bot (the old behaviour). */
export type TelegramBotKind = "user" | "owner";
export function parseTelegramBotKind(value: unknown): TelegramBotKind {
  return value === "owner" ? "owner" : "user";
}

export function parseVendorChannel(value: unknown): VendorChannel {
  if (value === "none" || value === "telegram" || value === "email" || value === "whatsapp") return value;
  throw new Error("preferred_channel must be none, telegram, email, or whatsapp");
}

export function parseTelegramChatId(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new Error("telegram_chat_id must be a numeric chat id");
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^-?[0-9]{1,32}$/.test(trimmed)) throw new Error("telegram_chat_id must be a numeric chat id");
  return trimmed;
}

const TELEGRAM_GAP =
  "Set TELEGRAM_USER_BOT_TOKEN on the server or save the bot token in the owner dashboard (Channels). Saved tokens are stored encrypted.";

export const WA_TOKEN_GAP =
  "Save the WhatsApp access token in the owner dashboard (Channels) or set WHATSAPP_TOKEN on the server. Saved tokens are stored encrypted.";
export const WA_PHONE_GAP = "Save the WhatsApp phone number id in the owner dashboard (Channels) or set WHATSAPP_PHONE_NUMBER_ID on the server.";
export const WA_VERIFY_GAP =
  "Save a WhatsApp verify token in the owner dashboard (Channels) or set WHATSAPP_VERIFY_TOKEN on the server for the Meta webhook handshake.";

/** True when the server process has the secret. The secret itself is never returned. */
export function channelEnv(): {
  telegram: boolean;
  whatsapp: boolean;
  whatsappPhoneId: boolean;
  whatsappVerify: boolean;
  telegramWebhookSecret: boolean;
} {
  return {
    telegram: Boolean(userBotToken()),
    whatsapp: Boolean(whatsappToken()),
    whatsappPhoneId: Boolean(whatsappPhoneNumberId()),
    whatsappVerify: Boolean(whatsappVerifyToken()),
    telegramWebhookSecret: Boolean(userWebhookSecret()),
  };
}

/** Outbound send/probe needs token (+ WhatsApp phone id). Meta verify token is inbound-only. */
export function channelOutboundReady(channel: BotChannel): boolean {
  const env = channelEnv();
  if (channel === "telegram") return env.telegram;
  return env.whatsapp && env.whatsappPhoneId;
}

/** Live inbound webhooks: WhatsApp also needs WHATSAPP_VERIFY_TOKEN for the Meta GET handshake. */
export function channelInboundReady(channel: BotChannel): boolean {
  const env = channelEnv();
  if (channel === "telegram") return env.telegram;
  return env.whatsapp && env.whatsappPhoneId && env.whatsappVerify;
}

/** Why WhatsApp Cloud inbound is not ready yet (optional until Meta secrets are set). */
export function whatsappInboundGap(): string | null {
  const env = channelEnv();
  if (!env.whatsapp) return WA_TOKEN_GAP;
  if (!env.whatsappPhoneId) return WA_PHONE_GAP;
  if (!env.whatsappVerify) return WA_VERIFY_GAP;
  return null;
}

/**
 * Why Telegram inbound is not ready.
 * Soft-fail: Counter and the rest of the shop keep working; only bot routes soft-fail.
 */
export function telegramInboundGap(): string | null {
  const env = channelEnv();
  if (!env.telegram) return TELEGRAM_GAP;
  return null;
}

/**
 * Turn a Telegram or Meta Graph error body into a short operator message.
 * Never returns tokens or authorization headers.
 */
export function providerFailureMessage(provider: "Telegram" | "WhatsApp", body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") return fallback;
  const record = body as Record<string, unknown>;
  const description = typeof record.description === "string" ? record.description.trim() : "";
  if (description) return `${provider}: ${scrubProviderText(description)}`;
  const error = record.error;
  if (error && typeof error === "object") {
    const err = error as Record<string, unknown>;
    const userMsg = typeof err.error_user_msg === "string" ? err.error_user_msg.trim() : "";
    const message = typeof err.message === "string" ? err.message.trim() : "";
    const picked = userMsg || message;
    if (picked) return `${provider}: ${scrubProviderText(picked)}`;
  }
  return fallback;
}

function scrubProviderText(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [redacted]")
    .replace(/\bEAA[A-Za-z0-9]+/g, "[redacted]")
    .replace(/\d{8,}:[A-Za-z0-9_-]{20,}/g, "[redacted]")
    .slice(0, 300);
}

export function channelGap(channel: ShopChannel, bot: TelegramBotKind = "user"): string | null {
  const env = channelEnv();
  if (channel === "telegram" && bot === "owner" && !ownerBotTokenValue()) {
    return OWNER_TOKEN_GAP;
  }
  if (channel === "telegram" && bot === "user" && !env.telegram) {
    return TELEGRAM_GAP;
  }
  if (channel === "whatsapp" && !env.whatsapp) {
    return WA_TOKEN_GAP;
  }
  if (channel === "whatsapp" && !env.whatsappPhoneId) {
    return WA_PHONE_GAP;
  }
  return null;
}

/** Require a named bot secret. Never echoes the value. */
export function requireEnv(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  if (!value) {
    throw new Error(`Set ${name} on the server. The token is not stored in the app.`);
  }
  return value;
}

export function missingBotEnv(channel: BotChannel): string | null {
  if (channel === "telegram") {
    return channelEnv().telegram ? null : TELEGRAM_GAP;
  }
  const env = channelEnv();
  if (!env.whatsapp) return WA_TOKEN_GAP;
  if (!env.whatsappPhoneId) return WA_PHONE_GAP;
  return null;
}

export type VendorNotifyContact = {
  preferredChannel: VendorChannel;
  phone: string | null;
  telegramChatId: string | null;
  email: string | null;
};

/** Why a vendor cannot receive a PO on their preferred channel. Soft-fail friendly. */
export function vendorNotifyGap(contact: VendorNotifyContact): string | null {
  if (contact.preferredChannel === "none") {
    return "Set the vendor preferred channel to Telegram or email before sending a PO.";
  }
  if (contact.preferredChannel === "email") {
    const address = (contact.email ?? "").trim();
    if (!address) return "Add the vendor email before sending a PO.";
    // Keep channels free of mail imports; mirror mailStatus missing-secret checks only.
    // Resend onboarding From is a health/Owner warning (mail.gap), not a hard skip —
    // soft-fail still attempts the send and Activity logs vendor_email_*.
    const fromSet = Boolean(process.env.MAIL_FROM?.trim() || process.env.EMAIL_FROM?.trim());
    const providerSet = Boolean(process.env.RESEND_API_KEY?.trim() || process.env.SENDGRID_API_KEY?.trim());
    if (!fromSet) return "Set MAIL_FROM (or EMAIL_FROM) on the server.";
    if (!providerSet) return "Set RESEND_API_KEY or SENDGRID_API_KEY on the server.";
    return null;
  }
  if (contact.preferredChannel === "telegram" || contact.preferredChannel === "whatsapp") {
    const envGap = channelGap(contact.preferredChannel);
    if (envGap) return envGap;
  }
  if (contact.preferredChannel === "telegram" && !contact.telegramChatId) {
    return "Add the vendor Telegram chat id before sending a PO.";
  }
  if (contact.preferredChannel === "whatsapp") {
    const digits = (contact.phone ?? "").replace(/\D/g, "");
    if (!digits) return "Add the vendor phone before sending a WhatsApp PO.";
  }
  return null;
}

export type PurchaseOrderLines = {
  shopName: string;
  vendorName: string;
  sku: string;
  productName: string;
  qty: number;
  unit: string;
  lineCostDisplay: string;
  reorderId: string;
};

/** Plain-language purchase order for Telegram or email (and legacy WhatsApp). */
export function formatVendorPoMessage(po: PurchaseOrderLines): string {
  const qty = Number.isFinite(po.qty) ? String(po.qty) : po.qty;
  return [
    `Purchase order from ${po.shopName}`,
    `Vendor: ${po.vendorName}`,
    `SKU: ${po.sku}`,
    `Item: ${po.productName}`,
    `Qty: ${qty} ${po.unit}`.trim(),
    `Line cost: ${po.lineCostDisplay}`,
    `PO ref: ${po.reorderId}`,
    "Please confirm availability and delivery date.",
  ].join("\n");
}

export function formatVendorPoSubject(po: Pick<PurchaseOrderLines, "shopName" | "sku" | "reorderId">): string {
  return `PO ${po.sku} from ${po.shopName} (${po.reorderId.slice(0, 8)})`;
}

/**
 * Whether WhatsApp links and inbound controls should show in the owner UI.
 * Outbound-ready gates "Open in WhatsApp" links. The inbound rows and the channel option
 * show once any WhatsApp env is set, or when the shop already chose WhatsApp.
 */
export function whatsappUiVisibility(input: {
  outboundConfigured: boolean;
  inboundReady: boolean;
  selectedChannel?: string | null;
}): { links: boolean; inbound: boolean } {
  const chosen = input.selectedChannel === "whatsapp";
  return {
    links: input.outboundConfigured,
    inbound: input.outboundConfigured || input.inboundReady || chosen,
  };
}

/** Owner bot (@baatkhataownerbot) env. Flags only, the values are never returned. */
export const OWNER_TOKEN_GAP =
  "Set TELEGRAM_OWNER_BOT_TOKEN on the server or save the owner bot token in the owner dashboard (Channels). Saved tokens are stored encrypted.";

export function ownerBotEnv(): { token: boolean; webhookSecret: boolean } {
  return { token: Boolean(ownerBotTokenValue()), webhookSecret: Boolean(ownerWebhookSecret()) };
}

/** Why the owner bot webhook cannot serve requests, or null when it can. */
export function ownerBotGap(): string | null {
  const env = ownerBotEnv();
  if (!env.token) return OWNER_TOKEN_GAP;
  if (!env.webhookSecret) return "Set TELEGRAM_OWNER_WEBHOOK_SECRET on the server or save the webhook secret in the owner dashboard, then connect the bot.";
  return null;
}
