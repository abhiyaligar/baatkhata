export const CHANNELS = ["none", "whatsapp", "telegram"] as const;
export type ShopChannel = (typeof CHANNELS)[number];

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

/** True when the server process has the secret. The secret itself is never returned. */
export function channelEnv(): { telegram: boolean; whatsapp: boolean; whatsappPhoneId: boolean } {
  return {
    telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    whatsapp: Boolean(process.env.WHATSAPP_TOKEN?.trim()),
    whatsappPhoneId: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()),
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
