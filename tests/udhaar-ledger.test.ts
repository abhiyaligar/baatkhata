import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

import { splitPaidHeld as computeAnalyticsSplit } from "../lib/analytics";
import { applyOwnerOrderAction } from "../lib/order-actions";
import { orderStatusLabel } from "../lib/order-labels";
import { resolveOrderStatusKeys, tryRunReportTool } from "../lib/owner-assistant-reports";
import {
  addCredit,
  getBalance,
  getCustomerLedger,
  listBalances,
  recordPayment,
  reverseEntry,
} from "../lib/udhaar";
import { mergeCustomers, setCustomerArchived } from "../lib/customers";
import { SHOP_ID, database, resetOrders, sql } from "./helpers/transcript";

async function customer(name: string, phone: string | null = null): Promise<string> {
  const rows = await sql(
    `INSERT INTO customers (shop_id, name, phone, language) VALUES ($1, $2, $3, 'hinglish') RETURNING id`,
    [SHOP_ID, name, phone],
  );
  return String(rows[0]!.id);
}

async function order(customerId: string, status: string, total: number, sku?: string, qty = 2): Promise<string> {
  const rows = await sql(
    `INSERT INTO orders (shop_id, customer_id, status, subtotal_paise, total_paise, input_format, raw_text)
     VALUES ($1, $2, $3, $4, $4, 'text', 'test order') RETURNING id`,
    [SHOP_ID, customerId, status, total],
  );
  const id = String(rows[0]!.id);
  if (sku) {
    await sql(
      `INSERT INTO order_lines (order_id, product_id, raw_phrase, qty, fulfilled_qty, price_paise, line_total_paise, match_reason, decision)
       SELECT $1, id, $3, $4, $4, $5, $5, 'test', 'accept' FROM products WHERE shop_id = $2 AND sku = $3`,
      [id, SHOP_ID, sku, qty, total],
    );
  }
  return id;
}

async function onHand(sku: string): Promise<number> {
  return Number((await sql(`SELECT on_hand FROM products WHERE sku = $1`, [sku]))[0]!.on_hand);
}

async function listOrders(args: Record<string, unknown>): Promise<Record<string, unknown> & { _ok: boolean }> {
  const out = await tryRunReportTool(SHOP_ID, {
    id: "t1",
    type: "function",
    function: { name: "list_orders", arguments: JSON.stringify(args) },
  });
  if (!out) throw new Error("not a report tool");
  return { ...(JSON.parse(out.content) as Record<string, unknown>), _ok: out.ok };
}

let sku = "";

beforeEach(async () => {
  await resetOrders();
  sku = String((await sql(`SELECT sku FROM products WHERE shop_id = $1 AND active ORDER BY sku LIMIT 1`, [SHOP_ID]))[0]!.sku);
});

describe("migration 024", () => {
  const file = path.join(__dirname, "..", "db", "migrations", "024_customer_udhaar.sql");

  it("is idempotent and seeds demo balances between Rs 50 and Rs 2500 for demo customers only", async () => {
    const db = await database();
    for (let i = 1; i <= 30; i += 1) {
      await sql(`INSERT INTO customers (shop_id, name, email, password_hash, language) VALUES ($1, $2, $3, 'demo-disabled', 'hi')`, [
        SHOP_ID,
        `Demo ${i}`,
        `demo.customer${String(i).padStart(3, "0")}@baatkhata.invalid`,
      ]);
    }
    await customer("Real Person");
    await db.exec(readFileSync(file, "utf8"));
    const first = Number((await sql(`SELECT count(*)::int AS n FROM customer_ledger`))[0]!.n);
    await db.exec(readFileSync(file, "utf8"));
    expect(Number((await sql(`SELECT count(*)::int AS n FROM customer_ledger`))[0]!.n)).toBe(first);

    const balances = await listBalances(SHOP_ID, { limit: 100 });
    expect(balances.total).toBe(25);
    for (const row of balances.items) {
      expect(row.balance_paise).toBeGreaterThanOrEqual(5000);
      expect(row.balance_paise).toBeLessThanOrEqual(250000);
      expect(row.name.startsWith("Demo ")).toBe(true);
    }
    expect(balances.total_outstanding_paise).toBe(balances.items.reduce((sum, row) => sum + row.balance_paise, 0));
  });

  it("is a no-op when the demo customers do not exist", async () => {
    await (await database()).exec(readFileSync(file, "utf8"));
    expect(Number((await sql(`SELECT count(*)::int AS n FROM customer_ledger`))[0]!.n)).toBe(0);
  });

  it("keeps the table append-only", async () => {
    const c = await customer("Ram");
    await addCredit(SHOP_ID, c, 1000);
    await expect(sql(`UPDATE customer_ledger SET amount_paise = 1`)).rejects.toThrow(/append-only/);
    await expect(sql(`DELETE FROM customer_ledger`)).rejects.toThrow(/append-only/);
  });
});

