import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

import { receiveReorder } from "../lib/owner-ops";
import {
  addBill,
  getBalance,
  payablesTotals,
  recordPayment,
  reverseEntry,
  setCreditDays,
  vendorAccount,
  vendorDues,
} from "../lib/vendor-payables";
import { SHOP_ID, database, sql } from "./helpers/transcript";

let counter = 0;
async function vendor(name = "Payables Test Vendor"): Promise<string> {
  counter += 1;
  const rows = await sql(
    `INSERT INTO suppliers (shop_id, name, lead_time_days) VALUES ($1, $2, 2) RETURNING id`,
    [SHOP_ID, `${name} ${counter}`],
  );
  return String(rows[0]!.id);
}

async function dated(vendorId: string, kind: "bill", amountPaise: number, daysAgo: number, dueInDays: number): Promise<void> {
  await sql(
    `INSERT INTO vendor_ledger (shop_id, vendor_id, kind, sign, amount_paise, due_date, created_by, created_at)
     VALUES ($1, $2, $3, 1, $4, current_date + $5::int, 'owner', clock_timestamp() - make_interval(days => $6::int))`,
    [SHOP_ID, vendorId, kind, amountPaise, dueInDays, daysAgo],
  );
}

describe("vendor payables ledger", () => {
  it("balance is the sum of sign x amount and reversal restores it", async () => {
    const id = await vendor();
    const bill = await addBill(SHOP_ID, id, 500000, { billNo: "B-1" });
    expect(bill.balance_paise).toBe(500000);
    const paid = await recordPayment(SHOP_ID, id, 200000, "bank");
    expect(paid.balance_paise).toBe(300000);
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(300000);

    const reversed = await reverseEntry(SHOP_ID, paid.id);
    expect(reversed.balance_paise).toBe(500000);
    await expect(reverseEntry(SHOP_ID, paid.id)).rejects.toMatchObject({ status: 409 });
    await expect(reverseEntry(SHOP_ID, reversed.id)).rejects.toMatchObject({ status: 409 });

    const account = await vendorAccount(SHOP_ID, id);
    expect(account.balance_paise).toBe(500000);
    expect(account.items).toHaveLength(3);
    expect(account.items.find((item) => item.id === paid.id)?.reversed).toBe(true);
    const log = await sql(`SELECT action FROM action_log WHERE detail->>'vendor_id' = $1 ORDER BY created_at`, [id]);
    expect(log.map((row) => row.action)).toEqual(expect.arrayContaining(["vendor_bill", "vendor_payment", "vendor_reversed"]));
  });

  it("refuses to overpay unless advance is set explicitly, then the balance goes negative", async () => {
    const id = await vendor();
    await addBill(SHOP_ID, id, 100000);
    await expect(recordPayment(SHOP_ID, id, 150000, "cash")).rejects.toMatchObject({ status: 409 });
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(100000);
    const advance = await recordPayment(SHOP_ID, id, 150000, "cash", { advance: true });
    expect(advance.balance_paise).toBe(-50000);
    // Reversing the bill is refused while it would leave the vendor overpaid.
    const bill = (await vendorAccount(SHOP_ID, id)).items.find((item) => item.kind === "bill")!;
    await expect(reverseEntry(SHOP_ID, bill.id)).rejects.toMatchObject({ status: 409 });
    // A vendor with only an advance is not listed as owed.
    expect((await vendorDues(SHOP_ID, { q: "Payables Test Vendor" })).items.find((item) => item.vendor_id === id)).toBeUndefined();
  });

  it("rejects bad amounts, methods, dates and other shops", async () => {
    const id = await vendor();
    await expect(addBill(SHOP_ID, id, 0)).rejects.toMatchObject({ status: 400 });
    await expect(addBill(SHOP_ID, id, 10.5)).rejects.toMatchObject({ status: 400 });
    await expect(addBill(SHOP_ID, id, 1000, { dueDate: "2026-02-31" })).rejects.toMatchObject({ status: 400 });
    await expect(recordPayment(SHOP_ID, id, 100, "crypto" as never)).rejects.toMatchObject({ status: 400 });
    await expect(addBill("00000000-0000-4000-8000-000000000000", id, 1000)).rejects.toMatchObject({ status: 404 });
  });

  it("the table is append-only", async () => {
    const id = await vendor();
    const bill = await addBill(SHOP_ID, id, 100000);
    await expect(sql(`UPDATE vendor_ledger SET amount_paise = 1 WHERE id = $1`, [bill.id])).rejects.toThrow(/append-only/);
    await expect(sql(`DELETE FROM vendor_ledger WHERE id = $1`, [bill.id])).rejects.toThrow(/append-only/);
  });

  it("clears the oldest bill first and reports overdue, oldest unpaid and next due", async () => {
    const id = await vendor("Aging Vendor");
    await dated(id, "bill", 100000, 60, -30); // overdue by 30 days
    await dated(id, "bill", 200000, 10, 20); // due in 20 days
    await recordPayment(SHOP_ID, id, 40000, "upi");
    let row = (await vendorDues(SHOP_ID, { q: "Aging Vendor" })).items[0]!;
    expect(row.balance_paise).toBe(260000);
    expect(row.overdue_paise).toBe(60000);
    expect(row.oldest_unpaid_days).toBe(60);
    const due = (await sql(`SELECT to_char(current_date + 20, 'YYYY-MM-DD') AS d, to_char(current_date - 30, 'YYYY-MM-DD') AS o`))[0]!;
    expect(row.next_due_date).toBe(due.o);

    await recordPayment(SHOP_ID, id, 60000, "upi");
    row = (await vendorDues(SHOP_ID, { q: "Aging Vendor" })).items[0]!;
    expect(row.overdue_paise).toBe(0);
    expect(row.oldest_unpaid_days).toBe(10);
    expect(row.next_due_date).toBe(due.d);
    expect((await vendorDues(SHOP_ID, { q: "Aging Vendor", overdueOnly: true })).total).toBe(0);
  });

  it("a reversed bill never shows as overdue", async () => {
    const id = await vendor("Reversed Vendor");
    await dated(id, "bill", 100000, 60, -30);
    const entry = (await vendorAccount(SHOP_ID, id)).items[0]!;
    await reverseEntry(SHOP_ID, entry.id);
    expect((await vendorDues(SHOP_ID, { q: "Reversed Vendor" })).total).toBe(0);
  });

  it("pages, sorts and totals every match", async () => {
    const a = await vendor("Zpage Vendor");
    const b = await vendor("Zpage Vendor");
    await addBill(SHOP_ID, a, 100000);
    await addBill(SHOP_ID, b, 900000);
    const byBalance = await vendorDues(SHOP_ID, { q: "Zpage Vendor", sort: "balance", dir: "desc" });
    expect(byBalance.items.map((item) => item.vendor_id)).toEqual([b, a]);
    const second = await vendorDues(SHOP_ID, { q: "Zpage Vendor", sort: "name", dir: "asc", limit: 1, offset: 1 });
    expect(second.items).toHaveLength(1);
    expect(second.total).toBe(2);
    expect(second.total_outstanding_paise).toBe(1000000);
    const totals = await payablesTotals(SHOP_ID);
    expect(totals.total_outstanding_paise).toBeGreaterThanOrEqual(1000000);
  });

  it("uses credit days for the default due date", async () => {
    const id = await vendor();
    await setCreditDays(SHOP_ID, id, 21);
    const bill = await addBill(SHOP_ID, id, 100000);
    const expected = (await sql(`SELECT to_char(current_date + 21, 'YYYY-MM-DD') AS d`))[0]!.d;
    expect(bill.due_date).toBe(expected);
    const explicit = await addBill(SHOP_ID, id, 100000, { dueDate: "2030-01-15" });
    expect(explicit.due_date).toBe("2030-01-15");
    await expect(setCreditDays(SHOP_ID, id, 400)).rejects.toMatchObject({ status: 400 });
    expect((await setCreditDays(SHOP_ID, id, null)).credit_days).toBeNull();
  });
});

