import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  linked: false,
  open: false,
  /** Customer row found by phone, or null when the number is new. */
  byPhone: null as null | { id: string; name: string; language: string },
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  txn: [] as string[],
  handleInbound: vi.fn(),
  createThread: vi.fn(),
}));

vi.mock("../lib/db", () => ({
  getPool: () => ({
    query: async (sql: string, params: unknown[] = []) => {
      h.queries.push({ sql, params });
      if (sql.includes("SELECT language FROM customers")) return { rows: [{ language: "en" }] };
      if (sql.includes("telegram_chat_id = $2") && sql.includes("name <>")) return { rows: h.linked ? [{ id: "acc-1", name: "Asha" }] : [] };
      if (sql.includes("regexp_replace(phone")) return { rows: h.byPhone ? [h.byPhone] : [] };
      if (sql.includes("UPDATE customers SET telegram_chat_id = NULL")) {
        h.linked = false;
        return { rows: [] };
      }
      if (sql.includes("FROM orders o")) return { rows: h.open ? [{ id: "o1", status: "needs_name", language: "en" }] : [] };
      return { rows: [] };
    },
    connect: async () => ({
      query: async (sql: string) => {
        h.txn.push(sql.trim().split("\n")[0].slice(0, 60));
        if (sql.includes("SET telegram_chat_id = $2")) h.linked = true;
        return { rows: [] };
      },
      release: () => undefined,
    }),
  }),
}));
vi.mock("../lib/orders", () => ({
  getShop: async () => ({ id: "shop-1", name: "Shop" }),
  handleInbound: h.handleInbound,
  HttpError: class HttpError extends Error {
    status = 500;
  },
}));
vi.mock("../lib/chats", () => ({
  resolveBotPeer: async () => ({ customerId: "anon-1", chatThreadId: "t1" }),
  createChatThread: h.createThread,
  ensureDefaultChat: async () => ({ id: "t0" }),
}));

import { processBotInbound } from "../lib/bot-inbound";
import { resetRateLimits } from "../lib/rate-limit";
import { templatesFor } from "../lib/reply-templates";

let sent: Array<{ method: string; body: Record<string, unknown> }> = [];
const PHONE = "919876543210";

function send(
  text: string | null,
  extra: {
    messageId?: number;
    isPrivate?: boolean;
    channel?: "telegram" | "whatsapp";
    media?: boolean;
    contact?: { phone: string; userId: string | null; fromId: string | null };
  } = {},
) {
  return processBotInbound({
    channel: extra.channel ?? "telegram",
    remoteId: "42",
    text,
    audio: null,
    image: extra.media ? { bytes: Buffer.from([1]), filename: "p.jpg", mime: "image/jpeg" } : null,
    messageId: extra.messageId ?? 100,
    isPrivate: extra.isPrivate ?? true,
    contact: extra.contact ?? null,
  });
}

const replies = () => sent.filter((c) => c.method === "sendMessage").map((c) => String(c.body.text));

