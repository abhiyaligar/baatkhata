/**
 * Counter questions in the full inbound flow (transcript harness, SIE mocked): read-only answers that never touch
 * the cart, stock or money, mixed order + question messages, order status privacy and the add-offer follow-up.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, setStock, sql, startChat, SHOP_ID, scriptChat } from "./helpers/transcript";
import { templatesFor, type TemplateLanguage } from "../lib/reply-templates";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

async function orders() {
  return (await import("../lib/orders")) as unknown as { handleInbound: Parameters<typeof startChat>[0] };
}

beforeEach(async () => {
  await resetOrders();
  scriptChat(null);
});

async function snapshot() {
  const [lines, ordersRows, products, ledger] = await Promise.all([
    sql(`SELECT order_id, product_id, qty, decision, line_total_paise FROM order_lines ORDER BY id`),
    sql(`SELECT id, status, total_paise, language FROM orders ORDER BY id`),
    sql(`SELECT sku, on_hand FROM products ORDER BY sku`),
    sql(`SELECT count(*)::int AS n FROM stock_ledger`),
  ]);
  return JSON.stringify({ lines, ordersRows, products, ledger });
}

const maggi = async () => (await sql(`SELECT price_paise, on_hand FROM products WHERE sku = 'MAGGI-12'`))[0]!;

describe("stock and price questions", () => {
  it("in stock: DB stock and price, then a bare haan adds exactly 1", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    const row = await maggi();
    const before = await snapshot();
    const answer = await chat.say("maggi hai kya?");
    expect(answer.reply).toContain(String(row.on_hand));
    expect(answer.reply).toContain((Number(row.price_paise) / 100).toFixed(2));
    expect(answer.reply).toContain(templatesFor("hinglish").qOfferAdd);
    expect(await snapshot()).toBe(before);
    expect(answer.status).toBe("confirming_done");
    const added = await chat.say("haan");
    expect(added.cart).toEqual(["2 x Colgate Red 200g (accept)", "1 x Maggi 12-pack (accept)"]);
    expect(added.total).toBe((2 * 5500 + Number(row.price_paise)) / 100);
    expect(added.status).toBe("confirming_done");
    // Single use: a second haan is the existing "what else" behaviour.
    const again = await chat.say("haan");
    expect(again.cart).toEqual(added.cart);
    expect(again.reply).toContain(templatesFor("hinglish").askWhatElse);
  });

  it("a fresh chat with a stock question then haan starts an order with 1 maggi", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const answer = await chat.say("maggi hai kya?");
    expect(answer.status).toBe("");
    expect(answer.reply).toContain(templatesFor("hinglish").qOfferAdd);
    expect(await sql(`SELECT id FROM orders`)).toHaveLength(0);
    const added = await chat.say("haan");
    expect(added.cart).toEqual(["1 x Maggi 12-pack (accept)"]);
  });

  it("price question changes nothing", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 maggi");
    const before = await snapshot();
    const turn = await chat.say("maggi kitne ka hai?");
    expect(turn.reply).toContain("48.00");
    expect(turn.reply).not.toContain(templatesFor("hinglish").qOfferAdd);
    expect(await snapshot()).toBe(before);
    // price answers carry no offer: haan keeps its anything-else meaning
    const yes = await chat.say("haan");
    expect(yes.reply).toContain(templatesFor("hinglish").askWhatElse);
    expect(yes.cart).toEqual(["2 x Maggi 12-pack (accept)"]);
  });

  it("out of stock: substitutes from the group and no offer", async () => {
    const { handleInbound } = await orders();
    await setStock("MAGGI-12", 0);
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    const before = await snapshot();
    const turn = await chat.say("maggi hai kya?");
    expect(turn.reply).toContain(templatesFor("hinglish").qStockOut("Maggi 12-pack", []).split(" abhi")[0]);
    expect(turn.reply).not.toContain(templatesFor("hinglish").qOfferAdd);
    const group = await sql(`SELECT name FROM products WHERE substitute_group = 'noodles' AND sku <> 'MAGGI-12' AND on_hand > 0`);
    for (const row of group) expect(turn.reply).toContain(String(row.name));
    expect(await snapshot()).toBe(before);
    const yes = await chat.say("haan");
    expect(yes.cart).toEqual(["2 x Colgate Red 200g (accept)"]);
    expect(yes.reply).toContain(templatesFor("hinglish").askWhatElse);
  });

  it("an unknown product is not available, with no doosra naam loop", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("1 colgate");
    const before = await snapshot();
    const turn = await chat.say("unobtainium hai kya?");
    expect(turn.reply).toContain("unobtainium");
    expect(turn.reply).not.toMatch(/doosra naam|other name/i);
    expect(turn.status).toBe("confirming_done");
    expect(await snapshot()).toBe(before);
  });

  it("a generic word lists options with prices and does not ask again", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("atta hai kya?");
    expect(turn.reply).toMatch(/Aashirvaad/);
    expect(turn.reply).toMatch(/Fortune/);
    expect(turn.status).toBe("");
    expect(await sql(`SELECT id FROM orders`)).toHaveLength(0);
  });

  it("a question in an open cart leaves lines unchanged and bill still closes", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const first = await chat.say("2 colgate");
    const turn = await chat.say("dove soap kitne ka hai?");
    expect(turn.cart).toEqual(first.cart);
    expect(turn.total).toBe(first.total);
    const bill = await chat.say("bill");
    expect(bill.status).toBe("awaiting_payment_choice");
  });

  it("a negative or an item in between lapses the offer", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    await chat.say("maggi hai kya?");
    await chat.say("nahi");
    const yes = await chat.say("haan");
    expect(yes.cart.join()).not.toMatch(/Maggi/);
  });

  it("an item in between lapses the offer", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    await chat.say("maggi hai kya?");
    await chat.say("1 lux");
    const yes = await chat.say("haan");
    expect(yes.cart.join()).not.toMatch(/Maggi/);
    expect(yes.reply).toContain(templatesFor("hinglish").askWhatElse);
  });

  it("a live offer for a product that sold out meanwhile adds nothing", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    await chat.say("maggi hai kya?");
    await setStock("MAGGI-12", 0);
    const yes = await chat.say("haan");
    expect(yes.cart).toEqual(["2 x Colgate Red 200g (accept)"]);
  });
});

describe("questions in every order state", () => {
  async function heldChat() {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    await chat.say("bill");
    const held = await chat.say("counter");
    return { chat, held };
  }

  it("held_for_counter: fresh and with the old order id, no 409", async () => {
    const { chat, held } = await heldChat();
    expect(held.status).toBe("held_for_counter");
    const before = await snapshot();
    const old = await chat.say("maggi hai kya?");
    expect(old.reply).toContain("48.00");
    const fresh = await chat.say("maggi kitne ka?", { fresh: true });
    expect(fresh.reply).toContain("48.00");
    expect(await snapshot()).toBe(before);
    expect((await sql(`SELECT status FROM orders`)).map((row) => row.status)).toEqual(["held_for_counter"]);
  });

  it("held order then a bare haan after the offer starts a new order with 1 maggi", async () => {
    const { chat } = await heldChat();
    const offer = await chat.say("maggi hai kya?");
    expect(offer.reply).toContain(templatesFor("hinglish").qOfferAdd);
    const added = await chat.say("haan", { fresh: true });
    expect(added.cart).toEqual(["1 x Maggi 12-pack (accept)"]);
    expect((await sql(`SELECT status FROM orders ORDER BY created_at`)).map((row) => row.status)).toEqual(["held_for_counter", "confirming_done"]);
  });

  it("paid order: question answered, order stays paid", async () => {
    const { chat } = await heldChat();
    await sql(`UPDATE orders SET status = 'paid'`);
    const turn = await chat.say("atta ka rate");
    expect(turn.reply).toMatch(/Aashirvaad/);
    expect((await sql(`SELECT status FROM orders`))[0]!.status).toBe("paid");
  });

  it("awaiting_payment_choice: question answered, bill unchanged", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    const billed = await chat.say("bill");
    const before = await snapshot();
    const turn = await chat.say("maggi hai kya?");
    expect(turn.status).toBe(billed.status);
    expect(await snapshot()).toBe(before);
  });
});

describe("mixed messages", () => {
  it("2 maggi aur dove hai kya? adds maggi and answers about dove", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("2 maggi aur dove hai kya?");
    expect(turn.cart).toEqual(["2 x Maggi 12-pack (accept)"]);
    expect(turn.reply).toMatch(/Dove/);
    expect(turn.reply).not.toContain(templatesFor("hinglish").qOfferAdd);
    const saved = await sql(`SELECT body FROM messages WHERE direction = 'out' ORDER BY created_at DESC LIMIT 1`);
    expect(String(saved[0]!.body)).toMatch(/Dove/);
    expect(await sql(`SELECT id FROM order_lines`)).toHaveLength(1);
  });

  it("mid-cart: a mixed add and question", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    const turn = await chat.say("1 maggi aur dove kitne ka hai?");
    expect(turn.cart).toEqual(["2 x Colgate Red 200g (accept)", "1 x Maggi 12-pack (accept)"]);
    expect(turn.reply).toMatch(/Dove/);
  });

  it("Kannada and Telugu question fragments", async () => {
    const { handleInbound } = await orders();
    const kn = await startChat(handleInbound, { language: "kn" });
    const a = await kn.say("2 colgate, ಮ್ಯಾಗಿ ಇದೆಯಾ?");
    expect(a.cart).toEqual(["2 x Colgate Red 200g (accept)"]);
    expect(a.reply).toMatch(/\p{Script=Kannada}/u);
    expect(a.reply).toContain("48.00");
    const te = await startChat(handleInbound, { language: "te" });
    const b = await te.say("2 colgate, మ్యాగి ఎంత");
    expect(b.cart).toEqual(["2 x Colgate Red 200g (accept)"]);
    expect(b.reply).toContain("48.00");
    expect(b.reply).toMatch(/\p{Script=Telugu}/u);
  });
});

describe("order status and bill total", () => {
  it("bill kitna hua returns the cart total from the DB", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    const before = await snapshot();
    const turn = await chat.say("bill kitna hua?");
    expect(turn.reply).toContain("110.00");
    expect(await snapshot()).toBe(before);
    expect((await chat.say("bill")).status).toBe("awaiting_payment_choice");
  });

  it("the latest order of the customer is used and another customer never sees it", async () => {
    const { handleInbound } = await orders();
    const a = await startChat(handleInbound, { name: "Asha" });
    await a.say("1 maggi");
    await a.say("bill");
    await a.say("counter");
    await a.say("4 colgate", { fresh: true });
    const status = await a.say("mera order kahan hai?", { fresh: true });
    // latest order: 4 colgate = 220.00, still open
    expect(status.reply).toContain("220.00");
    expect(status.reply).not.toContain("48.00");

    const b = await startChat(handleInbound, { name: "Bala" });
    const other = await b.say("mera order kahan hai?");
    expect(other.reply).toBe(templatesFor("hinglish").qNoOrder);
    expect(other.reply).not.toContain("220.00");
    const bill = await b.say("bill kitna hua?", { fresh: true });
    expect(bill.reply).toBe(templatesFor("hinglish").qNoOrder);
  });

  it("a passed order id of another customer is rejected, not answered", async () => {
    const { handleInbound } = await orders();
    const a = await startChat(handleInbound, { name: "Asha" });
    const first = await a.say("2 colgate");
    const b = await startChat(handleInbound, { name: "Bala" });
    await expect(
      handleInbound({
        shopId: SHOP_ID,
        text: "mera order kahan hai?",
        audio: null,
        image: null,
        orderId: first.orderId,
        customerId: b.scope!.customerId,
        chatThreadId: b.scope!.chatThreadId,
      }),
    ).rejects.toThrow(/not found/i);
  });
});

describe("shop hours", () => {
  it("answers from shops.hours and says so when unset", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await sql(`UPDATE shops SET hours = NULL WHERE id = $1`, [SHOP_ID]);
    const unknown = await chat.say("dukaan kab tak khula hai?");
    expect(unknown.reply).toBe(templatesFor("hinglish").qHoursUnknown);
    await sql(`UPDATE shops SET hours = '9am to 9pm' WHERE id = $1`, [SHOP_ID]);
    const known = await chat.say("dukaan kab tak khula hai?");
    expect(known.reply).toBe(templatesFor("hinglish").qHours("9am to 9pm"));
  });
});

describe("bare haan without a question offer keeps its meaning", () => {
  it("still asks what else (PR 99/100)", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    const yes = await chat.say("haan");
    expect(yes.cart).toEqual(["2 x Colgate Red 200g (accept)"]);
    expect(yes.reply).toContain(templatesFor("hinglish").askWhatElse);
  });
});

describe("model path", () => {
  const phrasing = "kya woh maggi wala packet aaj mil payega?";

  it("an unrecognised phrasing is classified by the model and answered from the DB", async () => {
    const { handleInbound } = await orders();
    const calls = scriptChat(() => ({ intent: "stock", product_phrase: "maggi" }));
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    const turn = await chat.say(phrasing);
    expect(calls.count).toBe(1);
    expect(turn.reply).toContain("48.00");
    expect(turn.cart).toEqual(["2 x Colgate Red 200g (accept)"]);
  });

  it("with the model unreachable the text falls through to the order flow", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say(phrasing);
    expect(turn.raw.question).toBeUndefined();
    expect(turn.reply).not.toContain("48.00");
    expect(turn.status).not.toBe("");
  });

  it("ordinary orders make no model call", async () => {
    const { handleInbound } = await orders();
    const calls = scriptChat(() => ({ intent: "stock", product_phrase: "maggi" }));
    const chat = await startChat(handleInbound);
    await chat.say("2 maggi, 1 colgate");
    await chat.say("bill");
    expect(calls.count).toBe(0);
  });
});

describe("stock question in all 11 languages", () => {
  const cases: Array<[TemplateLanguage, string, RegExp | null]> = [
    ["en", "is maggi available?", null],
    ["hinglish", "maggi hai kya?", null],
    ["hi", "मैगी उपलब्ध है", /\p{Script=Devanagari}/u],
    ["kn", "ಮ್ಯಾಗಿ ಇದೆಯಾ?", /\p{Script=Kannada}/u],
    ["kanglish", "maggi ide ya?", null],
    ["ta", "மேகி இருக்கா?", /\p{Script=Tamil}/u],
    ["tanglish", "maggi irukka?", null],
    ["te", "మ్యాగి ఉన్నాయా?", /\p{Script=Telugu}/u],
    ["telgish", "maggi unnaya?", null],
    ["ml", "മാഗി ഉണ്ടോ?", /\p{Script=Malayalam}/u],
    ["malayalish", "maggi undo?", null],
  ];
  it.each(cases)("%s: %s", async (language, text, script) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound, { language });
    const row = await maggi();
    const before = await snapshot();
    const turn = await chat.say(text);
    const expected = templatesFor(language).qStockIn("Maggi 12-pack", String(row.on_hand), (Number(row.price_paise) / 100).toFixed(2));
    expect(turn.reply).toContain(expected.split(",")[0]!.split("।")[0]!);
    expect(turn.reply).toContain(String(row.on_hand));
    expect(turn.reply).toContain("48.00");
    expect(turn.reply).toContain(templatesFor(language).qOfferAdd);
    if (script) expect(turn.reply).toMatch(script);
    expect(await snapshot()).toBe(before);
  });
});