async function confirmedDraft(): Promise<{ draft: string; vendor: string }> {
  const product = (await sql(`SELECT id, supplier_id FROM products WHERE shop_id = $1 AND active = true ORDER BY sku LIMIT 1`, [SHOP_ID]))[0]!;
  const draft = await sql(
    `INSERT INTO reorder_drafts (shop_id, product_id, supplier_id, suggested_qty, confidence, explanation, status)
     VALUES ($1, $2, $3, 5, 0.9, 'test', 'confirmed') RETURNING id`,
    [SHOP_ID, product.id, product.supplier_id],
  );
  return { draft: String(draft[0]!.id), vendor: String(product.supplier_id) };
}

describe("purchase order delivery bill", () => {
  it("records the bill with the delivery, once per purchase order", async () => {
    const { draft, vendor: vendorId } = await confirmedDraft();
    const before = (await getBalance(SHOP_ID, vendorId)).balance_paise;
    const result = await receiveReorder(draft, 5, { amountPaise: 123400, billNo: "PO-77", dueDate: "2030-02-01" });
    expect(result.status).toBe("delivered");
    expect((await getBalance(SHOP_ID, vendorId)).balance_paise).toBe(before + 123400);
    const entry = (await sql(`SELECT reorder_id, reference, to_char(due_date, 'YYYY-MM-DD') AS due FROM vendor_ledger WHERE reorder_id = $1`, [draft]))[0]!;
    expect(entry).toMatchObject({ reorder_id: draft, reference: "PO-77", due: "2030-02-01" });
    // A second bill for the same purchase order is refused.
    await expect(addBill(SHOP_ID, vendorId, 5000, { reorderId: draft })).rejects.toMatchObject({ status: 409 });
    // Reversing the bill allows billing it again.
    const billId = (await vendorAccount(SHOP_ID, vendorId, { limit: 100 })).items.find((item) => item.reorder_id === draft && item.kind === "bill")!.id;
    await reverseEntry(SHOP_ID, billId);
    await expect(addBill(SHOP_ID, vendorId, 5000, { reorderId: draft })).resolves.toMatchObject({ vendor_id: vendorId });
  });

  it("never creates a bill unless asked", async () => {
    const { draft } = await confirmedDraft();
    await receiveReorder(draft, 5);
    expect(await sql(`SELECT 1 FROM vendor_ledger WHERE reorder_id = $1`, [draft])).toHaveLength(0);
  });

  it("a failed bill rolls the delivery back", async () => {
    const { draft } = await confirmedDraft();
    await expect(receiveReorder(draft, 5, { amountPaise: 100, dueDate: "not-a-date" })).rejects.toMatchObject({ status: 400 });
    expect((await sql(`SELECT status FROM reorder_drafts WHERE id = $1`, [draft]))[0]!.status).toBe("confirmed");
  });
});

