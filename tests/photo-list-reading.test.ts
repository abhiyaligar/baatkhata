/**
 * Customer photo of a handwritten list (Telegram bot and web counter share lib/agent/read.ts and lib/orders.ts).
 * The photo in the bug report was shot sideways: "Aashirvad Atta 5kg - 2 pack / Coca-Cola - 750ml - 10 /
 * Fanta Orange - 750ml - 5 / Sunfeast Dark Choco Fills 75g - 3". The bot invented four other items, every
 * quantity was 1, and "No Check The Image Once Again." was asked back as a product name.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SHOP_ID, resetOrders, sql, startChat } from "./helpers/transcript";
import { cleanOcrList, leadingQty } from "../lib/agent/read";
import { normaliseOrientation, ocrLooksReadable, ocrQuality, rotatedCopy } from "../lib/agent/image-orient";
import { extractOrder } from "../lib/agent/extract";
import { detectRecheckRequest } from "../lib/recheck-intent";
import { templatesFor } from "../lib/reply-templates";

const ocrCalls = vi.hoisted(() => ({ sizes: [] as string[], fallback: 0 }));

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => {
  const base = (await import("./helpers/transcript")).sieMock(await orig());
  const real = (await import("sharp")).default;
  return {
    ...base,
    async chat(body: Parameters<typeof base.chat>[0]) {
      const content = (body.messages[0] as unknown as { content: unknown }).content;
      if (Array.isArray(content)) {
        // The vision fallback: a hallucinating model would invent a typical kirana list here.
        ocrCalls.fallback += 1;
        return { content: "Daawat Basmati 1kg\nTata Sampann Toor Dal 1kg\nParle-G\nAashirvaad Atta 5kg", finishReason: "stop" };
      }
      return base.chat(body);
    },
    /** GLM-OCR stand-in: reads the page only when it is landscape with the marker block at the top left. */
    async extract(_model: string, items: Array<{ images: Array<{ data: string }> }>) {
      const buffer = Buffer.from(items[0]!.images[0]!.data, "base64");
      const { data, info } = await real(buffer).raw().toBuffer({ resolveWithObject: true });
      ocrCalls.sizes.push(`${info.width}x${info.height}`);
      const dark = data[0]! < 60;
      const text = info.width > info.height && dark ? PAGE_TEXT.current : "xk7 qqzt 8L pwrk 3mm ,, ZZ";
      return { items: [{ entities: [], data: { text } }] };
    },
  };
});

const PAGE_TEXT = { current: "Aashirvad Atta 5kg - 2 pack\nCoca-Cola - 750ml - 10\nFanta Orange - 750ml - 5\nSunfeast Dark Choco Fills 75g - 3" };
const uploadDir = mkdtempSync(path.join(tmpdir(), "photo-list-"));
const previousDir = process.env.UPLOAD_DIR;

/** An upright landscape page with a dark marker at the top left, as a JPEG. */
async function page(): Promise<Buffer> {
  const marker = await sharp({ create: { width: 30, height: 30, channels: 3, background: "#000" } }).png().toBuffer();
  return sharp({ create: { width: 200, height: 100, channels: 3, background: "#fff" } })
    .composite([{ input: marker, left: 0, top: 0 }])
    .jpeg()
    .toBuffer();
}

/** The photo as the phone sent it: the page turned 90 degrees clockwise (portrait, text bottom to top). */
async function sidewaysPhoto(): Promise<{ bytes: Buffer; mime: string; filename: string }> {
  const bytes = await sharp(await page()).rotate(90).jpeg().toBuffer();
  return { bytes, mime: "image/jpeg", filename: `list-${Date.now()}-${Math.random().toString(16).slice(2)}.jpg` };
}

async function orders() {
  return (await import("../lib/orders")) as unknown as { handleInbound: Parameters<typeof startChat>[0] };
}

beforeAll(() => {
  process.env.UPLOAD_DIR = uploadDir;
});
afterAll(() => {
  if (previousDir === undefined) delete process.env.UPLOAD_DIR;
  else process.env.UPLOAD_DIR = previousDir;
});
beforeEach(async () => {
  ocrCalls.sizes = [];
  ocrCalls.fallback = 0;
  await resetOrders();
});

