import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { bot: string; token_enc: string | null; webhook_secret_enc: string | null; owner_chat_ids: string | null };
const db = vi.hoisted(() => ({ rows: new Map<string, Row>(), fail: false }));

vi.mock("../lib/db", () => ({
  getPool: () => ({
    query: async (sql: string, params: unknown[] = []) => {
      if (db.fail) throw new Error("db down");
      if (sql.startsWith("SELECT")) return { rows: [...db.rows.values()] };
      if (sql.startsWith("INSERT")) {
        const bot = String(params[0]);
        if (!db.rows.has(bot)) db.rows.set(bot, { bot, token_enc: null, webhook_secret_enc: null, owner_chat_ids: null });
        return { rows: [] };
      }
      if (sql.startsWith("UPDATE")) {
        const row = db.rows.get(String(params[0]))!;
        const sets = [...sql.matchAll(/(\w+) = \$(\d+)/g)];
        for (const [, column, index] of sets) (row as Record<string, unknown>)[column] = params[Number(index) - 1];
        return { rows: [] };
      }
      throw new Error(`unexpected sql: ${sql}`);
    },
  }),
}));

import { decryptSecret, encryptSecret } from "../lib/secret-box";
import {
  loadTelegramConfig,
  ownerChatIds,
  ownerWebhookSecret,
  resetTelegramConfigCache,
  saveTelegramConfig,
  telegramConfigUnknown,
  telegramStatus,
  userBotToken,
  userWebhookSecret,
} from "../lib/telegram-config";
import { channelEnv, ownerBotEnv, telegramInboundGap } from "../lib/channels";
import { ownerTelegramSecretOk } from "../lib/webhooks/telegram-owner";
import { telegramSecretOk } from "../lib/webhooks/telegram";

const NAMES = [
  "TELEGRAM_USER_BOT_TOKEN",
  "TELEGRAM_USER_WEBHOOK_SECRET",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_WEBHOOK_SECRET",
  "TELEGRAM_OWNER_BOT_TOKEN",
  "TELEGRAM_OWNER_WEBHOOK_SECRET",
  "OWNER_TELEGRAM_CHAT_IDS",
  "SESSION_SECRET",
];
const saved: Record<string, string | undefined> = {};
const TOKEN = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

beforeEach(() => {
  for (const n of NAMES) {
    saved[n] = process.env[n];
    delete process.env[n];
  }
  process.env.SESSION_SECRET = "unit-test-session-secret";
  db.rows.clear();
  db.fail = false;
  resetTelegramConfigCache();
});
afterEach(() => {
  for (const n of NAMES) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
  resetTelegramConfigCache();
});

describe("secret box", () => {
  it("round trips and rejects tampering", () => {
    const stored = encryptSecret("hello-secret");
    expect(stored).not.toContain("hello-secret");
    expect(decryptSecret(stored)).toBe("hello-secret");
    const parts = stored.split(".");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(decryptSecret(parts.join("."))).toBeNull();
    expect(decryptSecret("garbage")).toBeNull();
  });

  it("refuses to encrypt without SESSION_SECRET", () => {
    delete process.env.SESSION_SECRET;
    expect(() => encryptSecret("x")).toThrow(/SESSION_SECRET/);
  });
});

