import { getPool } from "./db";
import { HttpError } from "./http-error";
import { publicBaseUrl } from "./site-url";
import { WA_APP_SECRET_RE, WA_INPUT_ERRORS, WA_PHONE_ID_RE, WA_TOKEN_RE, WA_VERIFY_RE } from "./whatsapp-config-input";
import { decryptSecret, encryptSecret, secretBoxKeyMaterial } from "./secret-box";
import {
  resetWhatsAppConfigCache,
  WA_CACHE_MS,
  WA_FAILURE_RETRY_MS,
  whatsappCache,
  whatsappConfigUnknown,
  whatsappFields,
  type ConfigSource,
  type WhatsAppField,
  type WhatsAppSaved,
} from "./whatsapp-config-values";

export * from "./whatsapp-config-values";

export const WHATSAPP_WEBHOOK_PATH = "/api/webhooks/whatsapp";

/**
 * Read saved values into the in-process cache (about 30s). Never throws. On failure the last good copy is kept;
 * with none, whatsappConfigUnknown() is true and the webhook checks fail closed.
 */
export async function loadWhatsAppConfig(): Promise<void> {
  const c = whatsappCache();
  if (Date.now() < c.until) return;
  // Saved secrets are encrypted with TELEGRAM_CONFIG_KEY or SESSION_SECRET. Without either none can exist or be read.
  if (!secretBoxKeyMaterial()) {
    c.saved = null;
    c.failed = false;
    c.until = Date.now() + WA_CACHE_MS;
    return;
  }
  try {
    const result = await getPool().query(
      `SELECT token_enc, phone_number_id, verify_token_enc, app_secret_enc FROM whatsapp_config WHERE id = true`,
    );
    const row = (result.rows[0] ?? {}) as Record<string, string | null | undefined>;
    const open = (stored: string | null | undefined) => (stored ? decryptSecret(stored) : null);
    const token = open(row.token_enc);
    const verifyToken = open(row.verify_token_enc);
    const appSecret = open(row.app_secret_enc);
    const saved: WhatsAppSaved = {
      token,
      phoneNumberId: row.phone_number_id?.trim() || null,
      verifyToken,
      appSecret,
      unreadable: {
        token: Boolean(row.token_enc) && token === null,
        verifyToken: Boolean(row.verify_token_enc) && verifyToken === null,
        appSecret: Boolean(row.app_secret_enc) && appSecret === null,
      },
    };
    c.saved = saved;
    c.failed = false;
    c.until = Date.now() + WA_CACHE_MS;
  } catch {
    c.failed = true;
    c.until = Date.now() + WA_FAILURE_RETRY_MS;
  }
}

export type WhatsAppStatus = {
  token_set: boolean;
  token_source: ConfigSource;
  phone_number_id_set: boolean;
  phone_number_id_source: ConfigSource;
  verify_token_set: boolean;
  verify_token_source: ConfigSource;
  app_secret_set: boolean;
  app_secret_source: ConfigSource;
  /** True when saved settings could not be read at all. */
  unknown: boolean;
  /** Short plain warnings for the dashboard, for example a missing app secret. */
  warnings: string[];
  callback_url: string;
};

function isSet(source: ConfigSource): boolean {
  return source === "dashboard" || source === "env";
}

/** Status for the dashboard. Never contains a token, secret or verify token value. */
export async function whatsappStatus(): Promise<WhatsAppStatus> {
  resetWhatsAppConfigCache();
  await loadWhatsAppConfig();
  const f = whatsappFields();
  const warnings: string[] = [];
  const unknown = whatsappConfigUnknown();
  if (unknown) warnings.push("Saved WhatsApp settings could not be read. Inbound messages are refused until this is fixed.");
  for (const [label, picked] of [
    ["access token", f.token],
    ["verify token", f.verifyToken],
    ["app secret", f.appSecret],
  ] as const) {
    if (picked.source === "unreadable") warnings.push(`The saved ${label} cannot be read (the server key changed). Save it again.`);
  }
  if (f.appSecret.source === "none") {
    warnings.push("App secret not set. Incoming webhook calls are accepted without a signature check.");
  }
  return {
    token_set: isSet(f.token.source),
    token_source: f.token.source,
    phone_number_id_set: isSet(f.phoneNumberId.source),
    phone_number_id_source: f.phoneNumberId.source,
    verify_token_set: isSet(f.verifyToken.source),
    verify_token_source: f.verifyToken.source,
    app_secret_set: isSet(f.appSecret.source),
    app_secret_source: f.appSecret.source,
    unknown,
    warnings,
    callback_url: publicBaseUrl() + WHATSAPP_WEBHOOK_PATH,
  };
}

const CLEARABLE: WhatsAppField[] = ["token", "phone_number_id", "verify_token", "app_secret"];

export type WhatsAppSaveInput = {
  token?: unknown;
  phone_number_id?: unknown;
  verify_token?: unknown;
  app_secret?: unknown;
  clear?: unknown;
};

function field(value: unknown, re: RegExp, message: string): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !re.test(value.trim())) throw new HttpError(400, message);
  return value.trim();
}

/** Upsert the single row. An omitted field keeps its saved value. The caller reads whatsappStatus(). */
export async function saveWhatsAppConfig(input: WhatsAppSaveInput): Promise<void> {
  const clear = new Set<WhatsAppField>();
  if (input.clear !== undefined) {
    if (!Array.isArray(input.clear) || input.clear.some((f) => !CLEARABLE.includes(f as WhatsAppField))) {
      throw new HttpError(400, "clear must list token, phone_number_id, verify_token or app_secret.");
    }
    for (const f of input.clear as WhatsAppField[]) clear.add(f);
  }
  const token = field(input.token, WA_TOKEN_RE, WA_INPUT_ERRORS.token);
  const phoneId = field(input.phone_number_id, WA_PHONE_ID_RE, WA_INPUT_ERRORS.phone_number_id);
  const verify = field(input.verify_token, WA_VERIFY_RE, WA_INPUT_ERRORS.verify_token);
  const appSecret = field(input.app_secret, WA_APP_SECRET_RE, WA_INPUT_ERRORS.app_secret);

  // Encrypt first so a missing SESSION_SECRET fails before anything is written.
  const tokenEnc = token ? encryptSecret(token) : undefined;
  const verifyEnc = verify ? encryptSecret(verify) : undefined;
  const secretEnc = appSecret ? encryptSecret(appSecret) : undefined;

  const pool = getPool();
  await pool.query(`INSERT INTO whatsapp_config (id) VALUES (true) ON CONFLICT (id) DO NOTHING`);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (column: string, value: string | null) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };
  if (tokenEnc) set("token_enc", tokenEnc);
  else if (clear.has("token")) set("token_enc", null);
  if (phoneId) set("phone_number_id", phoneId);
  else if (clear.has("phone_number_id")) set("phone_number_id", null);
  if (verifyEnc) set("verify_token_enc", verifyEnc);
  else if (clear.has("verify_token")) set("verify_token_enc", null);
  if (secretEnc) set("app_secret_enc", secretEnc);
  else if (clear.has("app_secret")) set("app_secret_enc", null);
  if (sets.length > 0) {
    await pool.query(`UPDATE whatsapp_config SET ${sets.join(", ")}, updated_at = now() WHERE id = true`, params);
  }
  resetWhatsAppConfigCache();
}