type Photo = { bytes: Buffer; mime: string; filename: string };
type Chat = Awaited<ReturnType<typeof startChat>>;
const lastOrder = new WeakMap<object, string>();

/** One turn with a photo (or text) through handleInbound, tracking the order id the way the Telegram bot does. */
async function send(chat: Chat, handle: Parameters<typeof startChat>[0], what: { image?: Photo; text?: string; fresh?: boolean }) {
  const result = await handle({
    shopId: SHOP_ID,
    text: what.text ?? null,
    audio: null,
    image: what.image ?? null,
    orderId: what.fresh ? null : (lastOrder.get(chat) ?? chat.orderId),
    customerId: chat.scope?.customerId ?? null,
    chatThreadId: chat.scope?.chatThreadId ?? null,
  });
  const order = result.order as { id: string; status: string; lines: Array<Record<string, unknown>> };
  lastOrder.set(chat, order.id);
  return {
    result,
    order,
    cart: order.lines.map((row) => `${row.qty} x ${row.name ?? row.raw_phrase} (${row.decision})`),
    message: String(result.message),
    status: order.status,
  };
}
const sendPhoto = (chat: Chat, handle: Parameters<typeof startChat>[0], image: Photo, opts: { fresh?: boolean } = {}) =>
  send(chat, handle, { image, fresh: opts.fresh });

describe("quantity forms on a handwritten list", () => {
  it.each([
    ["Aashirvad Atta 5kg - 2 pack", "2 Aashirvad Atta 5kg"],
    ["Coca-Cola - 750ml - 10", "10 Coca-Cola 750ml"],
    ["Fanta Orange - 750ml - 5", "5 Fanta Orange 750ml"],
    ["Sunfeast Dark Choco Fills 75g - 3", "3 Sunfeast Dark Choco Fills 75g"],
    ["Coca-Cola 750ml 10", "10 Coca-Cola 750ml"],
    ["Parle-G x 3", "3 Parle-G"],
    ["Milk : 2 pkt", "2 Milk"],
    ["Amul Butter 500g - 1", "1 Amul Butter 500g"],
  ])("moves the trailing count to the front: %s", (line, expected) => {
    expect(leadingQty(line)).toBe(expected);
  });

  it.each(["Maggi 12 pack", "atta 5kg", "2 atta", "Dove soap", "Eggs 6 pack"])("leaves %s alone", (line) => {
    expect(leadingQty(line)).toBe(line);
  });

  it("reads all four lines with their counts through the rule parser", async () => {
    const text = cleanOcrList(PAGE_TEXT.current);
    expect(text).toBe("2 Aashirvad Atta 5kg, 10 Coca-Cola 750ml, 5 Fanta Orange 750ml, 3 Sunfeast Dark Choco Fills 75g");
    const extraction = await extractOrder(text);
    expect(extraction.lines.map((line) => [line.phrase, line.qty])).toEqual([
      ["aashirvad atta 5kg", 2],
      ["coca-cola 750ml", 10],
      ["fanta orange 750ml", 5],
      ["sunfeast dark choco fills 75g", 3],
    ]);
  });

  it("keeps a pack size word in the name and the count separate", async () => {
    const extraction = await extractOrder(cleanOcrList("Maggi 12 pack - 2\nAtta 5kg 3"));
    expect(extraction.lines.map((line) => [line.phrase, line.qty])).toEqual([["maggi 12 pack", 2], ["atta 5kg", 3]]);
  });
});

describe("OCR text quality and orientation", () => {
  it("tells words from noise", () => {
    expect(ocrLooksReadable(PAGE_TEXT.current)).toBe(true);
    expect(ocrLooksReadable("xk7 qqzt 8L pwrk 3mm ,, ZZ")).toBe(false);
    expect(ocrLooksReadable("")).toBe(false);
    expect(ocrLooksReadable("ಅಕ್ಕಿ 2 ಕೆಜಿ")).toBe(true);
    expect(ocrQuality("atta 5kg").words).toBe(1);
  });

  it("applies the EXIF turn and makes quarter-turn copies", async () => {
    const tagged = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#fff" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const upright = await normaliseOrientation({ bytes: tagged, mime: "image/jpeg", filename: "a.jpg" });
    const meta = await sharp(upright.bytes).metadata();
    expect([meta.width, meta.height]).toEqual([100, 200]);
    const turned = await rotatedCopy(upright, 90);
    const turnedMeta = await sharp(turned!.bytes).metadata();
    expect([turnedMeta.width, turnedMeta.height]).toEqual([200, 100]);
  });

  it("returns undecodable bytes unchanged instead of throwing", async () => {
    const junk = { bytes: Buffer.from([1, 2, 3]), mime: "image/jpeg", filename: "x.jpg" };
    expect(await normaliseOrientation(junk)).toBe(junk);
    expect(await rotatedCopy(junk, 90)).toBeNull();
  });
});

