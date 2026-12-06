/**
 * Pure part of the Telegram bot settings: env names, the in-process cache of dashboard-saved values and the
 * sync accessors. No database or crypto imports, so client bundles that import lib/channels.ts stay clean.
 * Precedence per field: saved from the dashboard, then the new env name, then the legacy env name.
 */
export type TelegramBot = "user" | "owner";
export type ConfigField = "token" | "webhook_secret" | "owner_chat_ids";
/** "unreadable": a value is saved but cannot be decrypted (key changed). It never falls back to env. */
export type ConfigSource = "dashboard" | "env" | "none" | "unreadable";

export const USER_TOKEN_ENV = "TELEGRAM_USER_BOT_TOKEN";
export const USER_SECRET_ENV = "TELEGRAM_USER_WEBHOOK_SECRET";
export const OWNER_TOKEN_ENV = "TELEGRAM_OWNER_BOT_TOKEN";
export const OWNER_SECRET_ENV = "TELEGRAM_OWNER_WEBHOOK_SECRET";
export const OWNER_CHAT_IDS_ENV = "OWNER_TELEGRAM_CHAT_IDS";
const LEGACY_USER_TOKEN_ENV = "TELEGRAM_BOT_TOKEN";
const LEGACY_USER_SECRET_ENV = "TELEGRAM_WEBHOOK_SECRET";

export const CACHE_MS = 30_000;
export const FAILURE_RETRY_MS = 5_000;

export type Saved = {
  user: { token: string | null; secret: string | null };
  owner: { token: string | null; secret: string | null; chatIds: string | null };
  /** Fields with a stored value that failed to decrypt. */
  unreadable: { user: { token: boolean; secret: boolean }; owner: { token: boolean; secret: boolean } };
};

type Cache = { saved: Saved | null; until: number; failed: boolean };
const g = globalThis as typeof globalThis & { __baatkhataTgConfig?: Cache };
export function cache(): Cache {
  return (g.__baatkhataTgConfig ??= { saved: null, until: 0, failed: false });
}

/**
 * True when saved settings could not be loaded and there is no earlier copy. Whether a secret or allowlist
 * was saved is then unknown, so protections must fail closed instead of treating them as unset.
 */
export function telegramConfigUnknown(): boolean {
  const c = cache();
  return c.failed && c.saved === null;
}

function env(...names: string[]): string {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return "";
}

export function resetTelegramConfigCache(): void {
  const c = cache();
  c.saved = null;
  c.until = 0;
  c.failed = false;
}

type Picked = { value: string; source: ConfigSource };

function pick(saved: string | null | undefined, unreadable: boolean, ...envNames: string[]): Picked {
  if (unreadable) return { value: "", source: "unreadable" };
  if (saved) return { value: saved, source: "dashboard" };
  const fromEnv = env(...envNames);
  return fromEnv ? { value: fromEnv, source: "env" } : { value: "", source: "none" };
}

export function fields(bot: TelegramBot): { token: Picked; secret: Picked; chatIds: Picked } {
  const saved = cache().saved;
  if (bot === "user") {
    return {
      token: pick(saved?.user.token, saved?.unreadable.user.token ?? false, USER_TOKEN_ENV, LEGACY_USER_TOKEN_ENV),
      secret: pick(saved?.user.secret, saved?.unreadable.user.secret ?? false, USER_SECRET_ENV, LEGACY_USER_SECRET_ENV),
      chatIds: { value: "", source: "none" },
    };
  }
  return {
    token: pick(saved?.owner.token, saved?.unreadable.owner.token ?? false, OWNER_TOKEN_ENV),
    secret: pick(saved?.owner.secret, saved?.unreadable.owner.secret ?? false, OWNER_SECRET_ENV),
    chatIds: pick(saved?.owner.chatIds, false, OWNER_CHAT_IDS_ENV),
  };
}

/** Effective values. Sync: they read the cache filled by loadTelegramConfig() plus live env. */
export function userBotToken(): string {
  return fields("user").token.value;
}
export function userWebhookSecret(): string {
  return fields("user").secret.value;
}
export function ownerBotTokenValue(): string {
  return fields("owner").token.value;
}
export function ownerWebhookSecret(): string {
  return fields("owner").secret.value;
}
/** Allowlist for the owner bot. Empty means any chat may try the password. */
export function ownerChatIds(): string[] {
  return fields("owner").chatIds.value.split(",").map((id) => id.trim()).filter(Boolean);
}


/** A customer webhook secret is required when one is saved but unreadable, or when saved settings are unknown. */
export function userSecretMustBlock(): boolean {
  return telegramConfigUnknown() || fields("user").secret.source === "unreadable";
}
