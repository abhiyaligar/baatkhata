import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bot = vi.hoisted(() => ({ process: vi.fn() }));
vi.mock("../lib/bot-inbound", () => ({ processBotInbound: bot.process }));

import { POST } from "../app/api/webhooks/telegram/route";
import { HttpError } from "../lib/orders";
import { SieAuthError, SieRequestError } from "../lib/sie";
import { mediaFailedText } from "../lib/peer-language";
import { templatesFor } from "../lib/reply-templates";
import { resetTelegramClaims } from "../lib/webhooks/telegram";

let sent: string[] = [];
let updateId = 1;

function post(update: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/webhooks/telegram", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ update_id: updateId++, ...update }),
    }),
  );
}

const photo = { message: { chat: { id: 7 }, photo: [{ file_id: "big", file_size: 9 }] } };

beforeEach(() => {
  resetTelegramClaims();
  sent = [];
  updateId = 1;
  bot.process.mockReset();
  process.env.TELEGRAM_BOT_TOKEN = "123456:test-token";
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/getFile")) {
        return new Response(JSON.stringify({ ok: true, result: { file_path: "photos/a.jpg" } }), { status: 200 });
      }
      if (u.includes("/file/bot")) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      if (u.endsWith("/sendMessage")) sent.push(String(JSON.parse(String(init?.body)).text));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.TELEGRAM_BOT_TOKEN;
});

describe("customer Telegram photo always gets one reply", () => {
  const errors: Array<[string, unknown]> = [
    ["HttpError 409", new HttpError(409, "Order is locked.")],
    ["HttpError 404", new HttpError(404, "Nothing here.")],
    ["plain Error", new Error("connection reset by db")],
    ["SIE 4xx", new SieRequestError("model said no: secret-detail", 422)],
    ["SIE 5xx", new SieRequestError("upstream exploded: secret-detail", 502)],
    ["SIE auth", new SieAuthError("bad key: secret-detail", 401)],
  ];
  for (const [name, err] of errors) {
    it(`replies once and acks 200 when processing throws ${name}`, async () => {
      bot.process.mockRejectedValue(err);
      const res = await post(photo);
      expect(res.status).toBe(200);
      const readProblem = err instanceof SieRequestError || err instanceof SieAuthError;
      expect(sent).toEqual([readProblem ? templatesFor("hinglish").unreadable : mediaFailedText("hinglish")]);
      expect(sent.join(" ")).not.toContain("secret-detail");
    });
  }

  it("does not re-process a re-delivered photo after a failure", async () => {
    bot.process.mockRejectedValue(new Error("boom"));
    const body = { update_id: 99, ...photo };
    const mk = () =>
      new Request("http://localhost/api/webhooks/telegram", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    await POST(mk());
    await POST(mk());
    expect(sent).toHaveLength(1);
  });

  it("keeps text failures retryable (claim released, error status)", async () => {
    bot.process.mockRejectedValue(new Error("boom"));
    const res = await post({ message: { chat: { id: 7 }, text: "atta" } });
    expect(sent).toHaveLength(0);
    expect(res.status).toBe(500);
  });
});