describe("balance math", () => {
  it("credits minus payments, with reversals", async () => {
    const c = await customer("Sita");
    await addCredit(SHOP_ID, c, 50000);
    await addCredit(SHOP_ID, c, 25000);
    const pay = await recordPayment(SHOP_ID, c, 30000, "cash");
    expect(pay.balance_paise).toBe(45000);
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(45000);
    await expect(recordPayment(SHOP_ID, c, 45001, "upi")).rejects.toThrow(/more than/);
    const rev = await reverseEntry(SHOP_ID, pay.id);
    expect(rev.balance_paise).toBe(75000);
    await expect(reverseEntry(SHOP_ID, pay.id)).rejects.toThrow(/already reversed/);
    await expect(reverseEntry(SHOP_ID, rev.id)).rejects.toThrow(/cannot be reversed/);
    const ledger = await getCustomerLedger(SHOP_ID, c);
    expect(ledger.balance_paise).toBe(75000);
    expect(ledger.total).toBe(4);
    expect(ledger.items.find((e) => e.id === pay.id)?.reversed).toBe(true);
    const logged = await sql(`SELECT count(*)::int AS n FROM action_log WHERE action LIKE 'udhaar_%'`);
    expect(Number(logged[0]!.n)).toBeGreaterThanOrEqual(5);
  });

  it("rejects bad amounts and methods", async () => {
    const c = await customer("Gita");
    await expect(addCredit(SHOP_ID, c, 0)).rejects.toThrow();
    await expect(addCredit(SHOP_ID, c, 10.5)).rejects.toThrow();
    await expect(addCredit(SHOP_ID, c, -5)).rejects.toThrow();
    await expect(recordPayment(SHOP_ID, c, 100, "card" as "cash")).rejects.toThrow();
    await expect(getBalance(SHOP_ID, "11111111-1111-4111-8111-999999999999")).rejects.toThrow(/not found/);
  });

  it("lists oldest unpaid age: payments clear the oldest credit first", async () => {
    const c = await customer("Old Timer");
    await addCredit(SHOP_ID, c, 10000);
    await addCredit(SHOP_ID, c, 10000);
    await sql(`ALTER TABLE customer_ledger DISABLE TRIGGER customer_ledger_append_only`);
    await sql(`UPDATE customer_ledger SET created_at = clock_timestamp() - interval '40 days' WHERE customer_id = $1 AND id = (SELECT id FROM customer_ledger WHERE customer_id = $1 ORDER BY created_at LIMIT 1)`, [c]);
    await sql(`UPDATE customer_ledger SET created_at = clock_timestamp() - interval '5 days' WHERE customer_id = $1 AND created_at > clock_timestamp() - interval '1 day'`, [c]);
    await sql(`ALTER TABLE customer_ledger ENABLE TRIGGER customer_ledger_append_only`);
    expect((await listBalances(SHOP_ID)).items[0]!.oldest_unpaid_days).toBe(40);
    await recordPayment(SHOP_ID, c, 10000, "cash");
    expect((await listBalances(SHOP_ID)).items[0]!.oldest_unpaid_days).toBe(5);
    await recordPayment(SHOP_ID, c, 10000, "cash");
    expect((await listBalances(SHOP_ID)).total).toBe(0);
    expect((await getCustomerLedger(SHOP_ID, c)).oldest_unpaid_days).toBeNull();
  });
});

