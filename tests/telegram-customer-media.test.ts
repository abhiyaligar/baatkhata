import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bot = vi.hoisted(() => ({ process: vi.fn() }));
vi.mock("../lib/bot-inbound", () => ({ processBotInbound: bot.process }));
vi.mock("../lib/orders", () => ({
  httpFailure: (err: unknown) => ({
    status: 502,
    body: { error: err instanceof Error ? err.message : "failed" },
  }),
}));

import { POST } from "../app/api/webhooks/telegram/route";
import { SieRequestError } from "../lib/sie";
import { templatesFor } from "../lib/reply-templates";
import { resetTelegramClaims } from "../lib/webhooks/telegram";

let calls: Array<{ url: string; body: Record<string, unknown> }> = [];
let updateId = 1;

function post(update: Record<string, unknown>, id: number | null = updateId++) {
  return POST(
    new Request("http://localhost/api/webhooks/telegram", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...(id == null ? {} : { update_id: id }), ...update }),
    }),
  );
}

const voice = { message: { chat: { id: 7 }, voice: { file_id: "v1", mime_type: "audio/ogg" } } };
const photo = {
  message: { chat: { id: 7 }, photo: [{ file_id: "small", file_size: 1 }, { file_id: "big", file_size: 9 }] },
};

beforeEach(() => {
  resetTelegramClaims();
  calls = [];
  updateId = 1;
  bot.process.mockReset();
  bot.process.mockResolvedValue({ message: "ok" });
  process.env.TELEGRAM_BOT_TOKEN = "123456:test-token";
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (u.endsWith("/getFile")) {
        return new Response(JSON.stringify({ ok: true, result: { file_path: "voice/file_1.oga" } }), { status: 200 });
      }
      if (u.includes("/file/bot")) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.TELEGRAM_BOT_TOKEN;
});

describe("customer Telegram voice and photo", () => {
  it("passes the voice bytes to the order pipeline", async () => {
    const res = await post(voice);
    expect(res.status).toBe(200);
    const input = bot.process.mock.calls[0][0];
    expect(input.text).toBeNull();
    expect(input.image).toBeNull();
    expect(input.audio.bytes.length).toBe(4);
    expect(input.audio.mime).toBe("audio/ogg");
  });

  it("passes the largest photo bytes and keeps the caption", async () => {
    await post({ message: { ...photo.message, caption: "atta 2" } });
    const input = bot.process.mock.calls[0][0];
    expect(input.audio).toBeNull();
    expect(input.text).toBe("atta 2");
    expect(input.image.bytes.length).toBe(4);
    expect(calls.find((c) => c.url.endsWith("/getFile"))?.body.file_id).toBe("big");
  });

  it("processes a re-delivered update_id once", async () => {
    const first = await post(voice, 500);
    const second = await post(voice, 500);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ duplicate: true });
    expect(bot.process).toHaveBeenCalledTimes(1);
  });

  it("answers unreadable media with the unreadable template and a 200, not ask_list", async () => {
    bot.process.mockRejectedValue(new SieRequestError("SIE says whisper-large-v3 option task unsupported", 500));
    const res = await post(voice, 600);
    expect(res.status).toBe(200);
    const sent = calls.filter((c) => c.url.endsWith("/sendMessage"));
    expect(sent).toHaveLength(1);
    expect(sent[0].body.text).toBe(templatesFor("hinglish").unreadable);
    expect(String(sent[0].body.text)).not.toContain("whisper");
    // The retry of the same update stays silent.
    const again = await post(voice, 600);
    expect(again.status).toBe(200);
    expect(calls.filter((c) => c.url.endsWith("/sendMessage"))).toHaveLength(1);
  });

  it("acks a failed media download once instead of letting Telegram retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : {} });
        if (String(url).endsWith("/getFile")) return new Response(JSON.stringify({ ok: false }), { status: 400 });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );
    const res = await post(photo, 700);
    expect(res.status).toBe(200);
    expect(bot.process).not.toHaveBeenCalled();
    expect(calls.filter((c) => c.url.endsWith("/sendMessage"))).toHaveLength(1);
  });

  it("replies once and acks a media update that fails after the read, without a retry loop", async () => {
    bot.process.mockRejectedValueOnce(new Error("database write failed"));
    const res = await post(voice, 650);
    expect(res.status).toBe(200);
    expect(calls.filter((c) => c.url.endsWith("/sendMessage"))).toHaveLength(1);
    // The claim is kept, so a Telegram re-delivery is acked without a second reply or a second run.
    expect((await post(voice, 650)).status).toBe(200);
    expect(bot.process).toHaveBeenCalledTimes(1);
  });

  it("lets a failed text message be redelivered", async () => {
    bot.process.mockRejectedValueOnce(new Error("boom"));
    const msg = { message: { chat: { id: 7 }, text: "atta 2" } };
    expect((await post(msg, 800)).status).toBe(502);
    expect((await post(msg, 800)).status).toBe(200);
    expect(bot.process).toHaveBeenCalledTimes(2);
  });
});
