/**
 * A generic category word ("atta", "dal", "soap", "biscuit") shared by several in-stock SKUs of one
 * substitute group always asks which one, whatever path matched it and wherever the sentence puts it.
 * Bare milk keeps its Amul default. Transcript harness: tests/helpers/transcript.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, setStock, sql, startChat } from "./helpers/transcript";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

async function orders() {
  return (await import("../lib/orders")) as unknown as { handleInbound: Parameters<typeof startChat>[0] };
}

beforeEach(async () => {
  await resetOrders();
  // Production ATTA-5 carries owner-added generic aliases on top of the seed ones.
  await sql(
    `UPDATE products SET aliases = aliases || ARRAY['atta 5 kilo wala', 'आटा 5 किलो', 'ಆಟಾ']::text[] WHERE sku = 'ATTA-5'`,
  );
});

const asks = (turn: { status: string; reply: string }, ...names: RegExp[]) => {
  expect(turn.status).toBe("needs_clarification");
  for (const name of names) expect(turn.reply).toMatch(name);
};

describe("generic category words ask which one", () => {
  it("1 bread aur 1 atta", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("1 bread aur 1 atta");
    // The unknown bread is asked first; the atta line is held as a which-one question, not auto-added.
    expect(turn.status).toBe("needs_clarification");
    expect(turn.cart).toEqual(["1 x bread (no_match)", "1 x atta (ask)"]);
    const next = await chat.say("skip");
    asks(next, /Aashirvaad Atta 5kg/, /Fortune Chakki Fresh Atta 5kg/);
  });

  it.each([
    ["1 atta", /Aashirvaad/, /Fortune/],
    ["ek atta", /Aashirvaad/, /Fortune/],
    ["thoda atta bhi", /Aashirvaad/, /Fortune/],
    ["5kg atta", /Aashirvaad/, /Fortune/],
    ["1 aata", /Aashirvaad/, /Fortune/],
    ["1 आटा", /Aashirvaad/, /Fortune/],
    ["1 dal", /Tata Sampann/, /MTR/],
    ["1 soap", /Dove/, /Lux/],
    ["2 biscuit", /Parle-G/, /Good Day/],
  ])("%s", async (text, a, b) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    asks(await chat.say(text), a, b);
  });

  it("thoda atta bhi inside the long list", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("bhaiya 2 maggi, 1 kg cheeni, do parle g, 1 dudh aur ek toothbrush colgate wala, aur thoda atta bhi");
    asks(turn, /Aashirvaad/, /Fortune/);
    expect(turn.cart.some((line) => /Atta/.test(line) && /accept/.test(line))).toBe(false);
    expect(turn.cart.some((line) => /Amul Taaza milk.*accept/.test(line))).toBe(true);
    const answered = await chat.say("fortune");
    expect(answered.cart.some((line) => /Fortune Chakki Fresh Atta 5kg/.test(line))).toBe(true);
  });

  it("a follow-up add asks too", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 maggi");
    const turn = await chat.say("aur 1 atta bhi");
    asks(turn, /Aashirvaad/, /Fortune/);
  });

  it("asks even when the generic alias is on one SKU only and the other lacks it", async () => {
    const { handleInbound } = await orders();
    const before = (await sql(`SELECT name, aliases FROM products WHERE sku = 'ATTA-FORTUNE'`))[0]!;
    await sql(`UPDATE products SET name = 'Fortune Chakki Fresh 5kg', sku = 'FORTUNE-5', aliases = ARRAY['fortune chakki']::text[] WHERE sku = 'ATTA-FORTUNE'`);
    try {
      const chat = await startChat(handleInbound);
      asks(await chat.say("1 atta"), /Aashirvaad/, /Fortune/);
    } finally {
      await sql(`UPDATE products SET name = $1, sku = 'ATTA-FORTUNE', aliases = $2 WHERE sku = 'FORTUNE-5'`, [before.name, before.aliases]);
    }
  });

  it("does not ask when the other SKU is out of stock", async () => {
    const { handleInbound } = await orders();
    await setStock("ATTA-FORTUNE", 0);
    const chat = await startChat(handleInbound);
    const turn = await chat.say("1 atta");
    expect(turn.cart).toEqual(["1 x Aashirvaad Atta 5kg (accept)"]);
  });
});

describe("brand words and bare milk match directly", () => {
  it.each([
    ["2 aashirvaad atta", "2 x Aashirvaad Atta 5kg (accept)"],
    ["1 fortune wala atta", "1 x Fortune Chakki Fresh Atta 5kg (accept)"],
    ["1 fortune atta", "1 x Fortune Chakki Fresh Atta 5kg (accept)"],
    ["1 dudh", "1 x Amul Taaza milk 1L (accept)"],
    ["1 milk", "1 x Amul Taaza milk 1L (accept)"],
  ])("%s", async (text, line) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say(text);
    expect(turn.cart).toEqual([line]);
  });
});
