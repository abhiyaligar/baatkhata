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
  it("1 kulfi aur 1 atta", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("1 kulfi aur 1 atta");
    // The unknown kulfi is asked first; the atta line is held as a which-one question, not auto-added.
    expect(turn.status).toBe("needs_clarification");
    expect(turn.cart).toEqual(["1 x kulfi (no_match)", "1 x atta (ask)"]);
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
    // A tie across the oil group lists the options by name: Dhara, Engine, Fortune Groundnut, Fortune Rice Bran.
    ["oil", /Dhara Kachi Ghani Mustard Oil/, /Engine Mustard Oil/],
    ["1 oil", /Dhara Kachi Ghani Mustard Oil/, /Engine Mustard Oil/],
  ])("%s", async (text, a, b) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    asks(await chat.say(text), a, b);
  });

  it("the photo text 1 atta 5kg, oil, 2 biscuits asks which oil", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("1 atta 5kg, oil, 2 biscuits");
    expect(turn.status).toBe("needs_clarification");
    expect(turn.cart.some((line) => /oil \(ask\)/.test(line))).toBe(true);
    const seen: string[] = [turn.reply];
    for (let i = 0; i < 4 && !/Engine Mustard Oil/.test(seen.join("\n")); i += 1) {
      seen.push((await chat.say("skip")).reply);
    }
    const text = seen.join("\n");
    expect(text).toMatch(/Engine Mustard Oil/);
    expect(text).toMatch(/Dhara Kachi Ghani Mustard Oil/);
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

  it("does not ask when the other SKUs are out of stock", async () => {
    const { handleInbound } = await orders();
    for (const row of await sql(`SELECT sku FROM products WHERE substitute_group = 'atta' AND sku <> 'ATTA-5'`)) {
      await setStock(String(row.sku), 0);
    }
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

describe("askForGenericWord on the shapes the live counter returned", () => {
  const product = (id: string, name: string, aliases: string[]) => ({
    id, sku: id, name, aliases, unit: "bottle", pricePaise: 100, onHand: 5, supplierId: "s", substituteGroup: "oil",
  });
  const mustard = product("OIL-MUST", "Engine Mustard Oil 1L", ["mustard oil"]);
  const sun = product("OIL-SUN", "Fortune Sunflower Oil 1L", ["sunflower oil"]);

  it("turns a single-candidate ask for oil into a which-one list", async () => {
    const { askForGenericWord } = await import("../lib/agent/match");
    const single = {
      kind: "ask" as const, product: null, confidence: 0.6, reason: "close: Engine Mustard Oil 1L",
      candidates: [{ product: mustard, score: 0.6 }],
    };
    const out = askForGenericWord("oil", single, [mustard, sun]);
    expect(out.kind).toBe("ask");
    expect(out.candidates.map((row) => row.product.sku).sort()).toEqual(["OIL-MUST", "OIL-SUN"]);
  });

  it("turns a no_match for oil into a which-one list, but leaves other words alone", async () => {
    const { askForGenericWord } = await import("../lib/agent/match");
    const none = { kind: "no_match" as const, product: null, confidence: null, reason: "x", candidates: [] };
    expect(askForGenericWord("oil", none, [mustard, sun]).candidates).toHaveLength(2);
    expect(askForGenericWord("bread", none, [mustard, sun]).kind).toBe("no_match");
  });
});
