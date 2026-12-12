/** Pack size in the phrase picks the matching sibling ("ek dozen ande" is one Eggs 12 pack). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, startChat } from "./helpers/transcript";
import { packSizeOfName, packSizeOfPhrase, pickByPackSize, qtyFromPhraseWeight } from "../lib/agent/pack-size";
import type { CatalogProduct } from "../lib/agent/match";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

async function orders() {
  return (await import("../lib/orders")) as unknown as { handleInbound: Parameters<typeof startChat>[0] };
}

beforeEach(resetOrders);

const product = (id: string, name: string, group = "atta"): CatalogProduct => ({
  id, sku: id, name, aliases: [], unit: "pcs", pricePaise: 100, onHand: 5, supplierId: "s", substituteGroup: group,
});

describe("pack size parsing", () => {
  it.each([
    ["Eggs 6 pack", { kind: "count", value: 6 }],
    ["Eggs 12 pack", { kind: "count", value: 12 }],
    ["Maggi 12-pack", { kind: "count", value: 12 }],
    ["Egg tray 30 pcs", { kind: "count", value: 30 }],
    ["Atta 5kg", { kind: "weight", value: 5000 }],
    ["Atta 10 kg", { kind: "weight", value: 10000 }],
    ["Sugar 500g", { kind: "weight", value: 500 }],
    ["Milk 1L", { kind: "volume", value: 1000 }],
    ["Oil 500ml", { kind: "volume", value: 500 }],
    ["Lux soap", null],
  ])("name %s", (name, size) => expect(packSizeOfName(name)).toEqual(size));

  it.each([
    ["dozen ande", { kind: "count", value: 12 }],
    ["darjan anda", { kind: "count", value: 12 }],
    ["darzan ande", { kind: "count", value: 12 }],
    ["half dozen ande", { kind: "count", value: 6 }],
    ["aadha darjan ande", { kind: "count", value: 6 }],
    ["6 wala ande", { kind: "count", value: 6 }],
    ["30 wala tray", { kind: "count", value: 30 }],
    ["atta 10kg", { kind: "weight", value: 10000 }],
    ["ande", null],
  ])("phrase %s", (phrase, size) => expect(packSizeOfPhrase(phrase)).toEqual(size));
});

describe("pickByPackSize", () => {
  const a5 = product("a5", "Aashirvaad Atta 5kg");
  const a10 = product("a10", "Aashirvaad Atta 10kg");
  const candidates = [a5, a10].map((item) => ({ product: item, score: 0.8 }));

  it("atta 5kg vs 10kg picks by the stated weight", () => {
    expect(pickByPackSize("atta 10kg", a5, candidates)?.id).toBe("a10");
    expect(pickByPackSize("atta 5 kg", a5, candidates)?.id).toBe("a5");
  });

  it("returns null with no stated size, no match, or two siblings of that size", () => {
    expect(pickByPackSize("atta", a5, candidates)).toBeNull();
    expect(pickByPackSize("atta 20kg", a5, candidates)).toBeNull();
    const twin = product("t5", "Annapurna Atta 5kg");
    expect(pickByPackSize("atta 5kg", a5, [...candidates, { product: twin, score: 0.8 }])).toBeNull();
  });

  it("never crosses substitute groups", () => {
    const rice = product("r5", "Rice 5kg", "rice");
    expect(pickByPackSize("atta 5kg", a10, [{ product: rice, score: 0.8 }])).toBeNull();
  });
});

describe("eggs in a chat", () => {
  it.each([
    ["ek dozen ande", ["1 x Eggs 12 pack (accept)"]],
    ["dozen ande", ["1 x Eggs 12 pack (accept)"]],
    ["2 dozen ande", ["2 x Eggs 12 pack (accept)"]],
    ["1 dozen eggs", ["1 x Eggs 12 pack (accept)"]],
    ["ek darjan anda", ["1 x Eggs 12 pack (accept)"]],
    ["half dozen ande", ["1 x Eggs 6 pack (accept)"]],
    ["aadha darjan ande", ["1 x Eggs 6 pack (accept)"]],
    ["6 wala ande", ["1 x Eggs 6 pack (accept)"]],
    ["12 wala ande", ["1 x Eggs 12 pack (accept)"]],
    ["maggi 12 wala box", ["1 x Maggi 12-pack (accept)"]],
  ])("%s", async (text, cart) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say(text);
    expect(turn.cart).toEqual(cart);
    expect(turn.status).toBe("confirming_done");
  });

  it("a bare 'ande' still asks which pack", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("2 ande");
    expect(turn.status).toBe("needs_clarification");
    expect(turn.reply).toMatch(/Eggs 6 pack/);
    expect(turn.reply).toMatch(/Eggs 12 pack/);
  });
});

describe("qtyFromPhraseWeight", () => {
  it("2 kilo against a 1kg pack is quantity 2", () => {
    expect(qtyFromPhraseWeight("2 kilo rice", "India Gate Classic Rice 1kg", 1)).toBe(2);
    expect(qtyFromPhraseWeight("500 ml x 2", "Milk 250ml", 1)).toBe(2);
  });
  it("leaves single packs, mismatched sizes, counts and explicit counts alone", () => {
    expect(qtyFromPhraseWeight("1 kilo rice", "Rice 1kg", 1)).toBe(1);
    expect(qtyFromPhraseWeight("5 kilo atta", "Atta 5kg", 1)).toBe(1);
    expect(qtyFromPhraseWeight("2 kilo atta", "Atta 5kg", 1)).toBe(1);
    expect(qtyFromPhraseWeight("2 kilo rice", "Rice 1kg", 3)).toBe(3);
    expect(qtyFromPhraseWeight("dozen ande", "Eggs 12 pack", 1)).toBe(1);
    expect(qtyFromPhraseWeight("2 kilo rice", "Parle-G", 1)).toBe(1);
  });
});
