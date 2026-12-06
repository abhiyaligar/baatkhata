/**
 * Daily brief and owner notes go out through the bot the owner chat id belongs to (shop_channels.telegram_bot),
 * the owner bot unlock links the chat, and /brief, /link and the Health button report plainly. Real Postgres (PGlite).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const assistant = vi.hoisted(() => ({ run: vi.fn() }));
let signedIn = true;

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/owner-assistant", () => ({ runOwnerAssistant: assistant.run }));
vi.mock("../lib/owner-login", () => ({ ownerPinAccepts: async (p: unknown) => p === "correct-horse-9" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));

import { POST as ownerWebhook } from "../app/api/webhooks/telegram-owner/route";
import { POST as sendRoute } from "../app/api/owner/daily-brief/send-now/route";
import { POST as cronRoute } from "../app/api/cron/daily-summary/route";
import { tick, type SchedulerDeps } from "../lib/daily-brief-scheduler";
import { sendDailySummary, summaryChannelGap } from "../lib/daily-summary";
import { getChannel, notifyOwner, saveChannel } from "../lib/owner-ops";
import { resetOwnerTelegramSeen } from "../lib/owner-telegram";
import { resetRateLimits } from "../lib/rate-limit";
import { resetTelegramConfigCache } from "../lib/telegram-config";
import { SHOP_ID, database, sql } from "./helpers/transcript";

const SECRET = "test-secret";
const CHAT = 7001;
const OWNER_TOKEN = "111111:owner-token";
const USER_TOKEN = "222222:user-token";
let updateId = 1;
let calls: Array<{ url: string; body: Record<string, unknown> }> = [];
let telegramOk = true;

const db = {
  query: async (text: string, params?: unknown[]) =>
    (await database()).query(text, params as unknown[]) as Promise<{ rows: Array<Record<string, unknown>> }>,
};
const NOW = new Date("2026-05-11T03:00:00Z");

function ownerPost(text: string) {
  return ownerWebhook(
    new Request("http://localhost/api/webhooks/telegram-owner", {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET },
      body: JSON.stringify({ update_id: updateId++, message: { message_id: 10, chat: { id: CHAT, type: "private" }, text } }),
    }),
  );
}
const sendMessages = () => calls.filter((c) => c.url.endsWith("/sendMessage"));
const replies = () => sendMessages().map((c) => String(c.body.text));
const channelRow = async () => (await sql(`SELECT channel, telegram_chat_id, telegram_bot FROM shop_channels WHERE shop_id = $1`, [SHOP_ID]))[0];

beforeEach(async () => {
  await sql(`DELETE FROM shop_channels WHERE shop_id = $1`, [SHOP_ID]);
  await sql(`DELETE FROM shop_daily_brief_log WHERE shop_id = $1`, [SHOP_ID]);
  await sql(`DELETE FROM owner_telegram_sessions`);
  resetRateLimits();
  resetOwnerTelegramSeen();
  resetTelegramConfigCache();
  signedIn = true;
  telegramOk = true;
  updateId = 1;
  calls = [];
  process.env.TELEGRAM_OWNER_BOT_TOKEN = OWNER_TOKEN;
  process.env.TELEGRAM_OWNER_WEBHOOK_SECRET = SECRET;
  process.env.TELEGRAM_USER_BOT_TOKEN = USER_TOKEN;
  process.env.OWNER_PIN = "x";
  assistant.run.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (!telegramOk) return new Response(JSON.stringify({ ok: false, description: "Forbidden: bot token secret 123456789:AAAAAAAAAAAAAAAAAAAAAAAAA" }), { status: 403 });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of ["TELEGRAM_OWNER_BOT_TOKEN", "TELEGRAM_OWNER_WEBHOOK_SECRET", "TELEGRAM_USER_BOT_TOKEN", "OWNER_PIN"]) delete process.env[name];
});

describe("sending with the bot the chat belongs to", () => {
  it("the scheduler tick sends through the owner bot token when telegram_bot is owner", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot) VALUES ($1, 'telegram', '7001', 'owner')`, [SHOP_ID]);
    const deps: SchedulerDeps = { db, now: () => NOW, shops: async () => [{ shop_id: SHOP_ID, send_time: "08:00" }], gap: summaryChannelGap, send: sendDailySummary, log: () => {} };
    expect(await tick(deps)).toEqual([SHOP_ID]);
    const sent = sendMessages();
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(`https://api.telegram.org/bot${OWNER_TOKEN}/sendMessage`);
    expect(sent[0].body.chat_id).toBe("7001");
  });

  it("old rows (telegram_bot defaults to user) still use the customer bot", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id) VALUES ($1, 'telegram', '7001')`, [SHOP_ID]);
    expect((await channelRow()).telegram_bot).toBe("user");
    await sendDailySummary(SHOP_ID);
    expect(sendMessages()[0].url).toBe(`https://api.telegram.org/bot${USER_TOKEN}/sendMessage`);
  });

  it("notifyOwner uses the owner bot for an owner bot channel", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot) VALUES ($1, 'telegram', '7001', 'owner')`, [SHOP_ID]);
    await sql(`INSERT INTO messages (shop_id, audience, direction, body, blocked, payload) VALUES ($1, 'owner', 'out', 'note body', false, '{}'::jsonb)`, [SHOP_ID]);
    await notifyOwner(SHOP_ID);
    expect(sendMessages()[0].url).toContain(`/bot${OWNER_TOKEN}/`);
  });

  it("the gap message checks the token of the matching bot", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot) VALUES ($1, 'telegram', '7001', 'owner')`, [SHOP_ID]);
    delete process.env.TELEGRAM_OWNER_BOT_TOKEN;
    resetTelegramConfigCache();
    expect(await summaryChannelGap(SHOP_ID)).toMatch(/TELEGRAM_OWNER_BOT_TOKEN/);
    process.env.TELEGRAM_OWNER_BOT_TOKEN = OWNER_TOKEN;
    delete process.env.TELEGRAM_USER_BOT_TOKEN;
    resetTelegramConfigCache();
    expect(await summaryChannelGap(SHOP_ID)).toBeNull();
  });

  it("saveChannel keeps the bot for the same chat and resets it for a new chat", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot) VALUES ($1, 'telegram', '7001', 'owner')`, [SHOP_ID]);
    await saveChannel(SHOP_ID, { channel: "telegram", telegram_chat_id: "7001" });
    expect((await getChannel(SHOP_ID)).telegram_bot).toBe("owner");
    await saveChannel(SHOP_ID, { channel: "telegram", telegram_chat_id: "8002" });
    expect((await getChannel(SHOP_ID)).telegram_bot).toBe("user");
  });

  it("switching to WhatsApp and back keeps the owner-bot link", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot) VALUES ($1, 'telegram', '7001', 'owner')`, [SHOP_ID]);
    await saveChannel(SHOP_ID, { channel: "whatsapp", telegram_chat_id: "" });
    await saveChannel(SHOP_ID, { channel: "telegram", telegram_chat_id: "7001" });
    expect(await channelRow()).toMatchObject({ channel: "telegram", telegram_chat_id: "7001", telegram_bot: "owner" });
  });

  it("the cron route sends through the same owner bot path and still needs auth", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot) VALUES ($1, 'telegram', '7001', 'owner')`, [SHOP_ID]);
    signedIn = false;
    const denied = await cronRoute(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ shop_id: SHOP_ID }) }));
    expect(denied.status).toBe(401);
    signedIn = true;
    const ok = await cronRoute(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ shop_id: SHOP_ID }) }));
    expect(ok.status).toBe(200);
    expect(sendMessages()[0].url).toContain(`/bot${OWNER_TOKEN}/`);
  });
});

describe("owner bot unlock, /brief and /link", () => {
  it("a successful unlock on a shop with no channel links this chat to the owner bot", async () => {
    await ownerPost("correct-horse-9");
    expect(await channelRow()).toMatchObject({ channel: "telegram", telegram_chat_id: String(CHAT), telegram_bot: "owner" });
    expect(replies().at(-1)).toMatch(/daily brief.*arrive in this chat/i);
  });

  it("unlock does not overwrite a channel that is already set up and mentions /link", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot) VALUES ($1, 'telegram', '555', 'user')`, [SHOP_ID]);
    await ownerPost("correct-horse-9");
    expect(await channelRow()).toMatchObject({ telegram_chat_id: "555", telegram_bot: "user" });
    expect(replies().at(-1)).toContain("/link");
  });

  it("unlock does not replace a WhatsApp channel", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel) VALUES ($1, 'whatsapp')`, [SHOP_ID]);
    await ownerPost("correct-horse-9");
    expect((await channelRow()).channel).toBe("whatsapp");
  });

  it("/brief sends the brief through the owner bot and says it was sent", async () => {
    await ownerPost("correct-horse-9");
    calls = [];
    await ownerPost("/brief");
    const urls = sendMessages().map((c) => c.url);
    expect(urls).toHaveLength(2);
    expect(urls.every((u) => u.includes(`/bot${OWNER_TOKEN}/`))).toBe(true);
    expect(replies().at(-1)).toBe("Daily brief sent on Telegram.");
  });

  it("/brief reports a plain failure without provider text or tokens", async () => {
    await ownerPost("correct-horse-9");
    calls = [];
    telegramOk = false;
    await ownerPost("/brief");
    const last = replies().at(-1)!;
    expect(last).toMatch(/not sent/i);
    expect(last).not.toMatch(/AAAA|Forbidden|token/i);
  });

  it("/link asks first, then /link yes moves the brief to this chat", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot) VALUES ($1, 'telegram', '555', 'user')`, [SHOP_ID]);
    await ownerPost("correct-horse-9");
    await ownerPost("/link");
    expect(await channelRow()).toMatchObject({ telegram_chat_id: "555" });
    expect(replies().at(-1)).toContain("/link yes");
    await ownerPost("/link yes");
    expect(await channelRow()).toMatchObject({ channel: "telegram", telegram_chat_id: String(CHAT), telegram_bot: "owner" });
  });

  it("/help lists /brief and /link", async () => {
    await ownerPost("correct-horse-9");
    await ownerPost("/help");
    expect(replies().at(-1)).toMatch(/\/brief[\s\S]*\/link/);
  });
});

describe("Health: Send test brief now", () => {
  const request = (body: unknown) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) });

  it("requires the owner session", async () => {
    signedIn = false;
    expect((await sendRoute(request({ shop_id: SHOP_ID }))).status).toBe(401);
  });

  it("sends and answers with a friendly sentence", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot) VALUES ($1, 'telegram', '7001', 'owner')`, [SHOP_ID]);
    const res = await sendRoute(request({ shop_id: SHOP_ID }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ channel: "telegram" });
  });

  it("answers a failure status with a plain sentence when there is no channel", async () => {
    const res = await sendRoute(request({ shop_id: SHOP_ID }));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(typeof (await res.json()).error).toBe("string");
  });

  it("hides provider errors when Telegram refuses", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot) VALUES ($1, 'telegram', '7001', 'owner')`, [SHOP_ID]);
    telegramOk = false;
    const res = await sendRoute(request({ shop_id: SHOP_ID }));
    // The card shows a fixed sentence for 502; the API body may carry the scrubbed provider text but never the token.
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toMatch(/AAAA|222222|111111/);
  });
});
