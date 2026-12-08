import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { chat_id: string; shop_id: string; expires_at: Date; history: unknown; session: unknown; pending_action: unknown };

const store = vi.hoisted(() => ({ rows: new Map<string, Row>() }));
const assistant = vi.hoisted(() => ({ run: vi.fn() }));
const login = vi.hoisted(() => ({ accepts: vi.fn() }));
const imp = vi.hoisted(() => ({ plan: vi.fn(), apply: vi.fn() }));
const gen = vi.hoisted(() => ({ generate: vi.fn(), verify: vi.fn() }));
const lang = vi.hoisted(() => ({ state: { language: "hinglish", locked: false } as { language: string; locked: boolean } }));
const prod = vi.hoisted(() => ({ undo: vi.fn(), preview: vi.fn() }));
const brief = vi.hoisted(() => ({ settings: vi.fn(), last: vi.fn() }));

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
      if (sql.includes("FROM shop_channels")) return { rows: [{ channel: "telegram", telegram_chat_id: "4242", telegram_bot: "owner" }] };
      if (sql.includes("INSERT INTO shop_channels")) return { rows: [] };
      if (sql.includes("owner_pin_hash")) return { rows: [] };
      throw new Error(`unexpected sql: ${sql}`);
    },
  }),
}));
vi.mock("../lib/owner-assistant", () => ({ runOwnerAssistant: assistant.run }));
vi.mock("../lib/owner-login", () => ({ ownerPinAccepts: login.accepts }));
vi.mock("../lib/owner-assistant-voice", () => ({ transcribeOwnerVoiceNote: vi.fn() }));
vi.mock("../lib/orders", () => ({
  getShop: async () => ({ id: "shop-1", name: "Test Kirana" }),
  SIE_PUBLIC_ERROR: "The shop assistant is unavailable right now. Please try again in a moment.",
}));
vi.mock("../lib/chat-language-store", () => ({ loadOwnerLanguageState: async () => lang.state }));
vi.mock("../lib/daily-brief-settings", () => ({ getBriefSettings: brief.settings, getLastBriefSend: brief.last }));
vi.mock("../lib/connectors/product-import", () => ({ planProductImport: imp.plan, applyProductPlan: imp.apply }));
vi.mock("../lib/products", () => ({ undoLastCatalogueChange: prod.undo, previewUndoLastCatalogueChange: prod.preview }));
vi.mock("../lib/connectors/generate", () => ({ generate: gen.generate, verifyDownloadToken: gen.verify }));

import { resetRateLimits } from "../lib/rate-limit";
import { POST } from "../app/api/webhooks/telegram-owner/route";
import { resetOwnerTelegramSeen } from "../lib/owner-telegram";
import { describeOwnerTelegramUpdate } from "../lib/webhooks/telegram-owner";
import { OWNER_BOT_COMMANDS } from "../lib/telegram-connect";
import { OWNER_AI_DEFAULT_FAVORITES } from "../lib/owner-ai-favorites";

const SECRET = "test-secret";
const PASSWORD = "correct-horse-9";
const CHAT = 4242;
let updateId = 1;
type Call = { method: string; body: Record<string, unknown>; form?: FormData };
let calls: Call[] = [];
let failMethods = new Set<string>();
let fileBytes = Buffer.from("sku,name,price\nA-1,Atta,50\n");
let getFileCount = 0;

function result(over: Record<string, unknown> = {}) {
  return { message: "Stock is fine.", tool_trace: [], pending_action: null, activity_lines: [], session: { last_sku: null, last_vendor_id: null, last_vendor_name: null }, recovery: null, ...over };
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
const docMsg = (name: string, mime: string, size?: number, caption?: string) => ({
  message: { message_id: 11, chat: { id: CHAT, type: "private" }, caption, document: { file_id: "doc-1", file_name: name, mime_type: mime, file_size: size } },
});
const sentTexts = () => calls.filter((c) => c.method === "sendMessage").map((c) => String(c.body.text));
const lastKeyboard = () => {
  const withKb = calls.filter((c) => c.method === "sendMessage" && c.body.reply_markup);
  const kb = withKb[withKb.length - 1]?.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> };
  return { ok: kb.inline_keyboard[0][0].callback_data, no: kb.inline_keyboard[0][1].callback_data };
};
const tap = (data: string) => post({ callback_query: { id: "cb1", data, message: { message_id: 99, chat: { id: CHAT, type: "private" } } } });

