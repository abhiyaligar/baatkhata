export const CHANNELS = ["none", "whatsapp", "telegram"] as const;
export type ShopChannel = (typeof CHANNELS)[number];
export type BotChannel = "whatsapp" | "telegram";

export function parseChannel(value: unknown): ShopChannel {
  if (value === "none" || value === "whatsapp" || value === "telegram") return value;
  throw new Error("channel must be none, whatsapp, or telegram");
}

export function parseTelegramChatId(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new Error("telegram_chat_id must be a numeric chat id");
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^-?[0-9]{1,32}$/.test(trimmed)) throw new Error("telegram_chat_id must be a numeric chat id");
  return trimmed;
}

function envFlag(name: string): boolean {
  return Boolean(process.env[name]?.trim());
}

/** True when the server process has the secret. The secret itself is never returned. */
export function channelEnv(): {
  telegram: boolean;
  whatsapp: boolean;
  whatsappPhoneId: boolean;
  whatsappVerify: boolean;
  telegramWebhookSecret: boolean;
} {
  return {
    telegram: envFlag("TELEGRAM_BOT_TOKEN"),
    whatsapp: envFlag("WHATSAPP_TOKEN"),
    whatsappPhoneId: envFlag("WHATSAPP_PHONE_NUMBER_ID"),
    whatsappVerify: envFlag("WHATSAPP_VERIFY_TOKEN"),
    telegramWebhookSecret: envFlag("TELEGRAM_WEBHOOK_SECRET"),
  };
}

export function channelGap(channel: ShopChannel): string | null {
  const env = channelEnv();
  if (channel === "telegram" && !env.telegram) {
    return "Set TELEGRAM_BOT_TOKEN on the server. The token is not stored in the app.";
  }
  if (channel === "whatsapp" && !env.whatsapp) {
    return "Set WHATSAPP_TOKEN on the server. The token is not stored in the app.";
  }
  if (channel === "whatsapp" && !env.whatsappPhoneId) {
    return "Set WHATSAPP_PHONE_NUMBER_ID on the server.";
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
    return channelEnv().telegram ? null : "Set TELEGRAM_BOT_TOKEN on the server. The token is not stored in the app.";
  }
  const env = channelEnv();
  if (!env.whatsapp) return "Set WHATSAPP_TOKEN on the server. The token is not stored in the app.";
  if (!env.whatsappPhoneId) return "Set WHATSAPP_PHONE_NUMBER_ID on the server.";
  return null;
}

export type VendorNotifyContact = {
  preferredChannel: ShopChannel;
  phone: string | null;
  telegramChatId: string | null;
};

/** Why a vendor cannot receive a PO on their preferred channel. */
export function vendorNotifyGap(contact: VendorNotifyContact): string | null {
  if (contact.preferredChannel === "none") {
    return "Set the vendor preferred channel to WhatsApp or Telegram before sending a PO.";
  }
  const envGap = channelGap(contact.preferredChannel);
  if (envGap) return envGap;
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

/** Plain-language purchase order for WhatsApp or Telegram. */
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
