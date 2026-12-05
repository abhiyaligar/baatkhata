/**
 * Stock questions about generic words (milk in every script, oil, rice, soap, dal, tea, sugar) list the in-stock
 * options like "atta hai kya?" does. Orders keep bare milk -> Amul.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, startChat, scriptChat } from "./helpers/transcript";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

async function orders() {
  return (await import("../lib/orders")) as unknown as { handleInbound: Parameters<typeof startChat>[0] };
}

beforeEach(async () => {
  await resetOrders();
  scriptChat(null);
});

const MILK = [
  "दूध है क्या?",
  "ಹಾಲು ಇದೆಯಾ?",
  "பால் இருக்கா?",
  "పాలు ఉన్నాయా?",
  "പാൽ ഉണ്ടോ?",
  "doodh hai kya?",
  "dudh hai kya?",
  "milk hai kya?",
  "paal irukka?",
  "paalu unda?",
  "haalu ideya?",
];

describe("milk stock questions in every script", () => {
  for (const text of MILK) {
    it(text, async () => {
      const { handleInbound } = await orders();
      const chat = await startChat(handleInbound);
      const turn = await chat.say(text);
      expect(turn.status).toBe("");
      expect(turn.reply).toMatch(/Amul/);
      expect(turn.reply).toMatch(/Mother Dairy/);
    });
  }
});

describe("not milk", () => {
  it("पानी is not milk", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("पानी है क्या?");
    expect(turn.reply).not.toMatch(/Amul Taaza milk|Mother Dairy/);
  });
});

describe("other generic words", () => {
  const listed: Array<[string, RegExp]> = [
    ["tel", /Fortune/], ["ennai", /Fortune/], ["oil", /Engine/],
    ["sabun", /Lux/], ["soap", /Dove/],
    ["dal", /MTR/], ["bele", /MTR/], ["paruppu", /MTR/], ["pappu", /MTR/], ["parippu", /MTR/],
    ["chawal", /India Gate|Daawat/], ["akki", /India Gate|Daawat/], ["arisi", /India Gate|Daawat/],
    ["biyyam", /India Gate|Daawat/], ["ari", /India Gate|Daawat/], ["rice", /India Gate|Daawat/],
    ["chai", /Tata Tea/], ["tea", /Tata Tea/],
    ["chini", /Madhur Sugar/], ["sakkare", /Madhur Sugar/], ["sugar", /Madhur Sugar/],
  ];
  for (const [word, expected] of listed) {
    it(`${word} hai kya?`, async () => {
      const { handleInbound } = await orders();
      const chat = await startChat(handleInbound);
      const turn = await chat.say(`${word} hai kya?`);
      expect(turn.reply).toMatch(expected);
      expect(turn.reply).not.toMatch(/nahi mila|doosra naam/);
    });
  }
});

describe("orders keep bare milk -> Amul", () => {
  it("2 milk adds Amul without asking", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("2 milk");
    expect(turn.cart).toEqual(["2 x Amul Taaza milk 1L (accept)"]);
  });
});

describe("short Latin questions answer in the customer's language", () => {
  const stock: Array<[string, string]> = [
    ["maggi ide na?", "kanglish"],
    ["maggi ideya?", "kanglish"],
    ["maggi irukka?", "tanglish"],
    ["maggi unda?", "telgish"],
    ["maggi undo?", "malayalish"],
  ];
  for (const [text, language] of stock) {
    it(`${text} -> ${language}`, async () => {
      const { handleInbound } = await orders();
      const chat = await startChat(handleInbound);
      const turn = await chat.say(text);
      const { templatesFor } = await import("../lib/reply-templates");
      const t = templatesFor(language as never);
      expect(turn.reply).toContain(t.qOfferAdd);
      expect(turn.reply).not.toContain(templatesFor("hinglish").qOfferAdd);
    });
  }
  const price: Array<[string, string]> = [
    ["lux soap evvalavu?", "tanglish"],
    ["lux soap entha?", "telgish"],
    ["lux soap ethra?", "malayalish"],
  ];
  for (const [text, language] of price) {
    it(`${text} -> ${language}`, async () => {
      const { handleInbound } = await orders();
      const chat = await startChat(handleInbound);
      const turn = await chat.say(text);
      const { templatesFor } = await import("../lib/reply-templates");
      expect(turn.reply).toBe(templatesFor(language as never).qPrice("Lux soap", "₹40.00", "pcs"));
    });
  }
});
