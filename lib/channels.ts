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