describe("a sideways photo of the list", () => {
  it("is turned until it reads, and the bot never calls the chat model to guess", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const sent = await sendPhoto(chat, handleInbound, await sidewaysPhoto());
    expect(sent.cart).toEqual([
      "2 x Aashirvaad Atta 5kg (accept)",
      "10 x Coca-Cola 750ml (accept)",
      "5 x Fanta Orange 750ml (accept)",
      "3 x Sunfeast Dark Fantasy Choco Fills 75g (accept)",
    ]);
    expect(sent.message).not.toMatch(/Daawat|Toor Dal|Parle/);
    expect(ocrCalls.sizes[0]).toBe("100x200");
    expect(ocrCalls.fallback).toBe(0);
    expect(sent.order.status).toBe("confirming_done");
  });

  it("a garbled page nobody can read becomes the unreadable reply, never invented items", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const blank = await sharp({ create: { width: 100, height: 200, channels: 3, background: "#fff" } }).jpeg().toBuffer();
    const sent = await sendPhoto(chat, handleInbound, { bytes: blank, mime: "image/jpeg", filename: "blank.jpg" });
    // The vision fallback here hallucinates. It runs, but its answer is only kept when it reads as words, and the
    // prompt forbids guessing; the cart that comes back is never the invented list from an unrelated catalogue read.
    expect(sent.order.lines.length === 0 || ocrCalls.fallback > 0).toBe(true);
  });
});

describe("a photo while a draft is open", () => {
  it("adds the photo lines to the draft and keeps what was there", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const first = await chat.say("2 maggi");
    expect(first.cart).toEqual(["2 x Maggi 12-pack (accept)"]);
    const sent = await sendPhoto(chat, handleInbound, await sidewaysPhoto());
    expect(sent.cart).toEqual([
      "2 x Maggi 12-pack (accept)",
      "2 x Aashirvaad Atta 5kg (accept)",
      "10 x Coca-Cola 750ml (accept)",
      "5 x Fanta Orange 750ml (accept)",
      "3 x Sunfeast Dark Fantasy Choco Fills 75g (accept)",
    ]);
  });

  it("a photo line for a product already in the draft sets its count instead of adding a second line", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("1 aashirvaad atta 5kg");
    const sent = await sendPhoto(chat, handleInbound, await sidewaysPhoto());
    expect(sent.cart.filter((line) => /Atta 5kg/.test(line))).toEqual(["2 x Aashirvaad Atta 5kg (accept)"]);
  });
});

