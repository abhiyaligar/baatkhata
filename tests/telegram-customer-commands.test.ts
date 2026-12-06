import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  state: null as null | { shop_id: string; step: string; email: string | null; live: boolean },
  linked: false,
  open: false,
  accountHash: "",
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  txn: [] as string[],
  handleInbound: vi.fn(),
  createThread: vi.fn(),
}));

vi.mock("../lib/db", () => ({
  getPool: () => ({
    query: async (sql: string, params: unknown[] = []) => {
      h.queries.push({ sql, params });
      if (sql.includes("INSERT INTO telegram_customer_login_state")) {
        h.state = { shop_id: String(params[1]), step: String(params[2]), email: (params[3] as string | null) ?? null, live: true };
        return { rows: [] };
      }
      if (sql.includes("DELETE FROM telegram_customer_login_state")) {
        h.state = null;
        return { rows: [] };
      }
      if (sql.includes("FROM telegram_customer_login_state")) return { rows: h.state ? [h.state] : [] };
      if (sql.includes("SELECT language FROM customers")) return { rows: [{ language: "en" }] };
      if (sql.includes("email IS NOT NULL LIMIT 1")) return { rows: h.linked ? [{ id: "acc-1", name: "Asha" }] : [] };
      if (sql.includes("lower(email)")) {
        return params[1] === "asha@example.com"
          ? { rows: [{ id: "acc-1", name: "Asha", language: "en", password_hash: h.accountHash }] }
          : { rows: [] };
      }
      if (sql.includes("UPDATE customers SET telegram_chat_id = NULL")) {
        h.linked = false;
        return { rows: [] };
      }
      if (sql.includes("FROM orders o")) return { rows: h.open ? [{ id: "o1", status: "needs_name", language: "en" }] : [] };
      return { rows: [] };
    },
    connect: async () => ({
      query: async (sql: string, params: unknown[] = []) => {
        h.txn.push(sql.trim().split("\n")[0].slice(0, 60));
        if (sql.includes("SET telegram_chat_id = $2")) h.linked = true;
        void params;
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
import { hashPassword } from "../lib/customer-auth";
import { resetRateLimits } from "../lib/rate-limit";
import { templatesFor } from "../lib/reply-templates";

let sent: Array<{ method: string; body: Record<string, unknown> }> = [];
const PASSWORD = "correct-horse-1";

function send(text: string | null, extra: { messageId?: number; isPrivate?: boolean; channel?: "telegram" | "whatsapp"; media?: boolean } = {}) {
  return processBotInbound({
    channel: extra.channel ?? "telegram",
    remoteId: "42",
    text,
    audio: null,
    image: extra.media ? { bytes: Buffer.from([1]), filename: "p.jpg", mime: "image/jpeg" } : null,
    messageId: extra.messageId ?? 100,
    isPrivate: extra.isPrivate ?? true,
  });
}

const replies = () => sent.filter((c) => c.method === "sendMessage").map((c) => String(c.body.text));

beforeEach(() => {
  h.state = null;
  h.linked = false;
  h.open = false;
  h.queries = [];
  h.txn = [];
  h.accountHash = hashPassword(PASSWORD);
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

describe("customer telegram /login", () => {
  it("links the chat after email and password, and deletes the password message", async () => {
    await send("/login");
    expect(h.state?.step).toBe("email");
    await send("Asha@Example.com", { messageId: 101 });
    expect(h.state).toMatchObject({ step: "password", email: "asha@example.com" });
    const done = await send(PASSWORD, { messageId: 102 });

    const deletes = sent.filter((c) => c.method === "deleteMessage");
    expect(deletes).toHaveLength(1);
    expect(deletes[0].body).toMatchObject({ chat_id: "42", message_id: 102 });
    expect(h.txn.some((q) => q.includes("SET telegram_chat_id = NULL"))).toBe(true);
    expect(h.txn.some((q) => q.includes("SET telegram_chat_id = $2"))).toBe(true);
    expect(h.state).toBeNull();
    expect(done.message).toBe(templatesFor("en").tgLoginDone("Asha"));
    for (const r of replies()) expect(r).not.toContain(PASSWORD);
    expect(h.handleInbound).not.toHaveBeenCalled();
  });

  it("gives the same reply for a wrong password and an unknown email", async () => {
    await send("/login");
    await send("asha@example.com");
    const wrong = await send("not-the-password");
    await send("/login");
    await send("nobody@example.com");
    const unknown = await send("whatever-pass");
    expect(wrong.message).toBe(templatesFor("en").tgLoginFailed);
    expect(unknown.message).toBe(wrong.message);
    expect(h.txn).toHaveLength(0);
  });

  it("asks again for an invalid email", async () => {
    await send("/login");
    const res = await send("not an email");
    expect(res.message).toBe(templatesFor("en").tgBadEmail);
    expect(h.state?.step).toBe("email");
  });

  it("locks the chat out after too many wrong passwords", async () => {
    await send("/login");
    await send("asha@example.com");
    let last: Record<string, unknown> = {};
    for (let i = 0; i < 11; i += 1) last = await send(`wrong-pass-${i}`);
    expect(last.message).toBe(templatesFor("en").tgTooMany(15));
    // Even the right password is refused while locked.
    const locked = await send(PASSWORD);
    expect(locked.message).toBe(templatesFor("en").tgTooMany(15));
    expect(h.txn).toHaveLength(0);
  });

  it("is refused outside a private chat", async () => {
    const res = await send("/login", { isPrivate: false });
    expect(res.message).toBe(templatesFor("en").tgPrivateOnly);
    expect(h.state).toBeNull();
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
    expect(h.state).toBeNull();
  });

  it("is cancelled by another command and ignores voice or photos", async () => {
    await send("/login");
    await send(null, { media: true });
    expect(h.state?.step).toBe("email");
    await send("/cancel");
    expect(h.state).toBeNull();
  });

  it("never stores a password", async () => {
    await send("/login");
    await send("asha@example.com");
    await send(PASSWORD);
    for (const q of h.queries) expect(JSON.stringify(q.params)).not.toContain(PASSWORD);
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
    expect(h.queries.some((q) => q.sql.includes("telegram_customer_login_state"))).toBe(false);
    expect(h.createThread).not.toHaveBeenCalled();
  });
});

const ELEVEN = ["hinglish", "hi", "en", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"] as const;

describe("account templates", () => {
  it("exist in every language and never contain an em dash", () => {
    for (const lang of ELEVEN) {
      const t = templatesFor(lang);
      const all = [
        t.tgAskEmail, t.tgBadEmail, t.tgAskPassword, t.tgLoginDone("Asha"), t.tgLoginFailed, t.tgTooMany(3), t.tgAlreadyIn,
        t.tgBusy, t.tgPrivateOnly, t.tgLogoutDone, t.tgNotLoggedIn, t.tgNewDone, t.tgNewOpen, t.tgHelp,
      ];
      for (const line of all) {
        expect(line.length).toBeGreaterThan(5);
        expect(line).not.toContain("—");
      }
      expect(t.tgLoginDone("Asha")).toContain("Asha");
      expect(t.tgTooMany(3)).toContain("3");
      expect(t.tgHelp).toContain("/login");
    }
  });
});
