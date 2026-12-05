import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
let signedIn = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));

import { pathRequiresOwnerAuth } from "../lib/owner-auth";
import { SHOP_ID, sql } from "./helpers/transcript";

const list = () => import("../app/api/owner/vendor-payables/route");
const detail = () => import("../app/api/owner/vendor-payables/[vendorId]/route");
const entries = () => import("../app/api/owner/vendor-payables/entries/[entryId]/route");
const receive = () => import("../app/api/reorders/[id]/receive/route");
const suppliers = () => import("../app/api/suppliers/route");

const post = (body: unknown) =>
  new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const get = (query: string) => new Request(`http://localhost/x?${query}`);
const ctx = (vendorId: string) => ({ params: Promise.resolve({ vendorId }) });

let counter = 0;
async function vendor(name: string): Promise<string> {
  counter += 1;
  const rows = await sql(`INSERT INTO suppliers (shop_id, name, lead_time_days) VALUES ($1, $2, 1) RETURNING id`, [SHOP_ID, `${name} ${counter}`]);
  return String(rows[0]!.id);
}

describe("owner vendor payables API", () => {
  beforeEach(() => {
    signedIn = true;
  });

  it("is on the owner-only path list", () => {
    for (const path of ["/api/owner/vendor-payables", "/api/owner/vendor-payables/abc", "/api/owner/vendor-payables/entries/abc"]) {
      expect(pathRequiresOwnerAuth(path, new URLSearchParams()), path).toBe(true);
    }
  });

  it("rejects every route without an owner session", async () => {
    signedIn = false;
    const id = "00000000-0000-4000-8000-000000000000";
    expect((await (await list()).GET(get(`shop_id=${SHOP_ID}`))).status).toBe(401);
    expect((await (await detail()).GET(get(`shop_id=${SHOP_ID}`), ctx(id))).status).toBe(401);
    expect((await (await detail()).POST(post({ shop_id: SHOP_ID, action: "add_bill", amount_rupees: 1 }), ctx(id))).status).toBe(401);
    expect((await (await entries()).POST(post({ shop_id: SHOP_ID }), { params: Promise.resolve({ entryId: id }) })).status).toBe(401);
  });

  it("add bill, pay, overpay refusal, advance, list, ledger and reversal", async () => {
    const id = await vendor("Api Payables Vendor");
    const bill = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "add_bill", amount_rupees: 1500, bill_no: "INV-9", due_date: "2030-03-01" }), ctx(id));
    expect(bill.status).toBe(200);
    expect((await bill.json()).balance_paise).toBe(150000);

    const over = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "record_payment", method: "upi", amount_rupees: 2000 }), ctx(id));
    expect(over.status).toBe(409);
    const noMethod = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "record_payment", amount_rupees: 10 }), ctx(id));
    expect(noMethod.status).toBe(400);
    const badAmount = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "add_bill", amount_rupees: "12.345" }), ctx(id));
    expect(badAmount.status).toBe(400);
    const paid = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "record_payment", method: "cheque", amount_rupees: 500, reference: "CHQ 12" }), ctx(id));
    expect((await paid.json()).balance_paise).toBe(100000);

    const listed = await (await (await list()).GET(get(`shop_id=${SHOP_ID}&q=Api%20Payables&limit=10&offset=0`))).json();
    expect(listed.total).toBe(1);
    expect(listed.vendors[0].balance_paise).toBe(100000);
    expect(listed.vendors[0].next_due_date).toBe("2030-03-01");
    expect(listed.total_outstanding_paise).toBe(100000);
    expect(listed.shop_totals.vendors_owed).toBeGreaterThanOrEqual(1);

    const ledger = await (await (await detail()).GET(get(`shop_id=${SHOP_ID}&limit=10`), ctx(id))).json();
    expect(ledger.items).toHaveLength(2);
    const payment = ledger.items.find((item: { kind: string }) => item.kind === "payment");
    expect(payment.reference).toBe("CHQ 12");
    const rev = await (await entries()).POST(post({ shop_id: SHOP_ID }), { params: Promise.resolve({ entryId: payment.id }) });
    expect(rev.status).toBe(200);
    expect((await rev.json()).balance_paise).toBe(150000);
    const again = await (await entries()).POST(post({ shop_id: SHOP_ID }), { params: Promise.resolve({ entryId: payment.id }) });
    expect(again.status).toBe(409);

    const advance = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "record_payment", method: "cash", amount_rupees: 2000, advance: true }), ctx(id));
    expect((await advance.json()).balance_paise).toBe(-50000);
  });

  it("sets credit days and uses them for a bill without a due date", async () => {
    const id = await vendor("Credit Days Vendor");
    expect((await (await detail()).POST(post({ shop_id: SHOP_ID, action: "set_credit_days", credit_days: 45 }), ctx(id))).status).toBe(200);
    const bill = await (await (await detail()).POST(post({ shop_id: SHOP_ID, action: "add_bill", amount_rupees: 100 }), ctx(id))).json();
    const expected = (await sql(`SELECT to_char(current_date + 45, 'YYYY-MM-DD') AS d`))[0]!.d;
    expect(bill.due_date).toBe(expected);
    expect((await (await detail()).POST(post({ shop_id: SHOP_ID, action: "set_credit_days", credit_days: 999 }), ctx(id))).status).toBe(400);
    expect((await (await detail()).POST(post({ shop_id: SHOP_ID, action: "nope" }), ctx(id))).status).toBe(400);
  });

  it("Mark delivered can record the bill, and a second delivery bill is refused", async () => {
    const product = (await sql(`SELECT id, supplier_id FROM products WHERE shop_id = $1 AND active = true ORDER BY sku LIMIT 1`, [SHOP_ID]))[0]!;
    const insertDraft = async () =>
      String(
        (
          await sql(
            `INSERT INTO reorder_drafts (shop_id, product_id, supplier_id, suggested_qty, confidence, explanation, status)
             VALUES ($1, $2, $3, 4, 0.9, 'test', 'auto_created') RETURNING id`,
            [SHOP_ID, product.id, product.supplier_id],
          )
        )[0]!.id,
      );
    const draft = await insertDraft();
    const res = await (await receive()).POST(post({ bill: { amount_rupees: "250.50", bill_no: "D-1" } }), { params: Promise.resolve({ id: draft }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.bill.amount_paise).toBe(25050);
    const bad = await insertDraft();
    const refused = await (await receive()).POST(post({ bill: { amount_rupees: "abc" } }), { params: Promise.resolve({ id: bad }) });
    expect(refused.status).toBe(400);
    const dup = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "add_bill", amount_rupees: 5, reorder_id: draft }), ctx(String(product.supplier_id)));
    expect(dup.status).toBe(409);
  });

  it("pages the vendor list only when asked and keeps the plain response otherwise", async () => {
    await vendor("Paging Vendor");
    const plain = await (await (await suppliers()).GET(get(`shop_id=${SHOP_ID}`))).json();
    expect(plain.total).toBeUndefined();
    expect(plain.vendors.length).toBeGreaterThan(100);
    const page = await (await (await suppliers()).GET(get(`shop_id=${SHOP_ID}&limit=10&offset=10`))).json();
    expect(page.vendors).toHaveLength(10);
    expect(page.total).toBe(plain.vendors.length);
    expect(page.offset).toBe(10);
    expect(page.vendors[0]).toHaveProperty("credit_days");
    const search = await (await (await suppliers()).GET(get(`shop_id=${SHOP_ID}&limit=10&q=Paging%20Vendor`))).json();
    expect(search.total).toBe(1);
  });
});
