import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { token_enc: string | null; phone_number_id: string | null; verify_token_enc: string | null; app_secret_enc: string | null };
const db = vi.hoisted(() => ({ row: null as Row | null, fail: false }));
const auth = vi.hoisted(() => ({ ok: true }));

vi.mock("../lib/db", () => ({
  getPool: () => ({
    query: async (sql: string, params: unknown[] = []) => {
      if (db.fail) throw new Error("db down");
      if (sql.startsWith("SELECT")) return { rows: db.row ? [db.row] : [] };
      if (sql.startsWith("INSERT")) {
        db.row ??= { token_enc: null, phone_number_id: null, verify_token_enc: null, app_secret_enc: null };
        return { rows: [] };
      }
      if (sql.startsWith("UPDATE")) {
        for (const [, column, index] of sql.matchAll(/(\w+) = \$(\d+)/g)) (db.row as Record<string, unknown>)[column] = params[Number(index) - 1];
        return { rows: [] };
      }
      throw new Error(`unexpected sql: ${sql}`);
    },
  }),
}));
vi.mock("../lib/owner-auth", () => ({ hasValidOwnerSession: () => auth.ok }));
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));

import { encryptSecret } from "../lib/secret-box";
import {
  loadWhatsAppConfig,
  resetWhatsAppConfigCache,
  saveWhatsAppConfig,
  whatsappAppSecret,
  whatsappConfigUnknown,
  whatsappPhoneNumberId,
  whatsappStatus,
  whatsappToken,
  whatsappVerifyToken,
} from "../lib/whatsapp-config";
import { channelEnv, missingBotEnv } from "../lib/channels";
import { verifyWhatsAppChallenge, verifyWhatsAppSignature, sendWhatsAppText } from "../lib/webhooks/whatsapp";
import { GET as statusGET, PUT as statusPUT } from "../app/api/owner/whatsapp/route";
import { POST as testPOST } from "../app/api/owner/whatsapp/test/route";
import { GET as hookGET, POST as hookPOST } from "../app/api/webhooks/whatsapp/route";

const NAMES = ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_APP_SECRET", "SESSION_SECRET", "TELEGRAM_CONFIG_KEY"];
const saved: Record<string, string | undefined> = {};
const TOKEN = "EAAG" + "a".repeat(60);
const ENV_TOKEN = "EAAE" + "b".repeat(60);
const APP_SECRET = "0123456789abcdef0123456789abcdef";
const VERIFY = "verify_token_123";

beforeEach(() => {
  for (const n of NAMES) {
    saved[n] = process.env[n];
    delete process.env[n];
  }
  process.env.SESSION_SECRET = "unit-test-session-secret";
  db.row = null;
  db.fail = false;
  auth.ok = true;
  resetWhatsAppConfigCache();
});
afterEach(() => {
  for (const n of NAMES) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
  vi.unstubAllGlobals();
  resetWhatsAppConfigCache();
});

const sign = (body: string, secret = APP_SECRET) => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

function hook(body: string, headers: Record<string, string> = {}) {
  return hookPOST(new Request("http://localhost/api/webhooks/whatsapp", { method: "POST", headers: { "content-type": "application/json", ...headers }, body }));
}

describe("precedence", () => {
  it("uses env when nothing is saved", async () => {
    process.env.WHATSAPP_TOKEN = ENV_TOKEN;
    process.env.WHATSAPP_PHONE_NUMBER_ID = "111111";
    await loadWhatsAppConfig();
    expect(whatsappToken()).toBe(ENV_TOKEN);
    expect(whatsappPhoneNumberId()).toBe("111111");
    expect(channelEnv().whatsapp).toBe(true);
    expect(missingBotEnv("whatsapp")).toBeNull();
  });

  it("dashboard values win over env", async () => {
    process.env.WHATSAPP_TOKEN = ENV_TOKEN;
    process.env.WHATSAPP_PHONE_NUMBER_ID = "111111";
    process.env.WHATSAPP_VERIFY_TOKEN = "env_verify_token";
    await saveWhatsAppConfig({ token: TOKEN, phone_number_id: "222222", verify_token: VERIFY, app_secret: APP_SECRET });
    await loadWhatsAppConfig();
    expect(whatsappToken()).toBe(TOKEN);
    expect(whatsappPhoneNumberId()).toBe("222222");
    expect(whatsappVerifyToken()).toBe(VERIFY);
    expect(whatsappAppSecret()).toBe(APP_SECRET);
    const status = await whatsappStatus();
    expect(status.token_source).toBe("dashboard");
    expect(status.phone_number_id_source).toBe("dashboard");
  });

  it("an unreadable saved value never falls back to env", async () => {
    process.env.WHATSAPP_TOKEN = ENV_TOKEN;
    process.env.WHATSAPP_APP_SECRET = APP_SECRET;
    await saveWhatsAppConfig({ token: TOKEN, app_secret: APP_SECRET });
    process.env.SESSION_SECRET = "rotated-session-secret";
    resetWhatsAppConfigCache();
    await loadWhatsAppConfig();
    expect(whatsappToken()).toBe("");
    expect(whatsappAppSecret()).toBe("");
    const status = await whatsappStatus();
    expect(status.token_source).toBe("unreadable");
    expect(status.warnings.join(" ")).toMatch(/cannot be read/);
    expect(verifyWhatsAppSignature("{}", sign("{}")).ok).toBe(false);
  });
});

