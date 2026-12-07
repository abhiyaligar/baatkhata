import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let signedIn = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));
vi.mock("../lib/db", () => ({ getPool: () => ({ query: async () => ({ rows: [] }) }) }));

import { POST } from "../app/api/owner/telegram/connect/route";
import { GET, PUT } from "../app/api/owner/telegram/route";
import { resetTelegramConfigCache } from "../lib/telegram-config";

const TOKEN = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const NAMES = ["TELEGRAM_USER_BOT_TOKEN", "TELEGRAM_USER_WEBHOOK_SECRET", "TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "TELEGRAM_OWNER_BOT_TOKEN", "TELEGRAM_OWNER_WEBHOOK_SECRET", "NEXT_PUBLIC_SITE_URL", "RENDER_EXTERNAL_URL", "SESSION_SECRET"];
const kept: Record<string, string | undefined> = {};
const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
let failMethod: string | null = null;

function post(body: unknown) {
  return new Request("http://x/api/owner/telegram/connect", { method: "POST", body: JSON.stringify(body) });
}

beforeEach(() => {
  signedIn = true;
  calls.length = 0;
  failMethod = null;
  for (const n of NAMES) {
    kept[n] = process.env[n];
    delete process.env[n];
  }
  resetTelegramConfigCache();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const method = url.split("/").pop()!;
    calls.push({ method, payload: JSON.parse(String(init.body)) });
    if (method === failMethod) {
      return new Response(JSON.stringify({ ok: false, description: `Unauthorized ${TOKEN}` }), { status: 401 });
    }
    const result =
      method === "getMe" ? { username: "shop_bot" } : method === "getWebhookInfo" ? { url: "https://baatkhata.onrender.com/x", pending_update_count: 2, last_error_message: "Wrong response" } : true;
    return new Response(JSON.stringify({ ok: true, result }), { status: 200 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const n of NAMES) {
    if (kept[n] === undefined) delete process.env[n];
    else process.env[n] = kept[n];
  }
  resetTelegramConfigCache();
});

describe("owner telegram routes", () => {
  it("return 401 without an owner session", async () => {
    signedIn = false;
    expect((await GET()).status).toBe(401);
    expect((await PUT(post({ bot: "user" }))).status).toBe(401);
    expect((await POST(post({ bot: "user" }))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("GET returns flags only", async () => {
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    const res = await GET();
    const text = await res.text();
    expect(text).not.toContain(TOKEN);
    expect(JSON.parse(text).user).toMatchObject({ token_set: true, token_source: "env" });
  });

  it("PUT rejects a bad body with a plain 400", async () => {
    const res = await PUT(post({ bot: "user", token: "bad" }));
    expect(res.status).toBe(400);
  });
});

describe("connect", () => {
  it("registers the customer bot webhook with the secret", async () => {
    process.env.TELEGRAM_USER_BOT_TOKEN = TOKEN;
    process.env.TELEGRAM_USER_WEBHOOK_SECRET = "sec_1";
    process.env.NEXT_PUBLIC_SITE_URL = "https://shop.example.com/";
    const res = await POST(post({ bot: "user" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      bot_username: "shop_bot",
      webhook_url: "https://baatkhata.onrender.com/x",
      pending_update_count: 2,
      last_error_message: "Telegram: Wrong response",
    });
    expect(calls.map((c) => c.method)).toEqual(["getMe", "setWebhook", "setMyCommands", "getWebhookInfo"]);
    expect((calls[2].payload.commands as Array<{ command: string }>).map((c) => c.command)).toEqual(["new", "login", "logout", "language"]);
    expect(calls[1].payload).toMatchObject({ url: "https://shop.example.com/api/webhooks/telegram", secret_token: "sec_1" });
  });

  it("omits secret_token for the customer bot when none is set, and falls back to the default base", async () => {
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    await POST(post({ bot: "user" }));
    expect(calls[1].payload.url).toBe("https://baatkhata.onrender.com/api/webhooks/telegram");
    expect(calls[1].payload).not.toHaveProperty("secret_token");
  });

  it("still connects the customer bot when setMyCommands fails", async () => {
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    failMethod = "setMyCommands";
    const res = await POST(post({ bot: "user" }));
    expect(res.status).toBe(200);
    expect(calls.map((c) => c.method)).toContain("getWebhookInfo");
  });

  it("registers the owner bot at its own path", async () => {
    process.env.TELEGRAM_OWNER_BOT_TOKEN = TOKEN;
    process.env.TELEGRAM_OWNER_WEBHOOK_SECRET = "own_sec";
    process.env.RENDER_EXTERNAL_URL = "https://render.example.com";
    const res = await POST(post({ bot: "owner" }));
    expect(res.status).toBe(200);
    expect(calls.map((c) => c.method)).toContain("setMyCommands");
    const menu = (calls.find((c) => c.method === "setMyCommands")?.payload.commands as Array<{ command: string }>).map((c) => c.command);
    expect(menu).toEqual(expect.arrayContaining(["low", "po", "profit", "udhaar", "tools", "scheduled", "undo", "brief", "link", "new", "language", "logout", "help"]));
    expect(calls[1].payload).toMatchObject({
      url: "https://render.example.com/api/webhooks/telegram-owner",
      secret_token: "own_sec",
      allowed_updates: ["message", "callback_query"],
    });
  });

  it("owner bot without a secret returns a plain 400 and calls nothing", async () => {
    process.env.TELEGRAM_OWNER_BOT_TOKEN = TOKEN;
    const res = await POST(post({ bot: "owner" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/webhook secret/);
    expect(calls).toHaveLength(0);
  });

  it("missing token returns 400", async () => {
    expect((await POST(post({ bot: "user" }))).status).toBe(400);
  });

  it("provider errors and network errors never leak the token", async () => {
    process.env.TELEGRAM_USER_BOT_TOKEN = TOKEN;
    failMethod = "getMe";
    const res = await POST(post({ bot: "user" }));
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain(TOKEN);

    vi.stubGlobal("fetch", async (url: string) => {
      throw new Error(`connect failed ${url}`);
    });
    const res2 = await POST(post({ bot: "user" }));
    expect(res2.status).toBe(502);
    expect(JSON.stringify(await res2.json())).not.toContain(TOKEN);
  });
});