describe("precedence", () => {
  it("uses the legacy env name alone", async () => {
    process.env.TELEGRAM_BOT_TOKEN = "legacy-token";
    process.env.TELEGRAM_WEBHOOK_SECRET = "legacy-secret";
    await loadTelegramConfig();
    expect(userBotToken()).toBe("legacy-token");
    expect(channelEnv().telegram).toBe(true);
    expect(telegramSecretOk("legacy-secret")).toBe(true);
    expect(telegramSecretOk("wrong")).toBe(false);
  });

  it("prefers the new env name over legacy", async () => {
    process.env.TELEGRAM_BOT_TOKEN = "legacy-token";
    process.env.TELEGRAM_USER_BOT_TOKEN = "new-token";
    process.env.TELEGRAM_USER_WEBHOOK_SECRET = "new-secret";
    await loadTelegramConfig();
    expect(userBotToken()).toBe("new-token");
    expect(userWebhookSecret()).toBe("new-secret");
  });

  it("prefers the dashboard value over both env names", async () => {
    process.env.TELEGRAM_BOT_TOKEN = "legacy-token";
    process.env.TELEGRAM_USER_BOT_TOKEN = "new-token";
    await saveTelegramConfig({ bot: "user", token: TOKEN });
    await loadTelegramConfig();
    expect(userBotToken()).toBe(TOKEN);
    expect((await telegramStatus()).user.token_source).toBe("dashboard");
  });

  it("keeps the two bots separate", async () => {
    await saveTelegramConfig({ bot: "owner", token: TOKEN, webhook_secret: "owner-secret_1", owner_chat_ids: "11, -22" });
    await loadTelegramConfig();
    expect(userBotToken()).toBe("");
    expect(ownerWebhookSecret()).toBe("owner-secret_1");
    expect(ownerChatIds()).toEqual(["11", "-22"]);
    expect(ownerBotEnv()).toEqual({ token: true, webhookSecret: true });
  });

  it("owner webhook accepts the saved secret and rejects a wrong one", async () => {
    await saveTelegramConfig({ bot: "owner", token: TOKEN, webhook_secret: "owner-secret_1" });
    await loadTelegramConfig();
    expect(ownerTelegramSecretOk("owner-secret_1")).toBe(true);
    expect(ownerTelegramSecretOk("owner-secret_2")).toBe(false);
    expect(ownerTelegramSecretOk(null)).toBe(false);
  });

  it("falls back to env when the database is unreachable", async () => {
    process.env.TELEGRAM_USER_BOT_TOKEN = "env-token";
    db.fail = true;
    await loadTelegramConfig();
    expect(userBotToken()).toBe("env-token");
  });

  it("names the new env var and the dashboard in the gap message", () => {
    expect(telegramInboundGap()).toMatch(/TELEGRAM_USER_BOT_TOKEN/);
    expect(telegramInboundGap()).toMatch(/dashboard/);
  });
});

describe("save", () => {
  it("stores ciphertext, never plaintext", async () => {
    await saveTelegramConfig({ bot: "user", token: TOKEN, webhook_secret: "abc_DEF-1" });
    const row = db.rows.get("user")!;
    expect(JSON.stringify(row)).not.toContain(TOKEN);
    expect(JSON.stringify(row)).not.toContain("abc_DEF-1");
    expect(decryptSecret(row.token_enc!)).toBe(TOKEN);
  });

  it("keeps omitted fields and clears listed ones", async () => {
    await saveTelegramConfig({ bot: "owner", token: TOKEN, webhook_secret: "s1", owner_chat_ids: "5" });
    await saveTelegramConfig({ bot: "owner", owner_chat_ids: "6" });
    expect(decryptSecret(db.rows.get("owner")!.token_enc!)).toBe(TOKEN);
    expect(db.rows.get("owner")!.owner_chat_ids).toBe("6");
    await saveTelegramConfig({ bot: "owner", clear: ["token", "owner_chat_ids"] });
    expect(db.rows.get("owner")!.token_enc).toBeNull();
    expect(db.rows.get("owner")!.owner_chat_ids).toBeNull();
    expect(db.rows.get("owner")!.webhook_secret_enc).not.toBeNull();
  });

  it("status never contains values", async () => {
    process.env.TELEGRAM_OWNER_WEBHOOK_SECRET = "env-owner-secret";
    await saveTelegramConfig({ bot: "user", token: TOKEN, webhook_secret: "secret-value-1" });
    const text = JSON.stringify(await telegramStatus());
    for (const value of [TOKEN, "secret-value-1", "env-owner-secret"]) expect(text).not.toContain(value);
    const status = await telegramStatus();
    expect(status.user).toMatchObject({ token_set: true, token_source: "dashboard", secret_set: true, secret_source: "dashboard" });
    expect(status.owner).toMatchObject({ token_set: false, secret_set: true, secret_source: "env" });
  });

  it.each([
    [{ bot: "x" }, /bot must be/],
    [{ bot: "user", token: "has space:abc" }, /bot token/],
    [{ bot: "user", token: "nodigits" }, /bot token/],
    [{ bot: "user", webhook_secret: "bad secret!" }, /webhook secret/],
    [{ bot: "user", webhook_secret: "a".repeat(257) }, /webhook secret/],
    [{ bot: "owner", owner_chat_ids: "12,abc" }, /Chat ids/],
    [{ bot: "user", owner_chat_ids: "12" }, /owner bot only/],
    [{ bot: "user", clear: ["nope"] }, /clear must/],
  ])("rejects %j", async (input, message) => {
    await expect(saveTelegramConfig(input)).rejects.toThrow(message);
    expect(db.rows.size).toBe(0);
  });

  it("refuses to save without SESSION_SECRET and writes nothing", async () => {
    delete process.env.SESSION_SECRET;
    await expect(saveTelegramConfig({ bot: "user", token: TOKEN })).rejects.toThrow(/SESSION_SECRET/);
    expect(db.rows.size).toBe(0);
  });
});

