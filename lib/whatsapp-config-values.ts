/**
 * Pure part of the WhatsApp Cloud API settings: env names, the in-process cache of dashboard-saved values and
 * the sync accessors. No database or crypto imports, so client bundles that import lib/channels.ts stay clean.
 * Precedence per field: saved from the dashboard, then the env variable.
 */
import type { ConfigSource } from "./telegram-config-values";

export type { ConfigSource };
export type WhatsAppField = "token" | "phone_number_id" | "verify_token" | "app_secret";

export const WA_TOKEN_ENV = "WHATSAPP_TOKEN";
export const WA_PHONE_ID_ENV = "WHATSAPP_PHONE_NUMBER_ID";
export const WA_VERIFY_ENV = "WHATSAPP_VERIFY_TOKEN";
export const WA_APP_SECRET_ENV = "WHATSAPP_APP_SECRET";

export const WA_CACHE_MS = 30_000;
export const WA_FAILURE_RETRY_MS = 5_000;

export type WhatsAppSaved = {
  token: string | null;
  phoneNumberId: string | null;
  verifyToken: string | null;
  appSecret: string | null;
  /** Fields with a stored value that failed to decrypt. */
  unreadable: { token: boolean; verifyToken: boolean; appSecret: boolean };
};

type Cache = { saved: WhatsAppSaved | null; until: number; failed: boolean };
const g = globalThis as typeof globalThis & { __baatkhataWaConfig?: Cache };
export function whatsappCache(): Cache {
  return (g.__baatkhataWaConfig ??= { saved: null, until: 0, failed: false });
}

/**
 * True when saved settings could not be loaded and there is no earlier copy. Whether a verify token or app
 * secret was saved is then unknown, so the webhook checks must fail closed.
 */
export function whatsappConfigUnknown(): boolean {
  const c = whatsappCache();
  return c.failed && c.saved === null;
}

export function resetWhatsAppConfigCache(): void {
  const c = whatsappCache();
  c.saved = null;
  c.until = 0;
  c.failed = false;
}

type Picked = { value: string; source: ConfigSource };

function pick(saved: string | null | undefined, unreadable: boolean, envName: string): Picked {
  if (unreadable) return { value: "", source: "unreadable" };
  if (saved) return { value: saved, source: "dashboard" };
  const fromEnv = process.env[envName]?.trim() ?? "";
  return fromEnv ? { value: fromEnv, source: "env" } : { value: "", source: "none" };
}

export function whatsappFields(): Record<"token" | "phoneNumberId" | "verifyToken" | "appSecret", Picked> {
  const saved = whatsappCache().saved;
  return {
    token: pick(saved?.token, saved?.unreadable.token ?? false, WA_TOKEN_ENV),
    phoneNumberId: pick(saved?.phoneNumberId, false, WA_PHONE_ID_ENV),
    verifyToken: pick(saved?.verifyToken, saved?.unreadable.verifyToken ?? false, WA_VERIFY_ENV),
    appSecret: pick(saved?.appSecret, saved?.unreadable.appSecret ?? false, WA_APP_SECRET_ENV),
  };
}

/** Effective values. Sync: they read the cache filled by loadWhatsAppConfig() plus live env. */
export function whatsappToken(): string {
  return whatsappFields().token.value;
}
export function whatsappPhoneNumberId(): string {
  return whatsappFields().phoneNumberId.value;
}
export function whatsappVerifyToken(): string {
  return whatsappFields().verifyToken.value;
}
export function whatsappAppSecret(): string {
  return whatsappFields().appSecret.value;
}

/** Inbound must be refused when the app secret is saved but unreadable, or when saved settings are unknown. */
export function whatsappSecretMustBlock(): boolean {
  return whatsappConfigUnknown() || whatsappFields().appSecret.source === "unreadable";
}