describe("migration 025", () => {
  it("applies twice without error and adds nothing the second time", async () => {
    const db = await database();
    const count = async () => Number((await sql(`SELECT count(*)::int AS n FROM vendor_ledger WHERE note LIKE 'Demo %'`))[0]!.n);
    const before = await count();
    const file = readFileSync(path.join(process.cwd(), "db", "migrations", "025_vendor_payables.sql"), "utf8");
    await db.exec(file);
    await db.exec(file);
    expect(await count()).toBe(before);
  });

  it("seeds demo bills for 30 to 40 of the demo vendors with a mix of statuses", async () => {
    const demo = await sql(
      `SELECT count(DISTINCT vendor_id)::int AS vendors, count(*) FILTER (WHERE kind = 'bill')::int AS bills,
              count(*) FILTER (WHERE kind = 'payment')::int AS payments,
              min(amount_paise) FILTER (WHERE kind = 'bill') AS min_bill, max(amount_paise) FILTER (WHERE kind = 'bill') AS max_bill
       FROM vendor_ledger WHERE note LIKE 'Demo %'`,
    );
    const row = demo[0]!;
    expect(Number(row.vendors)).toBeGreaterThanOrEqual(30);
    expect(Number(row.vendors)).toBeLessThanOrEqual(40);
    expect(Number(row.payments)).toBeGreaterThan(0);
    expect(Number(row.min_bill)).toBeGreaterThanOrEqual(50000);
    expect(Number(row.max_bill)).toBeLessThanOrEqual(1500000);
    const dues = await sql(`SELECT id FROM suppliers WHERE notes = 'Demo vendor (catalogue expansion)'`);
    expect(dues).toHaveLength(100);
    const listed = await vendorDues(SHOP_ID, { limit: 100 });
    const demoOwed = listed.items.filter((item) => item.name.includes(",")); // demo vendor names carry a locality
    expect(demoOwed.length).toBeGreaterThan(0);
    expect(listed.total_overdue_paise).toBeGreaterThan(0);
    expect(listed.items.some((item) => item.overdue_paise === 0)).toBe(true);
    // Fully paid vendors have zero balance and are not listed.
    const settled = await sql(
      `SELECT vendor_id FROM vendor_ledger WHERE note LIKE 'Demo %' GROUP BY vendor_id HAVING sum(sign * amount_paise) = 0`,
    );
    expect(settled.length).toBeGreaterThan(0);
  });
});
