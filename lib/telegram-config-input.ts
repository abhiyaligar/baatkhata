/** Client-safe input helpers for the Telegram bots card. Same rules as saveTelegramConfig in lib/telegram-config.ts. */
const TOKEN_RE = /^[0-9]{3,20}:[A-Za-z0-9_-]{20,100}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{1,256}$/;
const CHAT_ID_RE = /^-?[0-9]{1,32}$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

export function isValidBotToken(value: string): boolean {
  return TOKEN_RE.test(value.trim());
}

export function isValidWebhookSecret(value: string): boolean {
  return SECRET_RE.test(value.trim());
}

/** Returns the normalised "a,b,c" list, or null when any id is not a number. */
export function normalizeChatIds(value: string): string | null {
  const ids = value.split(",").map((id) => id.trim()).filter(Boolean);
  if (ids.some((id) => !CHAT_ID_RE.test(id))) return null;
  return [...new Set(ids)].join(",");
}

/** Random A-Za-z0-9 secret from crypto.getRandomValues, without modulo bias. */
export function generateWebhookSecret(length = 32, random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  const limit = 256 - (256 % ALPHABET.length);
  let out = "";
  while (out.length < length) {
    for (const byte of random(new Uint8Array(length))) {
      if (byte < limit && out.length < length) out += ALPHABET[byte % ALPHABET.length];
    }
  }
  return out;
}