describe("save", () => {
  it("stores ciphertext for secrets and keeps the phone id plain", async () => {
    await saveWhatsAppConfig({ token: TOKEN, phone_number_id: "222222", verify_token: VERIFY, app_secret: APP_SECRET });
    const stored = JSON.stringify(db.row);
    expect(stored).not.toContain(TOKEN);
    expect(stored).not.toContain(VERIFY);
    expect(stored).not.toContain(APP_SECRET);
    expect(db.row!.phone_number_id).toBe("222222");
  });

  it("keeps omitted fields and clears listed ones", async () => {
    await saveWhatsAppConfig({ token: TOKEN, phone_number_id: "222222", verify_token: VERIFY });
    await saveWhatsAppConfig({ clear: ["verify_token"] });
    await loadWhatsAppConfig();
    expect(whatsappToken()).toBe(TOKEN);
    expect(whatsappPhoneNumberId()).toBe("222222");
    expect(whatsappVerifyToken()).toBe("");
  });

  it("validates input", async () => {
    await expect(saveWhatsAppConfig({ token: "short" })).rejects.toMatchObject({ status: 400 });
    await expect(saveWhatsAppConfig({ phone_number_id: "12ab" })).rejects.toMatchObject({ status: 400 });
    await expect(saveWhatsAppConfig({ verify_token: "has space here" })).rejects.toMatchObject({ status: 400 });
    await expect(saveWhatsAppConfig({ app_secret: "not-hex!" })).rejects.toMatchObject({ status: 400 });
    await expect(saveWhatsAppConfig({ clear: ["everything"] })).rejects.toMatchObject({ status: 400 });
    expect(db.row).toBeNull();
  });

  it("refuses to save without SESSION_SECRET and writes nothing", async () => {
    delete process.env.SESSION_SECRET;
    await expect(saveWhatsAppConfig({ token: TOKEN })).rejects.toMatchObject({ status: 503 });
    expect(db.row).toBeNull();
  });

  it("status never contains values", async () => {
    await saveWhatsAppConfig({ token: TOKEN, phone_number_id: "222222", verify_token: VERIFY, app_secret: APP_SECRET });
    const text = JSON.stringify(await whatsappStatus());
    for (const v of [TOKEN, "222222", VERIFY, APP_SECRET]) expect(text).not.toContain(v);
    expect(text).toContain("/api/webhooks/whatsapp");
  });
});

describe("fail closed", () => {
  it("refuses inbound and the handshake when the load fails with nothing cached", async () => {
    process.env.WHATSAPP_VERIFY_TOKEN = VERIFY;
    db.fail = true;
    await loadWhatsAppConfig();
    expect(whatsappConfigUnknown()).toBe(true);
    expect(verifyWhatsAppSignature("{}", null)).toMatchObject({ ok: false, status: 503 });
    expect(verifyWhatsAppChallenge(new URLSearchParams(`hub.mode=subscribe&hub.challenge=1&hub.verify_token=${VERIFY}`))).toMatchObject({ ok: false, status: 503 });
  });

  it("warns when no app secret is set", async () => {
    const status = await whatsappStatus();
    expect(status.warnings).toContain("App secret not set. Incoming webhook calls are accepted without a signature check.");
  });
});