function plan(over: Record<string, unknown> = {}) {
  return {
    mapping: {},
    unmapped_required: [],
    adds: [{ row: 2, item: { sku: "A-1", name: "Atta", price_paise: 5000 }, cost_paise: null }],
    updates: [{ row: 3, sku: "B-2", changes: {}, changed: ["price"] }],
    unchanged: 4,
    errors: [],
    total_rows: 6,
    ...over,
  };
}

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
  failMethods = new Set();
  updateId = 1;
  getFileCount = 0;
  fileBytes = Buffer.from("sku,name,price\nA-1,Atta,50\n");
  lang.state = { language: "hinglish", locked: false };
  process.env.TELEGRAM_OWNER_BOT_TOKEN = "123456:test-token";
  process.env.TELEGRAM_OWNER_WEBHOOK_SECRET = SECRET;
  process.env.OWNER_PIN = "x";
  login.accepts.mockReset();
  login.accepts.mockImplementation(async (p: unknown) => p === PASSWORD);
  assistant.run.mockReset();
  assistant.run.mockResolvedValue(result());
  imp.plan.mockReset();
  imp.plan.mockResolvedValue(plan());
  imp.apply.mockReset();
  imp.apply.mockResolvedValue({ added: 1, updated: 1, failed: [] });
  gen.generate.mockReset();
  prod.undo.mockReset();
  prod.preview.mockReset();
  prod.preview.mockResolvedValue({ action_id: "act-1", summary: "Undo on Parle-G (BISCUIT): price ₹12.00 → ₹10.00" });
  prod.undo.mockResolvedValue({ summary: "Deactivated A-1" });
  gen.verify.mockReset();
  brief.settings.mockReset();
  brief.settings.mockResolvedValue({ enabled: true, send_time: "08:00" });
  brief.last.mockReset();
  brief.last.mockResolvedValue({ brief_day: "2026-12-12", status: "sent", channel: "telegram", error: null, sent_at: null });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = u.split("/").pop() as string;
      if (u.includes("/file/bot")) return new Response(fileBytes, { status: 200 });
      const isForm = init?.body instanceof FormData;
      calls.push({ method, body: !isForm && init?.body ? JSON.parse(String(init.body)) : {}, form: isForm ? (init!.body as FormData) : undefined });
      if (failMethods.has(method)) return new Response(JSON.stringify({ ok: false }), { status: 400 });
      if (method === "getFile") {
        getFileCount += 1;
        return new Response(JSON.stringify({ ok: true, result: { file_path: "docs/f.csv" } }), { status: 200 });
      }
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

