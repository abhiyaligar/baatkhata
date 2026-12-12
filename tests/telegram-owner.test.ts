import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  chat_id: string;
  shop_id: string;
  expires_at: Date;
  history: unknown;
  session: unknown;
  pending_action: unknown;
};

const store = vi.hoisted(() => ({ rows: new Map<string, Row>() }));
const assistant = vi.hoisted(() => ({ run: vi.fn() }));
const login = vi.hoisted(() => ({ accepts: vi.fn() }));
const voice = vi.hoisted(() => ({ transcribe: vi.fn() }));

vi.mock("../lib/db", () => ({
  getPool: () => ({
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("SELECT shop_id, expires_at")) {
        const row = store.rows.get(String(params[0]));
        return { rows: row ? [row] : [] };
      }
      if (sql.includes("DELETE FROM owner_telegram_sessions")) {
        store.rows.delete(String(params[0]));
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO owner_telegram_sessions")) {
        store.rows.set(String(params[0]), {
          chat_id: String(params[0]),
          shop_id: String(params[1]),
          expires_at: new Date(Date.now() + Number(params[2]) * 1000),
          history: [],
          session: {},
          pending_action: null,
        });
        return { rows: [] };
      }
      if (sql.includes("AS claimed_action")) {
        const row = store.rows.get(String(params[0]));
        const pending = row?.pending_action as { nonce?: string } | null | undefined;
        if (!row || !pending || pending.nonce !== params[1]) return { rows: [] };
        const claimed = row.pending_action;
        row.pending_action = null;
        return { rows: [{ claimed_action: claimed }] };
      }
      if (sql.includes("UPDATE owner_telegram_sessions")) {
        const row = store.rows.get(String(params[0]));
        if (row) {
          row.history = JSON.parse(String(params[1]));
          row.session = JSON.parse(String(params[2]));
          row.pending_action = params[3] ? JSON.parse(String(params[3])) : null;
        }
        return { rows: [] };
      }
      if (sql.includes("owner_pin_hash")) return { rows: [] };
      throw new Error(`unexpected sql: ${sql}`);
    },
  }),
}));
vi.mock("../lib/owner-assistant", () => ({ runOwnerAssistant: assistant.run }));
vi.mock("../lib/owner-login", () => ({ ownerPinAccepts: login.accepts }));
vi.mock("../lib/owner-assistant-voice", () => ({ transcribeOwnerVoiceNote: voice.transcribe }));
vi.mock("../lib/orders", () => ({
  getShop: async () => ({ id: "shop-1", name: "Test Kirana" }),
  SIE_PUBLIC_ERROR: "The shop assistant is unavailable right now. Please try again in a moment.",
}));

import { SieRequestError } from "../lib/sie";
import { resetRateLimits } from "../lib/rate-limit";
import { POST } from "../app/api/webhooks/telegram-owner/route";
import { resetOwnerTelegramSeen } from "../lib/owner-telegram";
import { describeOwnerTelegramUpdate, ownerTelegramSecretOk, splitTelegramText } from "../lib/webhooks/telegram-owner";

const SECRET = "test-secret";
const PASSWORD = "correct-horse-9";
const CHAT = 4242;
let updateId = 1;
let calls: Array<{ method: string; body: Record<string, unknown> }> = [];

function result(over: Record<string, unknown> = {}) {
  return {
    message: "Stock is fine.",
    tool_trace: [],
    pending_action: null,
    activity_lines: [],
    session: { last_sku: "RICE-1", last_vendor_id: null, last_vendor_name: null },
    recovery: null,
    ...over,
  };
}

function post(update: Record<string, unknown>, secret: string | null = SECRET) {
  return POST(
    new Request("http://localhost/api/webhooks/telegram-owner", {
      method: "POST",
      headers: { "content-type": "application/json", ...(secret ? { "x-telegram-bot-api-secret-token": secret } : {}) },
      body: JSON.stringify({ update_id: updateId++, ...update }),
    }),
  );
}

const textMsg = (text: string, messageId = 10) => ({
  message: { message_id: messageId, chat: { id: CHAT, type: "private" }, text },
});