describe("webhook", () => {
  const payload = JSON.stringify({ object: "whatsapp_business_account", entry: [] });

  it("handshake works with a dashboard-saved verify token", async () => {
    await saveWhatsAppConfig({ verify_token: VERIFY });
    const ok = await hookGET(new Request(`http://localhost/api/webhooks/whatsapp?hub.mode=subscribe&hub.challenge=777&hub.verify_token=${VERIFY}`));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("777");
    const bad = await hookGET(new Request("http://localhost/api/webhooks/whatsapp?hub.mode=subscribe&hub.challenge=777&hub.verify_token=wrong_token"));
    expect(bad.status).toBe(403);
  });

  it("with an app secret, rejects a missing or wrong signature and accepts a valid one", async () => {
    await saveWhatsAppConfig({ token: TOKEN, phone_number_id: "222222", app_secret: APP_SECRET });
    expect((await hook(payload)).status).toBe(403);
    expect((await hook(payload, { "x-hub-signature-256": sign(payload, "f".repeat(32)) })).status).toBe(403);
    expect((await hook(payload, { "x-hub-signature-256": "sha256=zz" })).status).toBe(403);
    const ok = await hook(payload, { "x-hub-signature-256": sign(payload) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, ignored: true });
  });

  it("a signature for a different body is rejected", async () => {
    process.env.WHATSAPP_APP_SECRET = APP_SECRET;
    process.env.WHATSAPP_TOKEN = ENV_TOKEN;
    process.env.WHATSAPP_PHONE_NUMBER_ID = "111111";
    expect((await hook(payload + " ", { "x-hub-signature-256": sign(payload) })).status).toBe(403);
  });

  it("without an app secret, unsigned calls are accepted", async () => {
    process.env.WHATSAPP_TOKEN = ENV_TOKEN;
    process.env.WHATSAPP_PHONE_NUMBER_ID = "111111";
    const res = await hook(payload);
    expect(res.status).toBe(200);
  });

  it("sends with the dashboard token and phone id", async () => {
    process.env.WHATSAPP_TOKEN = ENV_TOKEN;
    await saveWhatsAppConfig({ token: TOKEN, phone_number_id: "222222" });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "m" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendWhatsAppText("+91 98765 43210", "hi");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/222222/messages");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });
});

describe("owner routes", () => {
  it("require an owner session", async () => {
    auth.ok = false;
    expect((await statusGET()).status).toBe(401);
    expect((await statusPUT(new Request("http://localhost/api/owner/whatsapp", { method: "PUT", body: JSON.stringify({ token: TOKEN }) }))).status).toBe(401);
    expect((await testPOST()).status).toBe(401);
    expect(db.row).toBeNull();
  });

  it("PUT saves and returns status without values; bad input is a 400", async () => {
    const res = await statusPUT(new Request("http://localhost/api/owner/whatsapp", { method: "PUT", body: JSON.stringify({ token: TOKEN, app_secret: APP_SECRET }) }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(APP_SECRET);
    expect(JSON.parse(text)).toMatchObject({ token_set: true, token_source: "dashboard", app_secret_set: true });
    const bad = await statusPUT(new Request("http://localhost/api/owner/whatsapp", { method: "PUT", body: JSON.stringify({ phone_number_id: "x" }) }));
    expect(bad.status).toBe(400);
    const get = await statusGET();
    expect(await get.text()).not.toContain(TOKEN);
  });

  it("test connection returns the display phone number on success", async () => {
    await saveWhatsAppConfig({ token: TOKEN, phone_number_id: "222222" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ display_phone_number: "+91 98765 43210", verified_name: "Test Kirana" }), { status: 200 })));
    const res = await testPOST();
    expect(await res.json()).toEqual({ ok: true, display_phone_number: "+91 98765 43210", verified_name: "Test Kirana" });
  });

  it("test connection returns a short scrubbed message on failure", async () => {
    await saveWhatsAppConfig({ token: TOKEN, phone_number_id: "222222" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: `Invalid OAuth access token ${TOKEN}`, code: 190 } }), { status: 401 })),
    );
    const body = (await (await testPOST()).json()) as { ok: boolean; message: string };
    expect(body.ok).toBe(false);
    expect(body.message).toMatch(/^WhatsApp: /);
    expect(body.message).not.toContain(TOKEN);
  });

  it("test connection explains what is missing and reports a network failure plainly", async () => {
    const missing = (await (await testPOST()).json()) as { ok: boolean; message: string };
    expect(missing).toMatchObject({ ok: false });
    expect(missing.message).toMatch(/access token/);
    await saveWhatsAppConfig({ token: TOKEN, phone_number_id: "222222" });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNRESET at 10.0.0.1"); }));
    const down = (await (await testPOST()).json()) as { ok: boolean; message: string };
    expect(down).toEqual({ ok: false, message: "Could not reach WhatsApp. Try again in a moment." });
  });
});

it("encryptSecret output is not the plain value (sanity)", () => {
  expect(encryptSecret(APP_SECRET)).not.toContain(APP_SECRET);
});