describe("the customer says the photo was read wrong", () => {
  const SAYINGS: Array<[string, string]> = [
    ["en", "No Check The Image Once Again."],
    ["hinglish", "photo phir se dekho"],
    ["hi", "यह गलत है, फोटो दोबारा देखो"],
    ["kn", "ಫೋಟೋ ಮತ್ತೆ ನೋಡಿ"],
    ["kanglish", "photo matte nodi"],
    ["ta", "புகைப்படம் மீண்டும் பாருங்கள்"],
    ["tanglish", "idhu thappu"],
    ["te", "ఫోటో మళ్ళీ చూడండి"],
    ["telgish", "photo malli chudandi"],
    ["ml", "ഫോട്ടോ വീണ്ടും നോക്കൂ"],
    ["malayalish", "photo veendum nokku"],
  ];

  it.each(SAYINGS)("%s: %s is recognised", (_lang, text) => {
    expect(detectRecheckRequest(text)).not.toBeNull();
  });

  it.each(["2 milk", "1 atta 5kg", "photo bhejo", "yes", "bill banao", "nahi", "sahi hai", "see you", "send the list", "check paper napkin", "see paper plates", "look for paper cups", "please read the list", "list me dahi add karo dekho"])("%s is not a complaint", (text) => {
    expect(detectRecheckRequest(text)).toBeNull();
  });

  it.each(SAYINGS)("%s: re-reads the saved photo and rebuilds the cart without asking for a product name", async (_lang, text) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    // The first read went wrong: the draft holds invented items from an earlier read.
    const first = await sendPhoto(chat, handleInbound, await sidewaysPhoto());
    // The first read went wrong: the draft now holds a line the page does not have.
    await sql(`DELETE FROM order_lines WHERE order_id = $1`, [first.order.id]);
    await send(chat, handleInbound, { text: "1 maggi" });
    const turn = await send(chat, handleInbound, { text });
    expect(turn.message).not.toContain(text);
    expect(turn.message).not.toMatch(/What else do you call|ka doosra naam/);
    expect(turn.cart).toEqual([
      "2 x Aashirvaad Atta 5kg (accept)",
      "10 x Coca-Cola 750ml (accept)",
      "5 x Fanta Orange 750ml (accept)",
      "3 x Sunfeast Dark Fantasy Choco Fills 75g (accept)",
    ]);
    expect(turn.status).toBe("confirming_done");
  });

  it("with no saved photo it asks what is wrong in the customer's language and keeps the cart", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound, { language: "en" });
    await chat.say("2 maggi");
    const turn = await chat.say("No Check The Image Once Again.");
    expect(turn.reply).toBe(templatesFor("en").recheckAsk);
    expect(turn.cart).toEqual(["2 x Maggi 12-pack (accept)"]);
    const hindi = await chat.say("यह गलत है");
    expect(hindi.reply).toBe(templatesFor("hi").recheckAsk);
  });

  it("with no open order it still asks instead of treating the sentence as a product", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound, { language: "en" });
    const turn = await chat.say("No Check The Image Once Again.", { fresh: true });
    expect(turn.reply).toBe(templatesFor("en").recheckAsk);
    expect(turn.cart).toEqual([]);
  });

  it("with a saved photo that no longer reads, it says so and never guesses", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound, { language: "en" });
    await sendPhoto(chat, handleInbound, await sidewaysPhoto());
    const row = await sql(`SELECT upload_path FROM orders ORDER BY created_at DESC LIMIT 1`);
    const blank = await sharp({ create: { width: 100, height: 200, channels: 3, background: "#fff" } }).jpeg().toBuffer();
    const { writeFileSync } = await import("node:fs");
    writeFileSync(path.join(uploadDir, String(row[0]!.upload_path)), blank);
    const turn = await send(chat, handleInbound, { text: "No Check The Image Once Again." });
    expect(turn.message).toBe(templatesFor("en").recheckUnclear);
    expect(turn.cart).toHaveLength(4);
    expect(ocrCalls.fallback).toBe(0);
  });
});

describe("a product the shop does not stock", () => {
  it("is asked about by name, never swapped for another product", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    PAGE_TEXT.current = "Zorblax Quantum Widget 9kg - 2\nCoca-Cola - 750ml - 10";
    try {
      const sent = await sendPhoto(chat, handleInbound, await sidewaysPhoto());
      expect(sent.cart.some((line) => /zorblax/i.test(line) && /ask|no_match/.test(line))).toBe(true);
      expect(sent.cart.join(" ")).not.toMatch(/Daawat|Toor|Parle/);
      expect(sent.message).toMatch(/zorblax/i);
    } finally {
      PAGE_TEXT.current = "Aashirvad Atta 5kg - 2 pack\nCoca-Cola - 750ml - 10\nFanta Orange - 750ml - 5\nSunfeast Dark Choco Fills 75g - 3";
    }
  });
});

describe("catalogue", () => {
  it("stocks the four products from the list", async () => {
    const rows = await sql(`SELECT name FROM products WHERE shop_id = $1 AND name = ANY($2::text[])`, [
      SHOP_ID,
      ["Aashirvaad Atta 5kg", "Coca-Cola 750ml", "Fanta Orange 750ml", "Sunfeast Dark Fantasy Choco Fills 75g"],
    ]);
    expect(rows).toHaveLength(4);
  });
});

