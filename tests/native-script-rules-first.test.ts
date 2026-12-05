import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const chat = vi.hoisted(() => vi.fn());

vi.mock("../lib/sie", async () => {
  const actual = await vi.importActual<typeof import("../lib/sie")>("../lib/sie");
  return { ...actual, chat };
});

import { extractOrder } from "../lib/agent/extract";
import { rulesMatchConfidently } from "../lib/agent/match";
import { SieRequestError } from "../lib/sie";

/** The real 21-product catalogue, read from the seed so aliases stay in step with production. */
const seed = readFileSync("db/seed.sql", "utf8");
const catalogue = [...seed.matchAll(/'([A-Z0-9-]+)',\n\s+'([^']+)',\n\s+ARRAY\[([\s\S]*?)\],/g)].map((m, i) => ({
  id: `p${i}`,
  sku: m[1]!,
  name: m[2]!,
  aliases: [...m[3]!.matchAll(/'([^']*)'/g)].map((a) => a[1]!),
  unit: "pack",
  price_paise: 1000,
  on_hand: 9,
  supplier_id: "s1",
}));

// Production has script aliases saved by the variants backfill (മാഗി answered in 1.5s live). The seed does not.
const withBackfill = catalogue.map((p) => (p.sku === "MAGGI-12" ? { ...p, aliases: [...p.aliases, "മാഗി"] } : p));
let rows: typeof catalogue = withBackfill;
const query = vi.fn(async () => rows);

/** Mirrors what lib/orders.ts passes to extractOrder. */
const options = { rulesAreConfident: (lines: Array<{ phrase: string }>) => rulesMatchConfidently("shop", lines.map((l) => l.phrase), query as never) };

const modelAnswer = {
  content: JSON.stringify({ customer_name: null, lines: [{ phrase: "மேகி", gloss: "Maggi", normalized: "Maggi", qty: 2, unit: null }] }),
  finishReason: "stop",
  raw: {},
};

describe("native-script orders follow the same confidence rule as Latin", () => {
  beforeEach(() => {
    chat.mockReset();
    chat.mockResolvedValue(modelAnswer);
  });

  it("loads the full catalogue", () => {
    expect(catalogue).toHaveLength(21);
  });

  it.each([
    ["ಒಂದು ಪಾರ್ಲೆ-ಜಿ ಬೇಕು", [1]],
    ["ಎರಡು ಮ್ಯಾಗಿ ಮತ್ತು ಒಂದು ಹಾಲು ಬೇಕು", [2, 1]],
    ["दो मैगी और एक दूध चाहिए", [2, 1]],
    ["രണ്ട് മാഗി വേണം", [2]],
  ])("%s never calls the model", async (text, qtys) => {
    const result = await extractOrder(text, options);
    expect(chat).not.toHaveBeenCalled();
    expect(result.lines.map((line) => line.qty)).toEqual(qtys);
  });

  it("Malayalam 'മാഗി' with no saved alias is only a short sound-alike, so the model decides", async () => {
    rows = catalogue;
    try {
      await extractOrder("രണ്ട് മാഗി വേണം", options);
    } finally {
      rows = withBackfill;
    }
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it("calls the model for an unknown native word", async () => {
    await extractOrder("ಎರಡು ಕ್ಷಜ್ಞಕ ಬೇಕು", options);
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it("calls the model when one line is unknown among known ones", async () => {
    await extractOrder("ಎರಡು ಮ್ಯಾಗಿ ಮತ್ತು ಒಂದು ಕ್ಷಜ್ಞಕ ಬೇಕು", options);
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it("calls the model for mixed leftover text", async () => {
    await extractOrder("ಒಂದು ಪಾರ್ಲೆ-ಜಿ ಬೇಕು kya status hai", options);
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it("calls the model for a short sound-alike that would be a confirm question", async () => {
    const result = await extractOrder("இரண்டு மேகி வேண்டும்", options);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(result.lines[0]).toMatchObject({ qty: 2, normalized: "Maggi" });
  });

  it("keeps the rule lines when the model chain fails on an unsure line", async () => {
    chat.mockImplementation(async () => {
      throw new SieRequestError("down", 503);
    });
    const result = await extractOrder("இரண்டு மேகி வேண்டும்", options);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ qty: 2 });
  });

  it("goes to the model when the confidence check itself fails", async () => {
    await extractOrder("ஒரு மேகி வேண்டும்", { rulesAreConfident: async () => { throw new Error("db"); } });
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it("without a catalogue check, native script still goes to the model (unchanged default)", async () => {
    await extractOrder("ಒಂದು ಪಾರ್ಲೆ-ಜಿ ಬೇಕು");
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it("Latin lists are unchanged and skip the model", async () => {
    const result = await extractOrder("bhaiya 2 maggi, ek kilo cheeni, do parle g aur 1 dudh de dena", options);
    expect(chat).not.toHaveBeenCalled();
    expect(result.lines).toHaveLength(4);
  });
});