describe("export files as documents", () => {
  const token = "abc.def";
  const message = `The stock Excel file is ready: 3 rows.\n/api/owner/connectors/download?token=${token}\nThe link works for 10 minutes.`;

  it("sends the generated file with sendDocument and drops the link", async () => {
    await unlock();
    gen.verify.mockReturnValue({ kind: "export", shop_id: "shop-1" });
    gen.generate.mockResolvedValue({ filename: "baatkhata-stock.xlsx", contentType: "x", body: Buffer.from("xlsx-bytes") });
    assistant.run.mockResolvedValue(result({ message }));
    await post(textMsg("stock ka Excel bhejo"));
    const doc = calls.find((c) => c.method === "sendDocument");
    expect(doc).toBeTruthy();
    expect((doc!.form!.get("document") as File).name).toBe("baatkhata-stock.xlsx");
    expect(doc!.form!.get("chat_id")).toBe(String(CHAT));
    expect(sentTexts().join("\n")).not.toContain("token=");
  });

  it("a link-only reply sends the file and a short caption, never an empty message", async () => {
    await unlock();
    gen.verify.mockReturnValue({ kind: "export", shop_id: "shop-1" });
    gen.generate.mockResolvedValue({ filename: "a.csv", contentType: "x", body: Buffer.from("a,b") });
    assistant.run.mockResolvedValue(result({ message: `/api/owner/connectors/download?token=${token}` }));
    await post(textMsg("csv"));
    expect(calls.some((c) => c.method === "sendDocument")).toBe(true);
    const texts = sentTexts();
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.every((t) => t.trim().length > 0)).toBe(true);
    expect(texts.join("\n")).toMatch(/file/i);
  });

  it("falls back to a full link when sendDocument fails", async () => {
    await unlock();
    gen.verify.mockReturnValue({ kind: "export", shop_id: "shop-1" });
    gen.generate.mockResolvedValue({ filename: "a.csv", contentType: "x", body: "a,b" });
    failMethods.add("sendDocument");
    assistant.run.mockResolvedValue(result({ message }));
    await post(textMsg("sales csv"));
    expect(sentTexts().join("\n")).toMatch(/https:\/\/[^\s]+\/api\/owner\/connectors\/download\?token=abc\.def/);
  });

  it("never generates a file for another shop's token", async () => {
    await unlock();
    gen.verify.mockReturnValue({ kind: "export", shop_id: "other-shop" });
    assistant.run.mockResolvedValue(result({ message }));
    await post(textMsg("stock excel"));
    expect(gen.generate).not.toHaveBeenCalled();
    expect(calls.some((c) => c.method === "sendDocument")).toBe(false);
  });

  it("falls back to the link when the file is over 50 MB", async () => {
    await unlock();
    gen.verify.mockReturnValue({ kind: "export", shop_id: "shop-1" });
    gen.generate.mockResolvedValue({ filename: "big.csv", contentType: "x", body: { length: 51 * 1024 * 1024 } as unknown as Buffer });
    assistant.run.mockResolvedValue(result({ message }));
    await post(textMsg("big export"));
    expect(calls.some((c) => c.method === "sendDocument")).toBe(false);
    expect(sentTexts().join("\n")).toContain("token=abc.def");
  });
});

describe("product file import", () => {
  it("parses a document update", () => {
    expect(describeOwnerTelegramUpdate(docMsg("p.csv", "text/csv", 12))).toMatchObject({ document: { fileId: "doc-1", name: "p.csv", size: 12 } });
  });

  it("shows a preview with Confirm and does not write until Confirm", async () => {
    await unlock();
    await post(docMsg("products.csv", "text/csv", 100));
    expect(imp.plan).toHaveBeenCalledTimes(1);
    expect(imp.apply).not.toHaveBeenCalled();
    const text = sentTexts().join("\n");
    expect(text).toContain("products.csv");
    expect(text).toContain("Atta");
    const kb = lastKeyboard();
    await tap(kb.ok);
    expect(imp.apply).toHaveBeenCalledTimes(1);
    expect(sentTexts().join("\n")).toMatch(/Import done: 1 added, 1 updated/);
  });

  it("Cancel writes nothing", async () => {
    await unlock();
    await post(docMsg("products.csv", "text/csv", 100));
    await tap(lastKeyboard().no);
    expect(imp.apply).not.toHaveBeenCalled();
    expect(sentTexts().join("\n")).toMatch(/cancel/i);
  });

  it("a typed confirm applies the import", async () => {
    await unlock();
    await post(docMsg("products.csv", "text/csv", 100));
    await post(textMsg("yes"));
    expect(imp.apply).toHaveBeenCalledTimes(1);
  });

  it("does not write when the plan changed since the preview", async () => {
    await unlock();
    await post(docMsg("products.csv", "text/csv", 100));
    imp.plan.mockResolvedValue(plan({ adds: [] }));
    await tap(lastKeyboard().ok);
    expect(imp.apply).not.toHaveBeenCalled();
    expect(sentTexts().join("\n")).toMatch(/changed since the preview/);
  });

  it("does not write when counts match but the rows differ", async () => {
    await unlock();
    await post(docMsg("products.csv", "text/csv", 100));
    imp.plan.mockResolvedValue(plan({ updates: [{ row: 3, sku: "C-3", changes: {}, changed: ["price"] }] }));
    await tap(lastKeyboard().ok);
    expect(imp.apply).not.toHaveBeenCalled();
    expect(sentTexts().join("\n")).toMatch(/changed since the preview/);
  });

  it("a second tap on Confirm runs the import once", async () => {
    await unlock();
    await post(docMsg("products.csv", "text/csv", 100));
    const kb = lastKeyboard();
    await tap(kb.ok);
    await tap(kb.ok);
    expect(imp.apply).toHaveBeenCalledTimes(1);
  });

  it("rejects a PDF with a friendly message and no download", async () => {
    await unlock();
    await post(docMsg("bill.pdf", "application/pdf", 100));
    expect(sentTexts().join("\n")).toMatch(/\.csv and \.xlsx/);
    expect(getFileCount).toBe(0);
    expect(imp.plan).not.toHaveBeenCalled();
  });

  it("rejects an oversize file before downloading, and one that is oversize after download", async () => {
    await unlock();
    await post(docMsg("big.csv", "text/csv", 30 * 1024 * 1024));
    expect(getFileCount).toBe(0);
    expect(sentTexts().join("\n")).toMatch(/too big/);
    calls = [];
    fileBytes = Buffer.alloc(6 * 1024 * 1024, "a");
    await post(docMsg("liar.csv", "text/csv", 100));
    expect(getFileCount).toBe(1);
    expect(imp.plan).not.toHaveBeenCalled();
    expect(sentTexts().join("\n")).toMatch(/too big/);
  });

  it("replies in the /language lock", async () => {
    lang.state = { language: "hinglish", locked: true };
    await unlock();
    await post(docMsg("bill.pdf", "application/pdf", 100));
    expect(sentTexts().join("\n")).toMatch(/Main sirf \.csv aur \.xlsx/);
    calls = [];
    lang.state = { language: "hi", locked: true };
    await post(docMsg("bill.pdf", "application/pdf", 100));
    expect(sentTexts().join("\n")).toMatch(/मैं सिर्फ/);
  });

  it("asks for missing columns without writing", async () => {
    await unlock();
    imp.plan.mockResolvedValue(plan({ unmapped_required: ["price"] }));
    await post(docMsg("p.csv", "text/csv", 100));
    expect(sentTexts().join("\n")).toContain("price");
    expect(calls.some((c) => c.method === "sendMessage" && c.body.reply_markup)).toBe(false);
  });
});