describe("fail closed", () => {
  it("customer webhook rejects when the load fails and nothing is cached", async () => {
    db.fail = true;
    await loadTelegramConfig();
    expect(telegramSecretOk(null)).toBe(false);
    expect(telegramSecretOk("anything")).toBe(false);
  });

  it("customer webhook recovers once the database is back", async () => {
    db.fail = true;
    await loadTelegramConfig();
    db.fail = false;
    resetTelegramConfigCache();
    await loadTelegramConfig();
    expect(telegramSecretOk(null)).toBe(true);
  });

  it("keeps the last good copy through a later database failure", async () => {
    await saveTelegramConfig({ bot: "user", webhook_secret: "saved-secret" });
    await loadTelegramConfig();
    db.fail = true;
    const cache = (globalThis as unknown as { __baatkhataTgConfig: { until: number } }).__baatkhataTgConfig;
    cache.until = 0;
    await loadTelegramConfig();
    expect(telegramSecretOk("saved-secret")).toBe(true);
    expect(telegramSecretOk("wrong")).toBe(false);
  });

  it("customer webhook rejects a saved secret that cannot be decrypted, even with an env secret", async () => {
    process.env.TELEGRAM_USER_WEBHOOK_SECRET = "env-secret";
    await saveTelegramConfig({ bot: "user", webhook_secret: "saved-secret" });
    process.env.TELEGRAM_CONFIG_KEY = "a-different-key";
    try {
      await loadTelegramConfig();
      expect(telegramSecretOk(null)).toBe(false);
      expect(telegramSecretOk("env-secret")).toBe(false);
      expect(telegramSecretOk("saved-secret")).toBe(false);
      const status = await telegramStatus();
      expect(status.user).toMatchObject({ secret_set: false, secret_source: "unreadable" });
      expect(JSON.stringify(status)).not.toContain("env-secret");
    } finally {
      delete process.env.TELEGRAM_CONFIG_KEY;
    }
  });

  it("owner token and secret never fall back to env when unreadable", async () => {
    process.env.TELEGRAM_OWNER_WEBHOOK_SECRET = "env-owner";
    await saveTelegramConfig({ bot: "owner", token: TOKEN, webhook_secret: "owner-secret_1" });
    process.env.SESSION_SECRET = "rotated-session-secret";
    await loadTelegramConfig();
    expect(ownerTelegramSecretOk("env-owner")).toBe(false);
    expect((await telegramStatus()).owner).toMatchObject({ token_source: "unreadable", token_set: false });
  });

  it("TELEGRAM_CONFIG_KEY keeps saved values readable after SESSION_SECRET rotates", async () => {
    process.env.TELEGRAM_CONFIG_KEY = "stable-config-key";
    try {
      await saveTelegramConfig({ bot: "user", token: TOKEN });
      process.env.SESSION_SECRET = "rotated-session-secret";
      await loadTelegramConfig();
      expect(userBotToken()).toBe(TOKEN);
    } finally {
      delete process.env.TELEGRAM_CONFIG_KEY;
    }
  });

  it("owner allowlist is unknown, not open, when the load fails", async () => {
    db.fail = true;
    await loadTelegramConfig();
    expect(telegramConfigUnknown()).toBe(true);
    db.fail = false;
    resetTelegramConfigCache();
    await loadTelegramConfig();
    expect(telegramConfigUnknown()).toBe(false);
  });
});
