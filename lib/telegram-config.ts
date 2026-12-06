import { getPool } from "./db";
import { HttpError } from "./http-error";
import { publicBaseUrl } from "./site-url";
import { decryptSecret, encryptSecret, secretBoxKeyMaterial } from "./secret-box";
import {
  cache,
  CACHE_MS,
  FAILURE_RETRY_MS,
  ownerChatIds,
  resetTelegramConfigCache,
  type ConfigField,
  type ConfigSource,
  type Saved,
  type TelegramBot,
} from "./telegram-config-values";
import { fields } from "./telegram-config-values";

export * from "./telegram-config-values";

/**
 * Read saved values into the in-process cache (about 30s). Never throws. On failure the last good copy is kept;
 * with none, telegramConfigUnknown() is true and the webhook secret and chat allowlist checks fail closed.
 * Other instances can use an old value for up to 30s after a save (cache TTL), then they converge.
 */
export async function loadTelegramConfig(): Promise<void> {
  const c = cache();
  if (Date.now() < c.until) return;
  // Saved values are encrypted with TELEGRAM_CONFIG_KEY or SESSION_SECRET. Without either none can exist or be read.
  if (!secretBoxKeyMaterial()) {
    c.saved = null;
    c.failed = false;
    c.until = Date.now() + CACHE_MS;
    return;
  }
  try {
    const result = await getPool().query(`SELECT bot, token_enc, webhook_secret_enc, owner_chat_ids FROM telegram_bot_config`);
    const saved: Saved = {
      user: { token: null, secret: null },
      owner: { token: null, secret: null, chatIds: null },
      unreadable: { user: { token: false, secret: false }, owner: { token: false, secret: false } },
    };
    for (const row of result.rows as Array<Record<string, string | null>>) {
      const token = row.token_enc ? decryptSecret(row.token_enc) : null;
      const secret = row.webhook_secret_enc ? decryptSecret(row.webhook_secret_enc) : null;
      if (row.bot !== "user" && row.bot !== "owner") continue;
      saved.unreadable[row.bot] = { token: Boolean(row.token_enc) && token === null, secret: Boolean(row.webhook_secret_enc) && secret === null };
      if (row.bot === "user") saved.user = { token, secret };
      else saved.owner = { token, secret, chatIds: row.owner_chat_ids?.trim() || null };
    }
    c.saved = saved;
    c.failed = false;
    c.until = Date.now() + CACHE_MS;
  } catch {
    c.failed = true;
    c.until = Date.now() + FAILURE_RETRY_MS;
  }
}

export type BotStatus = {
  token_set: boolean;
  token_source: ConfigSource;
  secret_set: boolean;
  secret_source: ConfigSource;
  chat_ids?: string[];
  chat_ids_source?: ConfigSource;
  webhook_url: string;
};

function isSet(source: ConfigSource): boolean {
  return source === "dashboard" || source === "env";
}

export const WEBHOOK_PATH: Record<TelegramBot, string> = {
  user: "/api/webhooks/telegram",
  owner: "/api/webhooks/telegram-owner",
};

/** Status for the dashboard. Never contains a token or secret value. */
export async function telegramStatus(): Promise<Record<TelegramBot, BotStatus>> {
  resetTelegramConfigCache();
  await loadTelegramConfig();
  const base = publicBaseUrl();
  const user = fields("user");
  const owner = fields("owner");
  return {
    user: {
      token_set: isSet(user.token.source),
      token_source: user.token.source,
      secret_set: isSet(user.secret.source),
      secret_source: user.secret.source,
      webhook_url: base + WEBHOOK_PATH.user,
    },
    owner: {
      token_set: isSet(owner.token.source),
      token_source: owner.token.source,
      secret_set: isSet(owner.secret.source),
      secret_source: owner.secret.source,
      chat_ids: ownerChatIds(),
      chat_ids_source: owner.chatIds.source,
      webhook_url: base + WEBHOOK_PATH.owner,
    },
  };
}

