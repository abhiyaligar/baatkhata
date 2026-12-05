/**
 * answerQuestion: read-only lookups against the seeded catalogue (PGlite, SIE mocked).
 * Order facts are filtered strictly by scope.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, setStock, SHOP_ID, sql } from "./helpers/transcript";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

import { answerQuestion, renderQuestionAnswer, type AnswerInput } from "../lib/agent/question-answer";

/** Every statement that reaches the database must be a SELECT. */
const seen: string[] = [];
const query: AnswerInput["query"] = async (text, params) => {
  seen.push(text);
  expect(text.trim().toUpperCase()).toMatch(/^SELECT/);
  return sql(text, params as unknown[]);
};

const ask = (intent: AnswerInput["intent"], phrase: string | null, scope: AnswerInput["scope"] = {}) =>
  answerQuestion({ shopId: SHOP_ID, intent, phrase, language: "hinglish", scope, query });

async function customer(name: string): Promise<string> {
  const rows = await sql(`INSERT INTO customers (shop_id, name, language) VALUES ($1, $2, 'hinglish') RETURNING id`, [SHOP_ID, name]);
  return String(rows[0]!.id);
}

async function order(customerId: string, status: string, total: number, createdAt = "now()"): Promise<string> {
  const rows = await sql(
    `INSERT INTO orders (shop_id, customer_id, status, subtotal_paise, total_paise, input_format, raw_text, created_at)
     VALUES ($1, $2, $3, $4, $4, 'text', 'x', ${createdAt}) RETURNING id`,
    [SHOP_ID, customerId, status, total],
  );
  return String(rows[0]!.id);
}

beforeEach(async () => {
  await resetOrders();
  seen.length = 0;
});

describe("answerQuestion: products", () => {
  it("in stock", async () => {
    const facts = await ask("stock", "maggi");
    expect(facts).toMatchObject({ kind: "stock", state: "in", offerAdd: true, product: { sku: "MAGGI-12", pricePaise: 4800, onHand: 20 } });
    expect(renderQuestionAnswer("hinglish", facts)).toContain("48.00");
  });

  it("out of stock lists same-group substitutes", async () => {
    await setStock("MAGGI-12", 0);
    const facts = await ask("stock", "maggi");
    expect(facts).toMatchObject({ kind: "stock", state: "out", offerAdd: false });
  });

  it("native script goes through transliteration", async () => {
    expect(await ask("stock", "ಮ್ಯಾಗಿ")).toMatchObject({ kind: "stock", product: { sku: "MAGGI-12" } });
  });

  it("price", async () => {
    expect(await ask("price", "maggi")).toMatchObject({ kind: "price", product: { sku: "MAGGI-12", pricePaise: 4800 } });
  });

  it("a generic word gives options with no ask loop", async () => {
    const facts = await ask("stock", "atta");
    expect(facts.kind).toBe("stock_options");
    if (facts.kind === "stock_options") {
      expect(facts.options.length).toBeGreaterThanOrEqual(2);
      expect(facts.options.length).toBeLessThanOrEqual(4);
    }
    expect((await ask("price", "atta")).kind).toBe("price_options");
  });

  it("an unknown product is not_found", async () => {
    expect(await ask("stock", "unicorn saddle")).toEqual({ kind: "not_found", phrase: "unicorn saddle" });
    expect(await ask("stock", null)).toMatchObject({ kind: "not_found" });
  });
});

describe("answerQuestion: orders are scoped", () => {
  it("no scope reads no orders", async () => {
    const mine = await customer("A");
    await order(mine, "held_for_counter", 9900);
    expect(await ask("order_status", null)).toEqual({ kind: "no_order" });
    expect(await ask("bill_total", null, { customerId: null, orderId: null })).toEqual({ kind: "no_order" });
    expect(seen.filter((sqlText) => /FROM orders/.test(sqlText))).toHaveLength(0);
  });

  it("customer scope returns only that customer's latest order", async () => {
    const mine = await customer("A");
    const other = await customer("B");
    await order(mine, "confirmed", 1000, "now() - interval '2 days'");
    await order(mine, "held_for_counter", 9900, "now() - interval '1 hour'");
    await order(other, "paid", 77700);
    const facts = await ask("order_status", null, { customerId: mine });
    expect(facts).toMatchObject({ kind: "order", status: "held", totalPaise: 9900 });
    expect(await ask("bill_total", null, { customerId: await customer("C") })).toEqual({ kind: "no_order" });
  });

  it("an order id is honoured only inside the customer's scope", async () => {
    const mine = await customer("A");
    const other = await customer("B");
    const theirs = await order(other, "paid", 77700);
    const own = await order(mine, "upi_draft", 5000);
    expect(await ask("order_status", null, { orderId: own })).toMatchObject({ kind: "order", status: "upi", totalPaise: 5000 });
    expect(await ask("order_status", null, { orderId: theirs, customerId: mine })).toEqual({ kind: "no_order" });
    expect(await ask("order_status", null, { orderId: "not-a-uuid" })).toEqual({ kind: "no_order" });
  });

  it("maps statuses to the customer view and lists lines", async () => {
    const mine = await customer("A");
    const id = await order(mine, "awaiting_payment_choice", 4800);
    await sql(
      `INSERT INTO order_lines (order_id, product_id, raw_phrase, qty, fulfilled_qty, price_paise, line_total_paise, match_reason, decision)
       SELECT $1, id, 'maggi', 1, 1, 4800, 4800, 'test', 'accept' FROM products WHERE sku = 'MAGGI-12'`,
      [id],
    );
    expect(await ask("order_status", null, { customerId: mine })).toMatchObject({
      kind: "order",
      status: "bill",
      itemCount: 1,
      lines: [{ name: "Maggi 12-pack", qty: 1, lineTotalPaise: 4800 }],
    });
  });
});

describe("answerQuestion: hours", () => {
  it("returns the shop hours or null", async () => {
    await sql(`UPDATE shops SET hours = NULL WHERE id = $1`, [SHOP_ID]);
    expect(await ask("shop_hours", null)).toEqual({ kind: "hours", hours: null });
    await sql(`UPDATE shops SET hours = '9am to 9pm' WHERE id = $1`, [SHOP_ID]);
    expect(await ask("shop_hours", null)).toEqual({ kind: "hours", hours: "9am to 9pm" });
  });
});