describe("live progress", () => {
  it("sends one status message, edits it, and deletes it before the reply", async () => {
    await unlock();
    assistant.run.mockImplementation(async (_s: string, _h: unknown, _t: string, _i: unknown, opts: { onStatus: (e: unknown) => void }) => {
      opts.onStatus({ text: "SIE · Model is thinking…", model: "m", stage: "thinking" });
      opts.onStatus({ text: "SIE · Model is checking sales…", model: "m", stage: "tools" });
      return result({ message: "Sales are up." });
    });
    await post(textMsg("sales?"));
    const methods = calls.map((c) => c.method).filter((m) => ["sendMessage", "editMessageText", "deleteMessage"].includes(m));
    expect(methods).toEqual(["sendMessage", "editMessageText", "deleteMessage", "sendMessage"]);
    expect(calls.find((c) => c.method === "editMessageText")!.body.text).toBe("SIE · Model is checking sales…");
    expect(sentTexts()[1]).toBe("Sales are up.");
  });

  it("still delivers the reply when editing and deleting fail", async () => {
    await unlock();
    failMethods.add("editMessageText");
    failMethods.add("deleteMessage");
    assistant.run.mockImplementation(async (_s: string, _h: unknown, _t: string, _i: unknown, opts: { onStatus: (e: unknown) => void }) => {
      opts.onStatus({ text: "a", model: "m", stage: "thinking" });
      opts.onStatus({ text: "b", model: "m", stage: "tools" });
      return result({ message: "Done here." });
    });
    await post(textMsg("anything"));
    expect(sentTexts()).toContain("Done here.");
  });

  it("sends no status message when no progress event fires", async () => {
    await unlock();
    await post(textMsg("hello"));
    expect(calls.some((c) => c.method === "editMessageText" || c.method === "deleteMessage")).toBe(false);
  });
});