const TOKEN_RE = /^[0-9]{3,20}:[A-Za-z0-9_-]{20,100}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{1,256}$/;
const CHAT_ID_RE = /^-?[0-9]{1,32}$/;
const CLEARABLE: ConfigField[] = ["token", "webhook_secret", "owner_chat_ids"];

export type SaveInput = {
  bot: unknown;
  token?: unknown;
  webhook_secret?: unknown;
  owner_chat_ids?: unknown;
  clear?: unknown;
};

/** Validate and normalise chat ids to "a,b,c". */
function parseChatIds(value: string): string {
  const ids = value.split(",").map((id) => id.trim()).filter(Boolean);
  for (const id of ids) {
    if (!CHAT_ID_RE.test(id)) throw new HttpError(400, "Chat ids must be numbers separated by commas.");
  }
  return [...new Set(ids)].join(",");
}

/** Upsert. An omitted field keeps its saved value. Returns nothing: the caller reads telegramStatus(). */
export async function saveTelegramConfig(input: SaveInput): Promise<void> {
  const bot = input.bot;
  if (bot !== "user" && bot !== "owner") throw new HttpError(400, "bot must be user or owner.");
  const clear = new Set<ConfigField>();
  if (input.clear !== undefined) {
    if (!Array.isArray(input.clear) || input.clear.some((f) => !CLEARABLE.includes(f as ConfigField))) {
      throw new HttpError(400, "clear must list token, webhook_secret or owner_chat_ids.");
    }
    for (const f of input.clear as ConfigField[]) clear.add(f);
  }
  if (bot === "user" && (clear.has("owner_chat_ids") || (input.owner_chat_ids !== undefined && input.owner_chat_ids !== ""))) {
    throw new HttpError(400, "Chat ids apply to the owner bot only.");
  }

  let token: string | undefined;
  if (input.token !== undefined && input.token !== "") {
    if (typeof input.token !== "string" || !TOKEN_RE.test(input.token.trim())) {
      throw new HttpError(400, "The bot token should look like 123456789:AbC... with no spaces.");
    }
    token = input.token.trim();
  }
  let secret: string | undefined;
  if (input.webhook_secret !== undefined && input.webhook_secret !== "") {
    if (typeof input.webhook_secret !== "string" || !SECRET_RE.test(input.webhook_secret.trim())) {
      throw new HttpError(400, "The webhook secret may use letters, numbers, _ and - only, up to 256 characters.");
    }
    secret = input.webhook_secret.trim();
  }
  let chatIds: string | undefined;
  if (input.owner_chat_ids !== undefined && input.owner_chat_ids !== "") {
    if (typeof input.owner_chat_ids !== "string") throw new HttpError(400, "Chat ids must be numbers separated by commas.");
    chatIds = parseChatIds(input.owner_chat_ids);
  }

  // Encrypt first so a missing SESSION_SECRET fails before anything is written.
  const tokenEnc = token ? encryptSecret(token) : undefined;
  const secretEnc = secret ? encryptSecret(secret) : undefined;

  const pool = getPool();
  await pool.query(`INSERT INTO telegram_bot_config (bot) VALUES ($1) ON CONFLICT (bot) DO NOTHING`, [bot]);
  const sets: string[] = [];
  const params: unknown[] = [bot];
  const set = (column: string, value: string | null) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };
  if (tokenEnc) set("token_enc", tokenEnc);
  else if (clear.has("token")) set("token_enc", null);
  if (secretEnc) set("webhook_secret_enc", secretEnc);
  else if (clear.has("webhook_secret")) set("webhook_secret_enc", null);
  if (chatIds !== undefined) set("owner_chat_ids", chatIds);
  else if (clear.has("owner_chat_ids")) set("owner_chat_ids", null);
  if (sets.length > 0) {
    await pool.query(`UPDATE telegram_bot_config SET ${sets.join(", ")}, updated_at = now() WHERE bot = $1`, params);
  }
  resetTelegramConfigCache();
}