const sentTexts = () => calls.filter((c) => c.method === "sendMessage").map((c) => String(c.body.text));

async function unlock() {
  login.accepts.mockResolvedValueOnce(true);
  await post(textMsg(PASSWORD));
  calls = [];
}

beforeEach(() => {
  store.rows.clear();
  resetRateLimits();
  resetOwnerTelegramSeen();
  calls = [];
  updateId = 1;
  process.env.TELEGRAM_OWNER_BOT_TOKEN = "123456:test-token";
  process.env.TELEGRAM_OWNER_WEBHOOK_SECRET = SECRET;
  process.env.OWNER_PIN = "x";
  login.accepts.mockReset();
  login.accepts.mockImplementation(async (p: unknown) => p === PASSWORD);
  assistant.run.mockReset();
  assistant.run.mockResolvedValue(result());
  voice.transcribe.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = String(url).split("/").pop() as string;
      calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : {} });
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

describe("owner bot webhook gate", () => {
  it("returns 503 without the token", async () => {
    delete process.env.TELEGRAM_OWNER_BOT_TOKEN;
    expect((await post(textMsg("hi"))).status).toBe(503);
  });

  it("returns 403 for a missing, wrong, or unconfigured secret", async () => {
    expect((await post(textMsg("hi"), null)).status).toBe(403);
    expect((await post(textMsg("hi"), "nope")).status).toBe(403);
    delete process.env.TELEGRAM_OWNER_WEBHOOK_SECRET;
    expect((await post(textMsg("hi"))).status).toBe(403);
    expect(ownerTelegramSecretOk(null)).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe("update parsing", () => {
  it("parses text, voice, photo, callback, and ignores groups", () => {
    expect(describeOwnerTelegramUpdate(textMsg("hello"))).toMatchObject({ kind: "message", chatId: "4242", text: "hello", messageId: 10 });
    expect(
      describeOwnerTelegramUpdate({ message: { chat: { id: 1, type: "private" }, voice: { file_id: "v1" } } }),
    ).toMatchObject({ voice: { fileId: "v1", mime: "audio/ogg" } });
    expect(
      describeOwnerTelegramUpdate({
        message: { chat: { id: 1, type: "private" }, caption: "cap", photo: [{ file_id: "a", file_size: 1 }, { file_id: "b", file_size: 9 }] },
      }),
    ).toMatchObject({ photo: { fileId: "b" }, text: "cap" });
    expect(
      describeOwnerTelegramUpdate({ callback_query: { id: "cb", data: "ok:abc", message: { message_id: 5, chat: { id: 1, type: "private" } } } }),
    ).toMatchObject({ kind: "callback", callbackId: "cb", data: "ok:abc", messageId: 5 });
    expect(describeOwnerTelegramUpdate({ message: { chat: { id: 1, type: "group" }, text: "hi" } })).toBeNull();
    expect(describeOwnerTelegramUpdate(null)).toBeNull();
  });

  it("splits long replies under the limit", () => {
    const chunks = splitTelegramText("word ".repeat(2000));
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length <= 4000)).toBe(true);
  });
});

describe("locked chat", () => {
  it("/start asks for the password and never calls the assistant", async () => {
    await post(textMsg("/start"));
    expect(sentTexts()[0]).toMatch(/owner password/i);
    expect(assistant.run).not.toHaveBeenCalled();
  });

  it("wrong password deletes the message, records a hit, and locks out", async () => {
    for (let i = 0; i < 5; i += 1) await post(textMsg("wrong", 20 + i));
    expect(calls.filter((c) => c.method === "deleteMessage")).toHaveLength(5);
    expect(sentTexts().every((t) => /not correct/.test(t))).toBe(true);
    calls = [];
    await post(textMsg("wrong", 30)); // 6th failure trips the lock
    await post(textMsg(PASSWORD, 31)); // even the right password is refused while locked
    expect(sentTexts().at(-1)).toMatch(/Too many wrong attempts/);
    expect(store.rows.size).toBe(0);
    expect(assistant.run).not.toHaveBeenCalled();
  });

  it("another chat's failures do not lock this chat out", async () => {
    for (let i = 0; i < 8; i += 1) {
      await POST(
        new Request("http://localhost/x", {
          method: "POST",
          headers: { "x-telegram-bot-api-secret-token": SECRET },
          body: JSON.stringify({ update_id: 9000 + i, message: { message_id: i + 1, chat: { id: 555, type: "private" }, text: "wrong" } }),
        }),
      );
    }
    calls = [];
    await post(textMsg(PASSWORD, 5));
    expect(store.rows.has(String(CHAT))).toBe(true);
  });

  it("a burst of parallel wrong passwords cannot exceed the attempt limit", async () => {
    await Promise.all(Array.from({ length: 12 }, (_, i) => post(textMsg("wrong", 40 + i))));
    expect(login.accepts.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it("OWNER_TELEGRAM_CHAT_IDS restricts which chats may try the password", async () => {
    process.env.OWNER_TELEGRAM_CHAT_IDS = "111, 222";
    try {
      await post(textMsg(PASSWORD, 8));
      expect(login.accepts).not.toHaveBeenCalled();
      expect(store.rows.size).toBe(0);
      expect(sentTexts().at(-1)).toMatch(/private/i);
      process.env.OWNER_TELEGRAM_CHAT_IDS = `111, ${CHAT}`;
      await post(textMsg(PASSWORD, 9));
      expect(store.rows.has(String(CHAT))).toBe(true);
    } finally {
      delete process.env.OWNER_TELEGRAM_CHAT_IDS;
    }
  });

  it("admits no chat when saved settings cannot be loaded, so the allowlist cannot silently open", async () => {
    const before = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = "unit-test-session-secret";
    // The mock rejects the telegram_bot_config query, which is a load failure.
    const { resetTelegramConfigCache } = await import("../lib/telegram-config");
    resetTelegramConfigCache();
    try {
      await post(textMsg(PASSWORD, 10));
      expect(login.accepts).not.toHaveBeenCalled();
      expect(store.rows.size).toBe(0);
    } finally {
      if (before === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = before;
      resetTelegramConfigCache();
    }
  });

  it("hides the draft marker from the owner but keeps it in stored history", async () => {
    await unlock();
    assistant.run.mockResolvedValueOnce(result({ message: "Pack nalli MRP clear agilla. [draft name=\"Parle-G\"]" }));
    await post(textMsg("hello"));
    expect(sentTexts()[0]).toBe("Pack nalli MRP clear agilla.");
    const history = store.rows.get(String(CHAT))!.history as Array<{ role: string; content: string }>;
    expect(history[history.length - 1]!.content).toContain("[draft name=");
  });

  it("right password creates a session and deletes the message without storing it", async () => {
    await post(textMsg(PASSWORD, 7));
    expect(calls.some((c) => c.method === "deleteMessage" && c.body.message_id === 7)).toBe(true);
    expect(store.rows.has(String(CHAT))).toBe(true);
    expect(sentTexts()[0]).toMatch(/unlocked/i);
    expect(JSON.stringify([...store.rows.values()])).not.toContain(PASSWORD);
    expect(JSON.stringify(calls.filter((c) => c.method === "sendMessage"))).not.toContain(PASSWORD);
  });

  it("voice and photo are not treated as passwords", async () => {
    await post({ message: { message_id: 1, chat: { id: CHAT, type: "private" }, voice: { file_id: "v" } } });
    expect(login.accepts).not.toHaveBeenCalled();
    expect(sentTexts()[0]).toMatch(/locked/i);
  });
});

describe("unlocked chat", () => {
  it("passes stored history and session to the assistant and persists the turn", async () => {
    await unlock();
    await post(textMsg("stock of rice?"));
    expect(assistant.run).toHaveBeenCalledWith("shop-1", [], "stock of rice?", null, expect.objectContaining({ session: expect.any(Object) }));
    expect(sentTexts()[0]).toContain("Stock is fine.");
    await post(textMsg("and dal?"));
    const history = assistant.run.mock.calls[1][1];
    expect(history).toEqual([
      { role: "user", content: "stock of rice?" },
      { role: "assistant", content: "Stock is fine." },
    ]);
    expect(assistant.run.mock.calls[1][4].session.last_sku).toBe("RICE-1");
    expect(JSON.stringify([...store.rows.values()])).not.toContain(PASSWORD);
  });

  it("transcribes voice notes before calling the assistant", async () => {
    await unlock();
    voice.transcribe.mockResolvedValue({ transcript: "rice kitna hai" });
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push({ method: u.split("/").pop() as string, body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (u.endsWith("/getFile")) return new Response(JSON.stringify({ ok: true, result: { file_path: "voice/a.oga" } }));
      if (u.includes("/file/bot")) return new Response(new Uint8Array([1, 2, 3]));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }));
    });
    await post({ message: { message_id: 3, chat: { id: CHAT, type: "private" }, voice: { file_id: "v1" } } });
    expect(assistant.run.mock.calls[0][2]).toBe("rice kitna hai");
  });

  it("sends a photo to the assistant as a data URL", async () => {
    await unlock();
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push({ method: u.split("/").pop() as string, body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (u.endsWith("/getFile")) return new Response(JSON.stringify({ ok: true, result: { file_path: "photos/a.jpg" } }));
      if (u.includes("/file/bot")) return new Response(new Uint8Array([1, 2, 3]));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }));
    });
    await post({ message: { message_id: 3, chat: { id: CHAT, type: "private" }, photo: [{ file_id: "p", file_size: 5 }] } });
    expect(String(assistant.run.mock.calls[0][3])).toMatch(/^data:image\/jpeg;base64,/);
  });

  it("/expense sends the details to the assistant and asks for Confirm before saving", async () => {
    await unlock();
    const action = { id: "e1", tool: "add_expense", summary: "Record a ₹50.00 tea and snacks expense", args: { amount_paise: 5000 }, steps: [{ tool: "add_expense", summary: "x", args: { amount_paise: 5000 } }] };
    assistant.run.mockResolvedValueOnce(result({ message: "Save ₹50 for tea?", pending_action: action }));
    await post(textMsg("/expense 50 tea"));
    expect(assistant.run.mock.calls[0][2]).toBe("Record this counter expense: 50 tea");
    expect(store.rows.get(String(CHAT))!.pending_action).toBeTruthy();
    const send = calls.filter((c) => c.method === "sendMessage").at(-1)!;
    expect((send.body.reply_markup as { inline_keyboard: unknown[][] }).inline_keyboard[0]).toHaveLength(2);
    // Confirm marks the saved expense as coming from Telegram.
    assistant.run.mockResolvedValueOnce(result({ message: "Saved." }));
    const okData = ((send.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0][0]).callback_data;
    await post({ callback_query: { id: "cb9", data: okData, message: { message_id: 99, chat: { id: CHAT, type: "private" } } } });
    const confirmed = assistant.run.mock.calls[1][4].confirm_action;
    expect(confirmed.steps[0].args.source).toBe("telegram");
  });

  it("/expense with no details explains how to use it and calls nothing", async () => {
    await unlock();
    await post(textMsg("/expense"));
    expect(assistant.run).not.toHaveBeenCalled();
    expect(sentTexts()[0]).toContain("/expense 50 tea");
  });

  it("/buy sends the details to the assistant and marks the confirmed purchase as Telegram", async () => {
    await unlock();
    const step = { tool: "record_counter_purchase", summary: "x", args: { payment: "credit" } };
    const action = { id: "b1", tool: "record_counter_purchase", summary: "Record a counter purchase from Sharma", args: step.args, steps: [step] };
    assistant.run.mockResolvedValueOnce(result({ message: "Save this purchase?", pending_action: action }));
    await post(textMsg("/buy 10 atta 230 from Sharma, credit"));
    expect(assistant.run.mock.calls[0][2]).toBe("Record this counter purchase: 10 atta 230 from Sharma, credit");
    const send = calls.filter((c) => c.method === "sendMessage").at(-1)!;
    assistant.run.mockResolvedValueOnce(result({ message: "Saved." }));
    const okData = ((send.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0][0]).callback_data;
    await post({ callback_query: { id: "cb10", data: okData, message: { message_id: 98, chat: { id: CHAT, type: "private" } } } });
    expect(assistant.run.mock.calls[1][4].confirm_action.steps[0].args.source).toBe("telegram");
  });

  it("/buy with no details explains how to use it and calls nothing", async () => {
    await unlock();
    await post(textMsg("/buy"));
    expect(assistant.run).not.toHaveBeenCalled();
    expect(sentTexts()[0]).toContain("/buy 10 atta 230");
  });

  it("shows Confirm and Cancel for a pending action and confirms via callback", async () => {
    await unlock();
    const action = { id: "a1", tool: "adjust_stock", summary: "Add 5 rice", args: {}, steps: [] };
    assistant.run.mockResolvedValueOnce(result({ message: "Add 5 rice?", pending_action: action }));
    await post(textMsg("add 5 rice"));
    const send = calls.filter((c) => c.method === "sendMessage").at(-1)!;
    const keyboard = (send.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0];
    expect(keyboard).toHaveLength(2);
    const [okData, noData] = keyboard.map((b) => b.callback_data);
    expect(store.rows.get(String(CHAT))!.pending_action).toBeTruthy();

    assistant.run.mockResolvedValueOnce(result({ message: "Done." }));
    const cb = (data: string) => ({ callback_query: { id: "cb1", data, message: { message_id: 99, chat: { id: CHAT, type: "private" } } } });
    await post(cb("ok:ffffffffffff")); // stale or foreign nonce
    expect(assistant.run).toHaveBeenCalledTimes(1);
    await post(cb(okData));
    expect(assistant.run.mock.calls[1][4]).toMatchObject({ confirm_action: expect.objectContaining({ id: "a1" }), cancel_pending: false });
    expect(sentTexts().at(-1)).toBe("Done.");
    // second tap of the same button is stale now
    await post(cb(okData));
    expect(assistant.run).toHaveBeenCalledTimes(2);
    expect(noData).toMatch(/^no:/);
  });

  describe("typed confirm and cancel", () => {
    const parleAction = {
      id: "p-1",
      tool: "adjust_stock",
      summary: "Set Parle-G stock from 1 to 10",
      args: { sku: "PARLE-G", on_hand: 10, delta: 9 },
      steps: [{ tool: "adjust_stock", summary: "Set Parle-G stock from 1 to 10", args: { sku: "PARLE-G", on_hand: 10, delta: 9 } }],
    };
    const ask = async () => {
      await unlock();
      assistant.run.mockResolvedValueOnce(result({ message: "Set Parle-G stock from 1 to 10. Please Confirm.", pending_action: parleAction }));
      await post(textMsg("Increase the stock of parle-g to 10"));
    };

    it("the pending reply carries Confirm and Cancel buttons and the button confirms the real action shape", async () => {
      await ask();
      const send = calls.filter((c) => c.method === "sendMessage").at(-1)!;
      const kb = (send.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0];
      assistant.run.mockResolvedValueOnce(result({ message: "Done." }));
      await post({ callback_query: { id: "cb1", data: kb[0].callback_data, message: { message_id: 99, chat: { id: CHAT, type: "private" } } } });
      const opts = assistant.run.mock.calls[1][4] as { confirm_action: { tool: string; steps: unknown[] } };
      expect(opts.confirm_action.tool).toBe("adjust_stock");
      expect(opts.confirm_action.steps).toHaveLength(1);
      expect(sentTexts().at(-1)).toBe("Done.");
    });

    it.each(["confirm", "Confirm.", "yes", "haan", "ok", "Theek hai"])("typed %s confirms the pending action", async (word) => {
      await ask();
      assistant.run.mockResolvedValueOnce(result({ message: "Done." }));
      await post(textMsg(word));
      expect(assistant.run).toHaveBeenCalledTimes(2);
      expect(assistant.run.mock.calls[1][4]).toMatchObject({ confirm_action: expect.objectContaining({ id: "p-1" }), cancel_pending: false });
      expect(sentTexts().at(-1)).toBe("Done.");
      expect(store.rows.get(String(CHAT))!.pending_action).toBeNull();
    });

    it.each(["cancel", "no", "nahi"])("typed %s cancels the pending action", async (word) => {
      await ask();
      assistant.run.mockResolvedValueOnce(result({ message: "Cancelled." }));
      await post(textMsg(word));
      expect(assistant.run.mock.calls[1][4]).toMatchObject({ confirm_action: null, cancel_pending: true });
    });

    it("a spoken confirm applies the pending action", async () => {
      await ask();
      (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string, init?: RequestInit) => {
        const u = String(url);
        calls.push({ method: u.split("/").pop() as string, body: init?.body ? JSON.parse(String(init.body)) : {} });
        if (u.endsWith("/getFile")) return new Response(JSON.stringify({ ok: true, result: { file_path: "voice/a.ogg" } }));
        if (u.includes("/file/bot")) return new Response(new Uint8Array([1, 2, 3]));
        return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }));
      });
      voice.transcribe.mockResolvedValueOnce({ transcript: "confirm" });
      assistant.run.mockResolvedValueOnce(result({ message: "Done." }));
      await post({ message: { message_id: 4, chat: { id: CHAT, type: "private" }, voice: { file_id: "v1" } } });
      expect(assistant.run.mock.calls[1][4]).toMatchObject({ confirm_action: expect.objectContaining({ id: "p-1" }) });
    });

    it("typed confirm with nothing pending goes to the assistant as plain text", async () => {
      await unlock();
      assistant.run.mockResolvedValueOnce(result({ message: "Nothing to confirm." }));
      await post(textMsg("confirm"));
      expect(assistant.run.mock.calls[0][4]).not.toHaveProperty("confirm_action");
    });

    it("a longer sentence is a new request, not a confirmation", async () => {
      await ask();
      assistant.run.mockResolvedValueOnce(result({ message: "ok" }));
      await post(textMsg("yes but make it 12 instead"));
      expect(assistant.run.mock.calls[1][4]).not.toHaveProperty("confirm_action");
    });
  });

  it("cancel callback passes cancel_pending", async () => {
    await unlock();
    const action = { id: "a1", tool: "adjust_stock", summary: "Add 5 rice", args: {}, steps: [] };
    assistant.run.mockResolvedValueOnce(result({ pending_action: action }));
    await post(textMsg("add 5 rice"));
    const send = calls.filter((c) => c.method === "sendMessage").at(-1)!;
    const no = (send.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0][1].callback_data;
    await post({ callback_query: { id: "c", data: no, message: { message_id: 99, chat: { id: CHAT, type: "private" } } } });
    expect(assistant.run.mock.calls[1][4]).toMatchObject({ confirm_action: null, cancel_pending: true });
  });

  it("a double tap on Confirm runs the action once", async () => {
    await unlock();
    const action = { id: "a1", tool: "adjust_stock", summary: "Add 5 rice", args: {}, steps: [] };
    assistant.run.mockResolvedValueOnce(result({ message: "Add 5 rice?", pending_action: action }));
    await post(textMsg("add 5 rice"));
    const send = calls.filter((c) => c.method === "sendMessage").at(-1)!;
    const ok = (send.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0][0].callback_data;
    assistant.run.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return result({ message: "Done." });
    });
    const cb = (id: string) => post({ callback_query: { id, data: ok, message: { message_id: 99, chat: { id: CHAT, type: "private" } } } });
    await Promise.all([cb("c1"), cb("c2")]);
    expect(assistant.run).toHaveBeenCalledTimes(2); // the pending request plus exactly one confirm
  });

  it("does not claim nothing changed when the reply fails after a confirmed write", async () => {
    await unlock();
    const action = { id: "a1", tool: "adjust_stock", summary: "Add 5 rice", args: {}, steps: [] };
    assistant.run.mockResolvedValueOnce(result({ message: "Add 5 rice?", pending_action: action }));
    await post(textMsg("add 5 rice"));
    const send = calls.filter((c) => c.method === "sendMessage").at(-1)!;
    const ok = (send.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0][0].callback_data;
    assistant.run.mockResolvedValueOnce(result({ message: "Done." }));
    let sends = 0;
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string, init?: RequestInit) => {
      const method = String(url).split("/").pop() as string;
      calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (method === "sendMessage" && (sends += 1) === 1) return new Response("{}", { status: 500 });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), { status: 200 });
    });
    await post({ callback_query: { id: "c", data: ok, message: { message_id: 99, chat: { id: CHAT, type: "private" } } } });
    expect(sentTexts().join("\n")).not.toMatch(/Nothing was changed/);
    expect(sentTexts().at(-1)).toMatch(/check the latest state/i);
  });

  it("an unexpected failure during a confirm says the result is unknown", async () => {
    await unlock();
    const action = { id: "a1", tool: "adjust_stock", summary: "Add 5 rice", args: {}, steps: [] };
    assistant.run.mockResolvedValueOnce(result({ message: "Add 5 rice?", pending_action: action }));
    await post(textMsg("add 5 rice"));
    const send = calls.filter((c) => c.method === "sendMessage").at(-1)!;
    const ok = (send.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0][0].callback_data;
    assistant.run.mockRejectedValueOnce(new Error("socket hang up"));
    await post({ callback_query: { id: "c", data: ok, message: { message_id: 99, chat: { id: CHAT, type: "private" } } } });
    expect(sentTexts().at(-1)).toMatch(/may or may not/);
    expect(sentTexts().at(-1)).not.toMatch(/Nothing was changed/);
  });

  it("callback from a locked chat is rejected", async () => {
    await post({ callback_query: { id: "c", data: "ok:aaaaaaaaaaaa", message: { message_id: 1, chat: { id: CHAT, type: "private" } } } });
    expect(assistant.run).not.toHaveBeenCalled();
    expect(calls.some((c) => c.method === "answerCallbackQuery")).toBe(true);
  });

  it("/new clears history and /logout removes the session", async () => {
    await unlock();
    await post(textMsg("hello"));
    await post(textMsg("/new"));
    await post(textMsg("again"));
    expect(assistant.run.mock.calls[1][1]).toEqual([]);
    await post(textMsg("/logout"));
    expect(store.rows.size).toBe(0);
    await post(textMsg("question"));
    expect(assistant.run).toHaveBeenCalledTimes(2);
  });

  it("an expired session goes back to the password prompt", async () => {
    await unlock();
    store.rows.get(String(CHAT))!.expires_at = new Date(Date.now() - 1000);
    await post(textMsg("/start"));
    expect(sentTexts()[0]).toMatch(/owner password/i);
    expect(store.rows.size).toBe(0);
    await post(textMsg("stock?"));
    expect(assistant.run).not.toHaveBeenCalled();
  });

  it("never forwards raw SIE or unexpected error text", async () => {
    await unlock();
    assistant.run.mockRejectedValueOnce(new SieRequestError("model foo/bar-7b returned 500 key=sk-secret", 500));
    const res = await post(textMsg("hi"));
    expect(res.status).toBe(200);
    expect(sentTexts().at(-1)).toBe("The shop assistant is unavailable right now. Please try again in a moment.");
    assistant.run.mockRejectedValueOnce(new Error("connection to postgres://user:pw@host failed"));
    await post(textMsg("again"));
    expect(sentTexts().at(-1)).not.toMatch(/postgres|pw@/);
    expect(JSON.stringify(calls)).not.toContain("sk-secret");
  });

  it("ignores a duplicate update_id", async () => {
    await unlock();
    const body = { update_id: 777, ...textMsg("hi") };
    for (let i = 0; i < 2; i += 1) {
      await POST(
        new Request("http://localhost/x", {
          method: "POST",
          headers: { "x-telegram-bot-api-secret-token": SECRET },
          body: JSON.stringify(body),
        }),
      );
    }
    expect(assistant.run).toHaveBeenCalledTimes(1);
  });
});