describe("chip commands", () => {
  const fav = (id: string) => OWNER_AI_DEFAULT_FAVORITES.find((f) => f.id === id)!.prompt;
  it.each([
    ["/low", "whats-low"],
    ["/po", "draft-po"],
    ["/profit", "profit"],
    ["/udhaar", "udhaar"],
  ])("%s runs the website chip prompt", async (cmd, id) => {
    await unlock();
    await post(textMsg(cmd));
    expect(assistant.run.mock.calls[0][2]).toBe(fav(id));
  });

  it("/tools lists the catalogue without calling the assistant", async () => {
    await unlock();
    await post(textMsg("/tools"));
    expect(assistant.run).not.toHaveBeenCalled();
    expect(sentTexts()[0]).toMatch(/Reports/);
    expect(sentTexts()[0]).toMatch(/Udhaar/);
  });

  it("/scheduled shows channel and last send, read only", async () => {
    await unlock();
    await post(textMsg("/scheduled"));
    const text = sentTexts()[0];
    expect(text).toMatch(/08:00/);
    expect(text).toMatch(/Telegram \(owner bot\)/);
    expect(text).toMatch(/2026-12-12/);
    expect(assistant.run).not.toHaveBeenCalled();
  });

  it("/scheduled says unavailable instead of leaking an error", async () => {
    await unlock();
    brief.settings.mockRejectedValue(new Error("db password=secret"));
    await post(textMsg("/scheduled"));
    expect(sentTexts().join("\n")).not.toContain("secret");
    expect(sentTexts()[0]).toMatch(/unavailable/);
  });

  it("/undo asks first, and only Confirm runs the undo", async () => {
    await unlock();
    await post(textMsg("/undo"));
    expect(assistant.run).not.toHaveBeenCalled();
    const kb = lastKeyboard();
    await tap(kb.ok);
    expect(assistant.run).not.toHaveBeenCalled();
    expect(sentTexts().join("\n")).toContain("price ₹12.00 → ₹10.00");
    expect(prod.undo).toHaveBeenCalledWith("shop-1", { actionId: "act-1" });
    expect(sentTexts().join("\n")).toContain("Deactivated A-1");
  });

  it("/undo typed no does nothing", async () => {
    await unlock();
    await post(textMsg("/undo"));
    await post(textMsg("no"));
    expect(prod.undo).not.toHaveBeenCalled();
    expect(assistant.run).not.toHaveBeenCalled();
    expect(sentTexts().join("\n")).toMatch(/nothing was undone/);
  });

  it("/undo Confirm with nothing to undo says so", async () => {
    await unlock();
    const { HttpError } = await import("../lib/http-error");
    prod.undo.mockRejectedValue(new HttpError(404, "Nothing to undo"));
    await post(textMsg("/undo"));
    await tap(lastKeyboard().ok);
    expect(sentTexts().join("\n")).toMatch(/nothing to undo/);
  });

  it("/undo Cancel does nothing", async () => {
    await unlock();
    await post(textMsg("/undo"));
    await tap(lastKeyboard().no);
    expect(assistant.run).not.toHaveBeenCalled();
    expect(sentTexts().join("\n")).toMatch(/nothing was undone/);
  });

  it("/help lists the new commands", async () => {
    await unlock();
    await post(textMsg("/help"));
    const help = sentTexts()[0];
    for (const c of ["/low", "/po", "/profit", "/udhaar", "/tools", "/scheduled", "/undo"]) expect(help).toContain(c);
  });

  it("the owner bot menu includes the new commands", () => {
    const names = OWNER_BOT_COMMANDS.map((c) => c.command);
    for (const c of ["low", "po", "profit", "udhaar", "tools", "scheduled", "undo", "help"]) expect(names).toContain(c);
    expect(OWNER_BOT_COMMANDS.every((c) => /^[a-z0-9_]{1,32}$/.test(c.command) && c.description.length <= 256)).toBe(true);
  });
});

describe("locked chat", () => {
  it("does not accept documents or new commands before unlock", async () => {
    await post(docMsg("p.csv", "text/csv", 10));
    await post(textMsg("/undo"));
    expect(imp.plan).not.toHaveBeenCalled();
    expect(assistant.run).not.toHaveBeenCalled();
  });
});