beforeEach(() => {
  h.byPhone = null;
  h.linked = false;
  h.open = false;
  h.queries = [];
  h.txn = [];
  h.handleInbound.mockReset();
  h.handleInbound.mockResolvedValue({ message: "ordered" });
  h.createThread.mockReset();
  sent = [];
  resetRateLimits();
  process.env.TELEGRAM_BOT_TOKEN = "123456:test-token";
  process.env.WHATSAPP_TOKEN = "w";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "1";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({ method: String(url).split("/").pop()!, body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.WHATSAPP_TOKEN;
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
});

const own = { phone: PHONE, userId: "42", fromId: "42" };
const markup = (res: Record<string, unknown>) => res.reply_markup as Record<string, any> | undefined;

describe("customer telegram phone login", () => {
  it("/login offers the share-phone button and never asks for a password or email", async () => {
    const res = await send("/login");
    const t = templatesFor("en");
    expect(res.message).toBe(t.tgAskPhone);
    expect(markup(res)?.keyboard[0][0]).toEqual({ text: t.tgShareButton, request_contact: true });
    expect(String(res.message).toLowerCase()).not.toContain("password");
    const wire = sent.find((c) => c.method === "sendMessage");
    expect(wire?.body.reply_markup).toBeTruthy();
  });

  it("/start shows help with the button for a logged-out private chat only", async () => {
    const res = await send("/start");
    expect(res.message).toBe(templatesFor("en").tgHelp);
    expect(markup(res)?.keyboard[0][0].request_contact).toBe(true);
    h.linked = true;
    expect(markup(await send("/start"))).toBeUndefined();
  });

  it("links an existing customer found by phone and moves the chat off the anonymous row", async () => {
    h.byPhone = { id: "acc-1", name: "Asha", language: "en" };
    const res = await send(null, { contact: own });
    expect(h.txn.some((q) => q.includes("SET telegram_chat_id = NULL"))).toBe(true);
    expect(h.txn.some((q) => q.includes("SET telegram_chat_id = $2"))).toBe(true);
    expect(res.message).toBe(templatesFor("en").tgPhoneLinked("Asha", "+91******3210"));
    expect(res.logged_in).toBe(true);
    expect(markup(res)).toEqual({ remove_keyboard: true });
    expect(h.handleInbound).not.toHaveBeenCalled();
  });

  it("matches on the full number with country code, not the last 10 digits", async () => {
    h.byPhone = { id: "acc-1", name: "Asha", language: "en" };
    await send(null, { contact: { phone: "447876543210", userId: "42", fromId: "42" } });
    const lookup = h.queries.find((q) => q.sql.includes("regexp_replace(phone"));
    expect(lookup?.params[1]).toBe("447876543210");
    expect(lookup?.sql).not.toContain("right(");
  });

  it("keys an Indian number as 91 plus ten digits", async () => {
    await send(null, { contact: own });
    const lookup = h.queries.find((q) => q.sql.includes("regexp_replace(phone"));
    expect(lookup?.params[1]).toBe("919876543210");
  });

  it("does not treat an anonymous row as logged in just because it exists", async () => {
    await send("/start");
    const q = h.queries.find((x) => x.sql.includes("name <>"));
    expect(q?.sql).toContain("name <> 'Telegram customer'");
    expect(q?.sql).toContain("email IS NOT NULL");
  });

  it("attaches the phone to the anonymous row when no customer has it", async () => {
    const res = await send(null, { contact: own });
    const update = h.queries.find((q) => q.sql.includes("UPDATE customers SET phone"));
    expect(update?.params).toEqual(["anon-1", "+919876543210"]);
    expect(h.txn).toHaveLength(0);
    expect(res.message).toBe(templatesFor("en").tgPhoneSaved("+91******3210"));
  });

  it("rejects a contact that belongs to someone else", async () => {
    const res = await send(null, { contact: { phone: PHONE, userId: "99", fromId: "42" } });
    expect(res.message).toBe(templatesFor("en").tgContactForeign);
    expect(h.txn).toHaveLength(0);
    expect(h.queries.some((q) => q.sql.includes("UPDATE customers SET phone"))).toBe(false);
    expect(h.queries.some((q) => q.sql.includes("regexp_replace(phone"))).toBe(false);
  });

  it("rejects a contact with no user_id (typed by hand)", async () => {
    const res = await send(null, { contact: { phone: PHONE, userId: null, fromId: "42" } });
    expect(res.message).toBe(templatesFor("en").tgContactForeign);
    expect(h.txn).toHaveLength(0);
  });

  it("never echoes the full phone number", async () => {
    h.byPhone = { id: "acc-1", name: "Asha", language: "en" };
    await send(null, { contact: own });
    h.byPhone = null;
    await send(null, { contact: own });
    await send(null, { contact: { phone: PHONE, userId: "99", fromId: "42" } });
    for (const r of replies()) {
      expect(r).not.toContain("9876543210");
      expect(r).not.toContain(PHONE);
    }
  });

  it("is refused outside a private chat", async () => {
    const res = await send("/login", { isPrivate: false });
    expect(res.message).toBe(templatesFor("en").tgPrivateOnly);
    const shared = await send(null, { contact: own, isPrivate: false });
    expect(shared.message).toBe(templatesFor("en").tgPrivateOnly);
  });

  it("says so when already logged in", async () => {
    h.linked = true;
    const res = await send("/login");
    expect(res.message).toBe(templatesFor("en").tgAlreadyIn);
  });

  it("is refused while the chat has an open order", async () => {
    h.open = true;
    const res = await send("/login");
    expect(res.message).toBe(templatesFor("en").tgBusy);
    h.byPhone = { id: "acc-1", name: "Asha", language: "en" };
    const shared = await send(null, { contact: own });
    expect(shared.message).toBe(templatesFor("en").tgBusy);
    expect(h.txn).toHaveLength(0);
  });

  it("ignores voice or photos", async () => {
    await send(null, { media: true });
    expect(h.queries.some((q) => q.sql.includes("regexp_replace(phone"))).toBe(false);
  });
});

describe("customer telegram /logout and /new", () => {
  it("/logout unlinks the account", async () => {
    h.linked = true;
    const res = await send("/logout");
    expect(res.message).toBe(templatesFor("en").tgLogoutDone);
    expect(h.linked).toBe(false);
  });

  it("/logout with nobody logged in changes nothing", async () => {
    const res = await send("/logout");
    expect(res.message).toBe(templatesFor("en").tgNotLoggedIn);
  });

  it("/logout is refused with an open order", async () => {
    h.linked = true;
    h.open = true;
    const res = await send("/logout");
    expect(res.message).toBe(templatesFor("en").tgBusy);
    expect(h.linked).toBe(true);
  });

  it("/new creates a thread, and mentions an open order", async () => {
    const res = await send("/new");
    expect(h.createThread).toHaveBeenCalledWith("anon-1", "shop-1", "Telegram");
    expect(res.message).toBe(templatesFor("en").tgNewDone);
    h.open = true;
    const again = await send("/new");
    expect(again.message).toBe(templatesFor("en").tgNewOpen);
  });

  it("/help on telegram lists the account commands", async () => {
    const res = await send("/help");
    for (const c of ["/new", "/login", "/logout", "/cancel", "/help"]) expect(String(res.message)).toContain(c);
  });
});

describe("unchanged paths", () => {
  it("ordinary text with no login state reaches handleInbound", async () => {
    const res = await send("Maggi 2");
    expect(h.handleInbound).toHaveBeenCalledTimes(1);
    expect(res.message).toBe("ordered");
  });

  it("WhatsApp never runs the account commands", async () => {
    const res = await send("/login", { channel: "whatsapp" });
    expect(String(res.message)).toContain("Unknown command");
        expect(h.createThread).not.toHaveBeenCalled();
  });
});

const ELEVEN = ["hinglish", "hi", "en", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"] as const;

describe("account templates", () => {
  it("exist in every language and never contain an em dash", () => {
    for (const lang of ELEVEN) {
      const t = templatesFor(lang);
      const all = [
        t.tgShareButton, t.tgAskPhone, t.tgContactForeign, t.tgContactBad, t.tgPhoneLinked("Asha", "+91******3210"),
        t.tgPhoneSaved("+91******3210"), t.tgAlreadyIn,
        t.tgBusy, t.tgPrivateOnly, t.tgLogoutDone, t.tgNotLoggedIn, t.tgNewDone, t.tgNewOpen, t.tgHelp,
      ];
      for (const line of all) {
        expect(line.length).toBeGreaterThan(5);
        expect(line).not.toContain("—");
      }
      expect(t.tgPhoneLinked("Asha", "+91******3210")).toContain("Asha");
      expect(t.tgPhoneLinked("Asha", "+91******3210")).toContain("3210");
      expect(t.tgPhoneSaved("+91******3210")).toContain("3210");
      expect(t.tgHelp).toContain("/login");
    }
  });
});

describe("telegram contact parsing", () => {
  it("reads the shared contact with sender and owner ids", async () => {
    const { describeTelegramUpdate } = await import("../lib/webhooks/telegram");
    const parsed = describeTelegramUpdate({
      message: {
        message_id: 5,
        chat: { id: 42, type: "private" },
        from: { id: 42 },
        contact: { phone_number: "919876543210", user_id: 42 },
      },
    });
    expect(parsed?.contact).toEqual({ phone: "919876543210", userId: "42", fromId: "42" });
    expect(parsed?.text).toBeNull();
  });
});
