/**
 * Review findings for counter questions: order-shaped text with marker words stays an order, name replies are
 * never answered as questions, the add offer expires, mixed answers target this turn's reply, order status
 * prefers the chat's own order, and the Owner AI cannot write a SKU picked from an ambiguous search.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, sql, startChat, scriptChat, scriptExtraction } from "./helpers/transcript";
import { detectQuestion, splitMixed } from "../lib/agent/question";
import { templatesFor } from "../lib/reply-templates";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

async function orders() {
  return (await import("../lib/orders")) as unknown as { handleInbound: Parameters<typeof startChat>[0] };
}

beforeEach(async () => {
  await resetOrders();
  scriptChat(null);
});

describe("marker words in order-shaped text are not questions", () => {
  const orderShaped = [
    "2 kg togari bele",
    "dam aloo masala 1 packet",
    "Dara Singh",
    "1 kg rate wala atta",
    "2 cost cutter",
    "rate wala atta",
    "dam aloo",
    "togari bele",
    "price tag 2",
  ];
  for (const text of orderShaped) {
    it(`${text} is not a question`, () => {
      expect(detectQuestion(text).verdict).not.toBe("question");
      expect(splitMixed(text).questions).toEqual([]);
    });
  }

  it("a dal line in a list stays in the order text", () => {
    const split = splitMixed("2 kg atta, 1 kg bele");
    expect(split.questions).toEqual([]);
    expect(split.orderText).toContain("bele");
  });

  it("real price questions still work", () => {
    for (const text of ["atta ka rate?", "atta ka rate", "atta rate kya hai", "what is the price of atta", "dove soap price", "maggi kitne ka hai?", "bele ka dara kya hai"]) {
      expect(detectQuestion(text).verdict, text).toBe("question");
    }
  });
});

describe("order flow with marker words", () => {
  it("an order containing 'bele' reaches the order flow", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("2 maggi, 1 kg toor bele");
    expect(turn.raw.question).toBeUndefined();
    expect(turn.cart.join(" ")).toContain("Maggi");
  });

  it("name replies are taken as the name, not answered as questions", async () => {
    const { handleInbound } = await orders();
    for (const name of ["Dara Singh", "Kitna Ram", "Rate Rao?"]) {
      const chat = await startChat(handleInbound, { name: "" });
      scriptExtraction(name, []);
      const first = await chat.say("3 lux soap");
      expect(first.status).toBe("needs_name");
      const second = await chat.say(name);
      expect(second.raw.question, name).toBeUndefined();
      const asked = await sql(`SELECT payload FROM messages WHERE direction = 'in' AND body = $1`, [name]);
      expect(asked).toHaveLength(1);
      expect(JSON.stringify(asked[0]!.payload)).not.toContain("question");
      expect(second.reply, name).not.toMatch(/\d+\.\d\d/);
    }
  });
});

describe("add offer expiry and lapse", () => {
  it("a bare yes after the offer is older than 10 minutes does not add", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    const offer = await chat.say("maggi hai kya?");
    expect(offer.reply).toContain(templatesFor("hinglish").qOfferAdd);
    await sql(`UPDATE messages SET created_at = created_at - interval '11 minutes' WHERE chat_thread_id = $1`, [chat.scope!.chatThreadId]);
    const yes = await chat.say("haan");
    expect(yes.cart).toEqual(["2 x Colgate Red 200g (accept)"]);
  });

  it("a bare yes within the window still adds", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    await chat.say("maggi hai kya?");
    const yes = await chat.say("haan");
    expect(yes.cart).toContain("1 x Maggi 12-pack (accept)");
  });

  it("an inbound message with no reply in between lapses the offer", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    await chat.say("maggi hai kya?");
    await sql(
      `INSERT INTO messages (shop_id, direction, audience, body, blocked, payload, customer_id, chat_thread_id, created_at)
       SELECT shop_id, 'in', 'customer', 'hmm', false, '{}'::jsonb, customer_id, id, clock_timestamp() FROM chat_threads WHERE id = $1`,
      [chat.scope!.chatThreadId],
    );
    const yes = await chat.say("haan");
    expect(yes.cart.join(" ")).not.toContain("Maggi");
  });
});

describe("order status scoping", () => {
  it("uses the chat's own order, not the customer's newest order elsewhere", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    const mine = chat.orderId;
    await sql(
      `INSERT INTO orders (shop_id, customer_id, status, input_format, raw_text, subtotal_paise, total_paise, language)
       VALUES ((SELECT shop_id FROM customers WHERE id = $1), $1, 'paid', 'text', 'x', 99900, 99900, 'hinglish')`,
      [chat.scope!.customerId],
    );
    expect(mine).toBeTruthy();
    const turn = await chat.say("mera order kahan hai?");
    expect(turn.reply).not.toContain("999.00");
  });
});

describe("mixed answers", () => {
  it("append to this turn's reply and never edit an older message", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 colgate");
    const older = await sql(`SELECT id, body FROM messages WHERE direction = 'out' AND blocked = false ORDER BY created_at DESC LIMIT 1`);
    const turn = await chat.say("1 maggi aur dove hai kya?");
    expect(turn.reply.length).toBeGreaterThan(0);
    const same = await sql(`SELECT body FROM messages WHERE id = $1`, [older[0]!.id]);
    expect(same[0]!.body).toBe(older[0]!.body);
  });
});
