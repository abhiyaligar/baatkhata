/**
 * Transcript tests for the live-test order-flow issues 1, 2, 3, 6, 7, 8, 9.
 * Each test drives lib/orders.ts handleInbound turn by turn against an in-memory Postgres (PGlite with the
 * real migrations and seed) with the SIE mocked. See tests/helpers/transcript.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, setStock, sql, startChat, type Turn } from "./helpers/transcript";
import { parseListByRules } from "../lib/agent/rule-parse";
import { normalizeSpokenList } from "../lib/agent/extract";
import { aliasHitScore, isMatchStopword } from "../lib/agent/alias-match";
import { parseQtyEdit, parseRemoveTargets } from "../lib/cart-edit";
import { isFinishPhrase, isPaymentClaimText } from "../lib/payment-choice";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

async function orders() {
  return (await import("../lib/orders")) as unknown as {
    handleInbound: Parameters<typeof startChat>[0];
    payOrder: (orderId: string, method: "counter" | "upi") => Promise<Record<string, unknown>>;
  };
}

const names = (turn: Turn) => turn.cart.map((line) => line.replace(/ \((?:accept|part_fill|hold|ask|no_match)\)$/, ""));
const has = (turn: Turn, text: string) => turn.cart.some((line) => line.includes(text));

beforeEach(resetOrders);

describe("issue 1: edits while a which-one question is pending", () => {
  it("adds, removes and bills the cart while the soap question stays open", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const first = await chat.say("bhaiya 2 maggi, 1 kg cheeni, do parle g, 1 amul milk aur ek soap");
    expect(first.status).toBe("needs_clarification");
    expect(first.reply).toMatch(/Dove Beauty Bar/);
    expect(names(first)).toContain("2 x Maggi 12-pack");

    const add = await chat.say("ek maggi aur add karo");
    expect(names(add)).toContain("3 x Maggi 12-pack");
    expect(add.status).toBe("needs_clarification");
    expect(add.reply).toMatch(/Dove Beauty Bar/);

    const remove = await chat.say("dudh hata do");
    expect(has(remove, "Amul Taaza milk")).toBe(false);
    expect(remove.status).toBe("needs_clarification");

    const bill = await chat.say("bas bill bana do");
    // The unresolved soap is dropped with a notice; the edits are in the cart.
    expect(has(bill, "Amul Taaza milk")).toBe(false);
    expect(names(bill)).toContain("3 x Maggi 12-pack");
    expect(bill.status).toBe("awaiting_payment_choice");
    expect(bill.reply).not.toMatch(/Amul/);
    expect(bill.reply).toMatch(/3 Maggi 12-pack/);
    expect(bill.total).toBe(219);
  });

  it("the verbatim live sentence: edits apply even with several open questions", async () => {
    const { handleInbound } = await orders();
    await setStock("BRUSH", 0);
    const chat = await startChat(handleInbound);
    const first = await chat.say("bhaiya 2 maggi, 1 kg cheeni, do parle g, 1 dudh aur ek toothbrush colgate wala, aur ek soap");
    expect(first.status).toBe("needs_clarification");
    const add = await chat.say("ek maggi aur add karo");
    expect(names(add)).toContain("3 x Maggi 12-pack");
    const remove = await chat.say("dudh hata do");
    expect(remove.cart.some((line) => /milk/i.test(line))).toBe(false);
    expect(names(remove)).toContain("3 x Maggi 12-pack");
  });
});

describe("issue 2: remove / cancel of the pending line, then close", () => {
  it("remove the soap drops the pending line and picks no option; thats it closes the bill", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const first = await chat.say("can I get two packs of maggi and a soap");
    expect(first.status).toBe("needs_clarification");
    expect(first.reply).toMatch(/Dove Beauty Bar|Lux soap/);
    const removed = await chat.say("remove the soap");
    expect(removed.status).toBe("confirming_done");
    expect(names(removed)).toEqual(["2 x Maggi 12-pack"]);
    expect(removed.total).toBe(96);
    const closed = await chat.say("thats it");
    expect(closed.status).toBe("awaiting_payment_choice");
    expect(closed.total).toBe(96);
    expect(names(closed)).toEqual(["2 x Maggi 12-pack"]);
  });

  it("a chosen soap survives thats it (the 88 to 48 subtotal flip)", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("can I get two packs of maggi and a soap");
    const chosen = await chat.say("lux");
    expect(chosen.status).toBe("confirming_done");
    expect(chosen.total).toBe(136);
    const closed = await chat.say("thats it");
    expect(closed.status).toBe("awaiting_payment_choice");
    expect(closed.total).toBe(136);
    expect(names(closed)).toEqual(["2 x Maggi 12-pack", "1 x Lux soap"]);
  });

  it("an exact two-word brand hit (a dove soap) is not a Dove or Lux question, and remove works on it", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const first = await chat.say("can I get two packs of maggi and a dove soap");
    expect(first.status).toBe("confirming_done");
    expect(names(first)).toEqual(["2 x Maggi 12-pack", "1 x Dove Beauty Bar"]);
    const removed = await chat.say("remove the soap");
    expect(names(removed)).toEqual(["2 x Maggi 12-pack"]);
    const closed = await chat.say("thats it");
    expect(closed.status).toBe("awaiting_payment_choice");
    expect(closed.total).toBe(96);
  });

  it("cancel / skip drop only the pending line", async () => {
    const { handleInbound } = await orders();
    for (const word of ["skip", "cancel", "hata do", "nahi chahiye"]) {
      await resetOrders();
      const chat = await startChat(handleInbound);
      await chat.say("2 maggi aur 1 soap");
      const dropped = await chat.say(word);
      expect(names(dropped)).toEqual(["2 x Maggi 12-pack"]);
    }
  });

  it.each(["thats it", "that's it", "that is it"])("%s is a finish phrase", (text) => {
    expect(isFinishPhrase(text)).toBe(true);
  });
});

describe("issue 3: quantity edits and the verb stop list", () => {
  const edits: Array<[string, number]> = [
    ["2 kar do", 2],
    ["2 karo", 2],
    ["make it 2", 2],
    ["sirf 2", 2],
    ["eradu madi", 2],
    ["rendu podu", 2],
    ["lux 2 kar do", 2],
    ["२ कर दो", 2],
    ["ಎರಡು ಮಾಡಿ", 2],
    ["இரண்டு போடு", 2],
    ["రెండు చేయి", 2],
  ];
  it.each(edits)("%s sets the newest line to %i", async (text, qty) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("3 lux soap");
    const turn = await chat.say(text);
    expect(names(turn)).toEqual([`${qty} x Lux soap`]);
    expect(turn.cart.some((line) => /Sugar/i.test(line))).toBe(false);
  });

  it("ek aur / one more / aur ek maggi add to the line instead of replacing it", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 maggi aur 3 lux soap");
    expect(names(await chat.say("ek aur"))).toEqual(["2 x Maggi 12-pack", "4 x Lux soap"]);
    expect(names(await chat.say("one more"))).toEqual(["2 x Maggi 12-pack", "5 x Lux soap"]);
    expect(names(await chat.say("aur ek maggi"))).toEqual(["3 x Maggi 12-pack", "5 x Lux soap"]);
    expect(names(await chat.say("maggi 5 kar do"))).toEqual(["5 x Maggi 12-pack", "5 x Lux soap"]);
  });

  it("an edit naming a product that is not in the cart adds it with that count", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("3 lux soap");
    expect(names(await chat.say("maggi 3 kar do"))).toEqual(["3 x Lux soap", "3 x Maggi 12-pack"]);
  });

  it("works at the pay step and during a pending question", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("3 lux soap");
    await chat.say("bas");
    const pay = await chat.say("2 kar do");
    expect(names(pay)).toEqual(["2 x Lux soap"]);

    const second = await startChat(handleInbound);
    await second.say("2 maggi aur 1 soap");
    const pending = await second.say("3 kar do");
    expect(pending.status).toBe("needs_clarification");
    const answered = await second.say("lux");
    expect(names(answered)).toEqual(["2 x Maggi 12-pack", "3 x Lux soap"]);
  });

  it("short verbs never match a product", () => {
    for (const word of ["kar", "karo", "kardo", "do", "de", "madi", "podu", "cheyyi", "maadi", "kijiye", "कर", "ಮಾಡಿ"]) {
      expect(isMatchStopword(word)).toBe(true);
      expect(aliasHitScore(word, "sakkare shakkar chakkar")).toBe(0);
    }
    expect(aliasHitScore("2 kar do", "madhur sugar shakkar")).toBe(0);
  });

  it("parses the edit forms", () => {
    expect(parseQtyEdit("2 kar do")).toEqual({ kind: "set", qty: 2, target: "" });
    expect(parseQtyEdit("maggi 3 kar do")).toEqual({ kind: "set", qty: 3, target: "maggi" });
    expect(parseQtyEdit("ek aur")).toEqual({ kind: "add", qty: 1, target: "" });
    expect(parseQtyEdit("aur ek maggi")).toEqual({ kind: "add", qty: 1, target: "maggi" });
    expect(parseQtyEdit("2 maggi aur 1 milk")).toBeNull();
    expect(parseQtyEdit("bas")).toBeNull();
    expect(parseQtyEdit("aur")).toBeNull();
    expect(parseRemoveTargets("dudh hata do")).toEqual(["milk"]);
    expect(parseRemoveTargets("remove the soap")).toEqual(["soap"]);
    expect(parseRemoveTargets("hata do")).toEqual([]);
  });
});

describe("issue 6: English number words and containers", () => {
  it("two packs of maggi and a dove soap is 2 Maggi and 1 Dove", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("can I get two packs of maggi and a dove soap");
    expect(names(turn)).toEqual(["2 x Maggi 12-pack", "1 x Dove Beauty Bar"]);
  });

  const cases: Array<[string, number, string]> = [
    ["one maggi", 1, "maggi"],
    ["two maggi", 2, "maggi"],
    ["three packets of maggi", 3, "maggi"],
    ["four pieces of parle g", 4, "parle g"],
    ["five bottles of sunflower oil", 5, "sunflower oil"],
    ["six packs of maggi", 6, "maggi"],
    ["seven maggi", 7, "maggi"],
    ["eight maggi", 8, "maggi"],
    ["nine maggi", 9, "maggi"],
    ["ten packs of maggi", 10, "maggi"],
    ["a dove soap", 1, "dove soap"],
    ["an atta", 1, "atta"],
    ["a couple of maggi", 2, "maggi"],
    ["can I get two packs of maggi", 2, "maggi"],
    ["I would like three pieces of lux", 3, "lux"],
  ];
  it.each(cases)("%s -> %i x %s", (text, qty, phrase) => {
    const parsed = parseListByRules(normalizeSpokenList(text));
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.lines[0]!.qty).toBe(qty);
    expect(parsed.lines[0]!.phrase).toBe(phrase);
  });

  it("kg of keeps the pack size on the phrase", () => {
    const parsed = parseListByRules(normalizeSpokenList("2 kg of sugar"));
    expect(parsed.lines[0]!.phrase).toBe("2 kg sugar");
  });
});

describe("issue 7: category word excludes the other category", () => {
  it("toothbrush colgate wala is the Colgate toothbrush, out of stock, with Oral-B offered", async () => {
    const { handleInbound } = await orders();
    await setStock("BRUSH", 0);
    const chat = await startChat(handleInbound);
    const turn = await chat.say("toothbrush colgate wala");
    expect(turn.cart).toEqual(["1 x Colgate Soft Toothbrush (hold)"]);
    expect(turn.reply).toMatch(/Colgate Soft Toothbrush/);
    expect(turn.reply).toMatch(/Oral-B CrissCross Toothbrush/);
    expect(turn.reply).not.toMatch(/Colgate Red/);
  });

  it.each([
    ["colgate brush", "Colgate Soft Toothbrush"],
    ["colgate toothbrush", "Colgate Soft Toothbrush"],
    ["ब्रश कोलगेट", "Colgate Soft Toothbrush"],
    ["colgate toothpaste", "Colgate Red 200g"],
    ["colgate paste", "Colgate Red 200g"],
    ["toothpaste colgate wala", "Colgate Red 200g"],
    ["colgate", "Colgate Red 200g"],
  ])("%s -> %s", async (text, product) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say(`1 ${text}`);
    expect(turn.cart.join("|")).toContain(product);
    expect(turn.cart).toHaveLength(1);
  });
});

describe("issue 8: generic words and rename answers", () => {
  it("bare atta asks Aashirvaad or Fortune instead of auto-picking", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("2 atta");
    expect(turn.status).toBe("needs_clarification");
    expect(turn.reply).toMatch(/Aashirvaad Atta 5kg/);
    expect(turn.reply).toMatch(/Fortune Chakki Fresh Atta 5kg/);
    const answered = await chat.say("fortune");
    expect(names(answered)).toEqual(["2 x Fortune Chakki Fresh Atta 5kg"]);
  });

  it("named atta, brand words and OOS-led groups still match directly", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("1 aashirvaad atta aur 2 maggi aur 1 mtr dal aur 1 sunflower oil");
    expect(turn.status).toBe("confirming_done");
    expect(names(turn)).toEqual(["1 x Aashirvaad Atta 5kg", "2 x Maggi 12-pack", "1 x MTR Toor Dal 1kg", "1 x Fortune Sunflower Oil 1L"]);
  });

  // Bread is stocked since migration 022, so kulfi stands in for an item the shop does not sell.
  it("1 kulfi aur 1 atta: aashirvaad wala answers the atta question, never adds a second Aashirvaad", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const first = await chat.say("1 kulfi aur 1 atta");
    expect(first.status).toBe("needs_clarification");
    expect(first.cart).toEqual(["1 x kulfi (no_match)", "1 x atta (ask)"]);
    const second = await chat.say("aashirvaad wala");
    expect(second.cart.filter((line) => line.includes("Aashirvaad"))).toHaveLength(1);
    expect(second.cart).toContain("1 x kulfi (no_match)");
    expect(second.reply).toMatch(/kulfi/);
    expect(second.total).toBe(250);
  });

  it("a rename answer naming a product already in the cart does not duplicate it", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const first = await chat.say("1 aashirvaad atta aur 1 kulfi");
    expect(first.cart).toEqual(["1 x Aashirvaad Atta 5kg (accept)", "1 x kulfi (no_match)"]);
    const second = await chat.say("aashirvaad wala");
    expect(second.cart.filter((line) => line.includes("Aashirvaad"))).toHaveLength(1);
    expect(second.cart).toContain("1 x kulfi (no_match)");
    expect(second.total).toBe(250);
  });
});

describe("issue 9: payment claims after the bill is held or UPI", () => {
  const claims = ["payment kar diya", "paid", "pay kar diya", "paisa de diya", "UPI kar diya", "done payment", "पेमेंट कर दिया", "payment ho gaya"];

  it.each(claims)("%s on a held bill gets the held reply in the order language, no name question, no new order", async (claim) => {
    const { handleInbound, payOrder } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 maggi aur 1 amul milk");
    await chat.say("bas");
    const held = await payOrder(chat.orderId!, "counter");
    expect(String((held.order as { status: string }).status)).toBe("held_for_counter");
    const before = (await sql(`SELECT count(*)::int AS n FROM orders`))[0]!.n;
    const turn = await chat.say(claim, { fresh: true });
    expect(turn.status).toBe("held_for_counter");
    expect(turn.orderId).toBe(chat.turns[1]!.orderId);
    expect(turn.reply).toMatch(/cash on delivery pe hold hai/);
    expect(turn.reply).not.toMatch(/naam|bulaun/i);
    expect(turn.total).toBe(156);
    expect((await sql(`SELECT count(*)::int AS n FROM orders`))[0]!.n).toBe(before);
    const row = (await sql(`SELECT status, pay_method FROM orders WHERE id = $1`, [turn.orderId]))[0]!;
    expect(row).toEqual({ status: "held_for_counter", pay_method: "counter" });
    const noted = await sql(`SELECT payload FROM messages WHERE order_id = $1 AND direction = 'in' ORDER BY created_at DESC LIMIT 1`, [turn.orderId]);
    expect((noted[0]!.payload as { customer_says_paid?: boolean }).customer_says_paid).toBe(true);
  });

  it("a Kanglish profile language does not change the reply language of a Hinglish bill", async () => {
    const { handleInbound, payOrder } = await orders();
    const chat = await startChat(handleInbound, { language: "kanglish" });
    await chat.say("2 maggi aur 1 amul milk");
    await chat.say("bas");
    await payOrder(chat.orderId!, "counter");
    const turn = await chat.say("payment kar diya", { fresh: true });
    expect(turn.raw.language).toBe("hinglish");
    expect(turn.reply).not.toMatch(/ide|madi/);
    expect(turn.reply).toMatch(/cash on delivery pe hold hai/);
  });

  it("an English bill is answered in English", async () => {
    const { handleInbound, payOrder } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("can I get two packs of maggi");
    await chat.say("thats it");
    await payOrder(chat.orderId!, "counter");
    const turn = await chat.say("payment kar diya", { fresh: true });
    expect(turn.reply).toMatch(/held as cash on delivery/);
  });

  it("a UPI draft says the shop will confirm, and never marks the order paid", async () => {
    const { handleInbound, payOrder } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 maggi aur 1 amul milk");
    await chat.say("bas");
    await payOrder(chat.orderId!, "upi");
    const turn = await chat.say("UPI kar diya", { fresh: true });
    expect(turn.status).toBe("upi_draft");
    expect(turn.reply).toMatch(/UPI payment confirm/);
    const row = (await sql(`SELECT status FROM orders WHERE id = $1`, [turn.orderId]))[0]!;
    expect(row.status).toBe("upi_draft");
  });

  it("the same claim sent with the held order id is answered, not a 409", async () => {
    const { handleInbound, payOrder } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 maggi aur 1 amul milk");
    await chat.say("bas");
    await payOrder(chat.orderId!, "counter");
    const turn = await chat.say("paid");
    expect(turn.reply).toMatch(/cash on delivery pe hold hai/);
  });

  it("with no held bill a claim gets a no-bill reply, not a name question or an order", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("payment kar diya", { fresh: true });
    expect(turn.reply).toMatch(/koi open bill nahi/);
    expect((await sql(`SELECT count(*)::int AS n FROM orders`))[0]!.n).toBe(0);
    expect((await sql(`SELECT count(*)::int AS n FROM orders`))[0]!.n).toBe(0);
  });

  it("claim detection ignores questions and refusals", () => {
    for (const text of claims) expect(isPaymentClaimText(text)).toBe(true);
    for (const text of ["payment kaise karun", "pay later", "paid nahi kiya", "2 maggi", "kitna payment hua", "UPI se dunga"]) {
      expect(isPaymentClaimText(text)).toBe(false);
    }
  });
});

describe("working behaviour stays", () => {
  it.each(["saaku", "bas", "podhum", "chalu bill", "mathi", "ho gaya", "nahi bas", "thats all"])("%s closes the bill", async (word) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 maggi aur 1 amul milk");
    const turn = await chat.say(word);
    expect(turn.status).toBe("awaiting_payment_choice");
    expect(turn.total).toBe(156);
  });

  it("a bare yes at anything-else asks what, adds nothing", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 maggi aur 1 amul milk");
    const turn = await chat.say("haan");
    expect(turn.status).toBe("confirming_done");
    expect(turn.reply).toMatch(/aur kya chahiye/);
    expect(turn.total).toBe(156);
  });

  it("uske jagah swaps an out-of-stock line for its substitute", async () => {
    const { handleInbound } = await orders();
    await setStock("BRUSH", 0);
    const chat = await startChat(handleInbound);
    const first = await chat.say("1 toothbrush aur 1 maggi");
    expect(first.cart).toEqual(["1 x Colgate Soft Toothbrush (hold)", "1 x Maggi 12-pack (accept)"]);
    await chat.say("bas");
    const swapped = await chat.say("uske jagah oral b");
    expect(names(swapped)).toEqual(["1 x Maggi 12-pack", "1 x Oral-B CrissCross Toothbrush"]);
  });

  it("an exact brand still matches directly and a repeated item bumps its count", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const first = await chat.say("2 maggi aur 1 parle g");
    expect(names(first)).toEqual(["2 x Maggi 12-pack", "1 x Parle-G"]);
    const bumped = await chat.say("3 maggi");
    expect(names(bumped)).toEqual(["3 x Maggi 12-pack", "1 x Parle-G"]);
  });
});
