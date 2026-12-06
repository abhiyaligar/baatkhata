/**
 * Owner Telegram Confirm/Cancel against real Postgres (PGlite with the real migrations). The in-memory mock in
 * telegram-owner.test.ts cannot catch SQL semantics such as UPDATE ... RETURNING giving the new value.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const assistant = vi.hoisted(() => ({ run: vi.fn() }));

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/owner-assistant", () => ({ runOwnerAssistant: assistant.run }));
vi.mock("../lib/owner-login", () => ({ ownerPinAccepts: async (p: unknown) => p === "correct-horse-9" }));

import { SHOP_ID, sql } from "./helpers/transcript";
import { POST } from "../app/api/webhooks/telegram-owner/route";
import { resetOwnerTelegramSeen } from "../lib/owner-telegram";
import { resetRateLimits } from "../lib/rate-limit";
import { resetTelegramConfigCache } from "../lib/telegram-config";

const SECRET = "test-secret";
const CHAT = 5151;
let updateId = 1000;
let calls: Array<{ method: string; body: Record<string, unknown> }> = [];

const action = {
  id: "p-1",
  tool: "adjust_stock",
  summary: "Set Parle-G stock from 1 to 10",
  args: { sku: "PARLE-G", on_hand: 10, delta: 9 },
  steps: [{ tool: "adjust_stock", summary: "Set Parle-G stock from 1 to 10", args: { sku: "PARLE-G", on_hand: 10, delta: 9 } }],
};

function result(over: Record<string, unknown> = {}) {
  return {
    message: "Done.",
    tool_trace: [],
    pending_action: null,
    activity_lines: [],
    session: { last_sku: null, last_vendor_id: null, last_vendor_name: null },
    recovery: null,
    ...over,
  };
}

function post(update: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/webhooks/telegram-owner", {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET },
      body: JSON.stringify({ update_id: updateId++, ...update }),
    }),
  );
}

const textMsg = (text: string) => ({ message: { message_id: 10, chat: { id: CHAT, type: "private" }, text } });
const tap = (data: string) => ({ callback_query: { id: `cb-${updateId}`, data, message: { message_id: 99, chat: { id: CHAT, type: "private" } } } });
const sentTexts = () => calls.filter((c) => c.method === "sendMessage").map((c) => String(c.body.text));
const callbackTexts = () => calls.filter((c) => c.method === "answerCallbackQuery").map((c) => c.body.text);

async function askForConfirm(): Promise<{ ok: string; no: string }> {
  await post(textMsg("correct-horse-9"));
  assistant.run.mockResolvedValueOnce(result({ message: "Set Parle-G stock from 1 to 10. Please Confirm.", pending_action: action }));
  await post(textMsg("Increase the stock of parle-g to 10"));
  const send = calls.filter((c) => c.method === "sendMessage").at(-1)!;
  const kb = (send.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0];
  return { ok: kb[0].callback_data, no: kb[1].callback_data };
}

beforeEach(async () => {
  await sql(`DELETE FROM owner_telegram_sessions`);
  resetRateLimits();
  resetOwnerTelegramSeen();
  resetTelegramConfigCache();
  calls = [];
  process.env.TELEGRAM_OWNER_BOT_TOKEN = "123456:test-token";
  process.env.TELEGRAM_OWNER_WEBHOOK_SECRET = SECRET;
  process.env.OWNER_PIN = "x";
  assistant.run.mockReset();
  assistant.run.mockResolvedValue(result());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ method: String(url).split("/").pop() as string, body: init?.body ? JSON.parse(String(init.body)) : {} });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.TELEGRAM_OWNER_BOT_TOKEN;
  delete process.env.TELEGRAM_OWNER_WEBHOOK_SECRET;
  delete process.env.OWNER_PIN;
});

describe("owner Telegram Confirm on real Postgres", () => {
  it("stores the pending action for the session's shop", async () => {
    await askForConfirm();
    const rows = await sql(`SELECT shop_id, pending_action FROM owner_telegram_sessions WHERE chat_id = $1`, [String(CHAT)]);
    expect(rows[0].shop_id).toBe(SHOP_ID);
    expect((rows[0].pending_action as { nonce: string }).nonce).toMatch(/^[0-9a-f]{12}$/);
  });

  it("the Confirm button applies the pending action instead of saying it is no longer active", async () => {
    const { ok } = await askForConfirm();
    await post(tap(ok));
    expect(callbackTexts()).not.toContain("That request is no longer active.");
    expect(assistant.run).toHaveBeenCalledTimes(2);
    expect(assistant.run.mock.calls[1][4]).toMatchObject({ confirm_action: expect.objectContaining({ id: "p-1", tool: "adjust_stock" }), cancel_pending: false });
    expect(sentTexts().at(-1)).toBe("Done.");
    const rows = await sql(`SELECT pending_action FROM owner_telegram_sessions WHERE chat_id = $1`, [String(CHAT)]);
    expect(rows[0].pending_action).toBeNull();
  });

  it("a second tap of the same button is answered as no longer active and runs nothing", async () => {
    const { ok } = await askForConfirm();
    await post(tap(ok));
    await post(tap(ok));
    expect(assistant.run).toHaveBeenCalledTimes(2);
    expect(callbackTexts().at(-1)).toBe("That request is no longer active.");
  });

  it("the Cancel button cancels the pending action", async () => {
    const { no } = await askForConfirm();
    assistant.run.mockResolvedValueOnce(result({ message: "Cancelled." }));
    await post(tap(no));
    expect(assistant.run.mock.calls[1][4]).toMatchObject({ confirm_action: null, cancel_pending: true });
  });

  it("a typed confirm applies the pending action", async () => {
    await askForConfirm();
    await post(textMsg("confirm"));
    expect(assistant.run.mock.calls[1][4]).toMatchObject({ confirm_action: expect.objectContaining({ id: "p-1" }), cancel_pending: false });
  });
});