describe("listing", () => {
  it("pages, sorts, searches and filters by amount and age", async () => {
    const names = ["Asha", "Bina", "Chitra", "Devi"];
    const amounts = [30000, 10000, 50000, 20000];
    for (let i = 0; i < names.length; i += 1) {
      const c = await customer(names[i]!, `98000000${i}0`);
      await addCredit(SHOP_ID, c, amounts[i]!);
    }
    const all = await listBalances(SHOP_ID);
    expect(all.items.map((r) => r.name)).toEqual(["Chitra", "Asha", "Devi", "Bina"]);
    expect(all.total_outstanding_paise).toBe(110000);
    const byName = await listBalances(SHOP_ID, { sort: "name", limit: 2, offset: 1 });
    expect(byName.items.map((r) => r.name)).toEqual(["Bina", "Chitra"]);
    expect(byName.total).toBe(4);
    expect(byName.total_outstanding_paise).toBe(110000);
    expect((await listBalances(SHOP_ID, { q: "chit" })).items.map((r) => r.name)).toEqual(["Chitra"]);
    expect((await listBalances(SHOP_ID, { minAmountPaise: 25000 })).total).toBe(2);
    expect((await listBalances(SHOP_ID, { olderThanDays: 3 })).total).toBe(0);
    expect((await listBalances(SHOP_ID, { sort: "balance", dir: "asc" })).items[0]!.name).toBe("Bina");
  });

  it("resolves merged customers and hides archived ones by default", async () => {
    const keep = await customer("Mohan", "9811111111");
    const dup = await customer("Mohan K", "9811111111");
    await addCredit(SHOP_ID, keep, 10000);
    await addCredit(SHOP_ID, dup, 5000);
    await mergeCustomers(SHOP_ID, keep, dup);
    expect((await getBalance(SHOP_ID, dup))).toEqual({ customer_id: keep, balance_paise: 15000 });
    const written = await addCredit(SHOP_ID, dup, 1000);
    expect(written.customer_id).toBe(keep);
    const list = await listBalances(SHOP_ID);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ customer_id: keep, balance_paise: 16000 });
    expect((await getCustomerLedger(SHOP_ID, keep)).total).toBe(3);

    await setCustomerArchived(SHOP_ID, keep, true);
    expect((await listBalances(SHOP_ID)).total).toBe(0);
    expect((await listBalances(SHOP_ID, { includeArchived: true })).total).toBe(1);
    expect((await getBalance(SHOP_ID, keep)).balance_paise).toBe(16000);
  });
});

describe("orders on udhaar", () => {
  it("moves a held order to on_credit with a credit entry and keeps its stock", async () => {
    const c = await customer("Credit Buyer");
    const id = await order(c, "held_for_counter", 24000, sku);
    const before = await onHand(sku);
    const out = await applyOwnerOrderAction(id, "put_on_credit");
    expect(out.status).toBe("on_credit");
    expect(await onHand(sku)).toBe(before);
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(24000);
    expect(orderStatusLabel("on_credit")).toBe("On credit");
    await expect(applyOwnerOrderAction(id, "put_on_credit")).rejects.toThrow(/Cannot/);
  });

  it("refuses to reverse an order-linked credit while the order is on udhaar, but cancel still reverses it", async () => {
    const c = await customer("Linked Buyer");
    const id = await order(c, "held_for_counter", 24000);
    await applyOwnerOrderAction(id, "put_on_credit");
    const entry = String((await sql(`SELECT id FROM customer_ledger WHERE order_id = $1 AND kind = 'credit'`, [id]))[0]!.id);
    await expect(reverseEntry(SHOP_ID, entry)).rejects.toThrow(/Cancel the order/);
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(24000);
    await applyOwnerOrderAction(id, "cancel");
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(0);
  });

  it("mark_paid on udhaar records only what is still owed", async () => {
    const c = await customer("Partial Payer");
    const id = await order(c, "held_for_counter", 50000);
    await applyOwnerOrderAction(id, "put_on_credit");
    await recordPayment(SHOP_ID, c, 30000, "cash");
    await applyOwnerOrderAction(id, "mark_paid");
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(0);
    const paid = await sql(`SELECT amount_paise FROM customer_ledger WHERE order_id = $1 AND kind = 'payment'`, [id]);
    expect(paid.map((r) => Number(r.amount_paise))).toEqual([20000]);
  });

  it("mark_paid records nothing when the customer already paid everything", async () => {
    const c = await customer("Paid Up");
    const id = await order(c, "held_for_counter", 50000);
    await applyOwnerOrderAction(id, "put_on_credit");
    await recordPayment(SHOP_ID, c, 50000, "upi");
    expect((await applyOwnerOrderAction(id, "mark_paid")).status).toBe("paid");
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(0);
    expect((await sql(`SELECT 1 FROM customer_ledger WHERE order_id = $1 AND kind = 'payment'`, [id])).length).toBe(0);
  });

  it("refuses to reverse a credit that would leave the customer overpaid", async () => {
    const c = await customer("Overpay Risk");
    const credit = await addCredit(SHOP_ID, c, 50000);
    await recordPayment(SHOP_ID, c, 50000, "cash");
    await expect(reverseEntry(SHOP_ID, credit.id)).rejects.toThrow(/overpaid/);
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(0);
  });

  it("clears the UPI link and takes stock for a choose-payment order", async () => {
    const c = await customer("Upi Buyer");
    const upi = await order(c, "upi_draft", 1000, sku, 1);
    await sql(`UPDATE orders SET upi_link = 'upi://pay?pa=x@y' WHERE id = $1`, [upi]);
    await applyOwnerOrderAction(upi, "put_on_credit");
    expect((await sql(`SELECT upi_link, status FROM orders WHERE id = $1`, [upi]))[0]).toMatchObject({ upi_link: null, status: "on_credit" });

    const awaiting = await order(c, "awaiting_payment_choice", 3000, sku, 3);
    const before = await onHand(sku);
    await applyOwnerOrderAction(awaiting, "put_on_credit");
    expect(await onHand(sku)).toBe(before - 3);
    expect((await sql(`SELECT count(*)::int AS n FROM stock_ledger WHERE order_id = $1 AND reason = 'order_hold'`, [awaiting]))[0]!.n).toBe(1);
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(4000);
    await applyOwnerOrderAction(awaiting, "cancel");
    expect(await onHand(sku)).toBe(before);
  });

  it("cancel writes a reversing entry and returns stock", async () => {
    const c = await customer("Cancel Buyer");
    const id = await order(c, "confirmed", 5000, sku, 2);
    const before = await onHand(sku);
    await applyOwnerOrderAction(id, "put_on_credit");
    await applyOwnerOrderAction(id, "cancel", { reason: "test" });
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(0);
    expect(await onHand(sku)).toBe(before + 2);
    const entries = (await getCustomerLedger(SHOP_ID, c)).items;
    expect(entries).toHaveLength(2);
    expect(entries.some((e) => e.reversed_of !== null)).toBe(true);
  });

  it("mark paid records a payment entry and settles the balance", async () => {
    const c = await customer("Paying Buyer");
    await addCredit(SHOP_ID, c, 7000);
    const id = await order(c, "held_for_counter", 3000);
    await applyOwnerOrderAction(id, "put_on_credit");
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(10000);
    await applyOwnerOrderAction(id, "mark_paid", { method: "upi" });
    expect((await getBalance(SHOP_ID, c)).balance_paise).toBe(7000);
    const pay = (await getCustomerLedger(SHOP_ID, c)).items.find((e) => e.kind === "payment");
    expect(pay).toMatchObject({ amount_paise: 3000, method: "upi", order_id: id });
    expect((await sql(`SELECT status FROM orders WHERE id = $1`, [id]))[0]!.status).toBe("paid");
  });

  it("needs a customer and refuses wrong states", async () => {
    const c = await customer("Edge");
    const paid = await order(c, "paid", 100);
    await expect(applyOwnerOrderAction(paid, "put_on_credit")).rejects.toThrow(/Cannot/);
    const noCustomer = String(
      (await sql(
        `INSERT INTO orders (shop_id, status, subtotal_paise, total_paise, input_format, raw_text)
         VALUES ($1, 'held_for_counter', 100, 100, 'text', 'x') RETURNING id`,
        [SHOP_ID],
      ))[0]!.id,
    );
    await expect(applyOwnerOrderAction(noCustomer, "put_on_credit")).rejects.toThrow(/customer/);
  });
});

