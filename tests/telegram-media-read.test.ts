import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const sie = vi.hoisted(() => ({ extract: vi.fn() }));
vi.mock("../lib/sie", async (orig) => ({ ...((await orig()) as Record<string, unknown>), extract: sie.extract }));

import { readInbound } from "../lib/agent/read";
import { loadTelegramInbound } from "../lib/webhooks/telegram";

const OGA = new Uint8Array([79, 103, 103, 83, 1, 2, 3]);
const JPG = new Uint8Array([255, 216, 255, 224, 9, 9]);

beforeEach(() => {
  process.env.UPLOAD_DIR = mkdtempSync(path.join(tmpdir(), "tg-media-"));
  process.env.TELEGRAM_BOT_TOKEN = "123456:test-token";
  sie.extract.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = String(url);
      if (u.endsWith("/getFile")) {
        const file_path = fileKind === "voice" ? "voice/file_1.oga" : "photos/file_2.jpg";
        return new Response(JSON.stringify({ ok: true, result: { file_path } }), { status: 200 });
      }
      return new Response(fileKind === "voice" ? OGA : JPG, { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.UPLOAD_DIR;
  delete process.env.TELEGRAM_BOT_TOKEN;
});

let fileKind: "voice" | "photo" = "voice";

describe("Telegram media reaches the real read step (only SIE is mocked)", () => {
  it("a voice note is sent to Whisper as base64 ogg and its transcript becomes the text", async () => {
    fileKind = "voice";
    sie.extract.mockResolvedValue({ items: [{ data: { text: "ek kilo aata aur do sabun" } }] });
    const inbound = await loadTelegramInbound({
      message: { chat: { id: 7 }, voice: { file_id: "v1", mime_type: "audio/ogg" } },
    });
    const read = await readInbound({ text: inbound!.text, audio: inbound!.audio, image: inbound!.image });
    expect(read.format).toBe("voice");
    expect(read.text).toContain("aata");
    const [, items] = sie.extract.mock.calls[0];
    expect(items[0].audio.format).toBe("ogg");
    expect(Buffer.from(items[0].audio.data, "base64")).toEqual(Buffer.from(OGA));
  });

  it("a photo is sent to OCR as base64 jpeg and its text becomes the list", async () => {
    fileKind = "photo";
    sie.extract.mockResolvedValue({ items: [{ data: { text: "Aashirvaad Atta 5kg x 2\nSurf Excel 1kg x 1" } }] });
    const inbound = await loadTelegramInbound({
      message: { chat: { id: 7 }, photo: [{ file_id: "small", file_size: 1 }, { file_id: "big", file_size: 9 }] },
    });
    const read = await readInbound({ text: inbound!.text, audio: inbound!.audio, image: inbound!.image });
    expect(read.format).toBe("image");
    expect(read.text).toMatch(/Aashirvaad/);
    const [, items] = sie.extract.mock.calls[0];
    expect(Buffer.from(items[0].images[0].data, "base64")).toEqual(Buffer.from(JPG));
  });
});

describe("unknown OCR errors become MediaReadError", () => {
  it("wraps a non-Sie error from OCR so the shopper gets the unreadable reply", async () => {
    fileKind = "photo";
    sie.extract.mockRejectedValue(new TypeError("fetch failed"));
    const inbound = await loadTelegramInbound({ message: { chat: { id: 7 }, photo: [{ file_id: "p", file_size: 1 }] } });
    await expect(
      readInbound({ text: null, audio: null, image: inbound!.image }),
    ).rejects.toMatchObject({ name: "MediaReadError" });
  });
});