describe("analytics and list_orders", () => {
  it("shows credit separately and never as paid", () => {
    const split = computeAnalyticsSplit([
      { status: "paid", totalPaise: 1000 },
      { status: "held_for_counter", totalPaise: 2000 },
      { status: "on_credit", totalPaise: 4000 },
    ]);
    expect(split).toMatchObject({ paidPaise: 1000, heldPaise: 2000, creditPaise: 4000, creditCount: 1, totalPaise: 7000 });
    expect(split.creditDisplay).toBe("₹40.00");
  });

  it("list_orders accepts waiting_for_payment and credit aliases", async () => {
    const c = await customer("Lister");
    await order(c, "awaiting_payment_choice", 100);
    await order(c, "upi_draft", 200);
    await order(c, "held_for_counter", 300);
    await order(c, "on_credit", 400);
    for (const phrase of ["waiting_for_payment", "waiting for payment", "payment pending", "unpaid"]) {
      expect(resolveOrderStatusKeys(phrase)).toEqual(["awaiting_payment_choice", "upi_draft"]);
      const out = await listOrders({ status: phrase });
      expect(out._ok).toBe(true);
      expect(out.matching_count).toBe(2);
      expect((out.orders as Array<{ waiting_for_payment: boolean }>).every((o) => o.waiting_for_payment)).toBe(true);
    }
    for (const phrase of ["on credit", "udhaar", "on_credit"]) {
      const out = await listOrders({ status: phrase });
      expect(out.matching_count).toBe(1);
      expect((out.orders as Array<{ status_label: string }>)[0]!.status_label).toBe("On credit");
    }
    expect((await listOrders({ status: "bogus" }))._ok).toBe(false);
    expect((await listOrders({})).matching_count).toBe(4);
  });
});
