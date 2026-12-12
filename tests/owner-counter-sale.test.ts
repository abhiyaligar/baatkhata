/** Owner "Sell at counter": customer matching, stock/sales/activity side effects, welcome email once, validation, auth. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
const sendMail = vi.fn();
vi.mock("../lib/mail", async (orig) => ({ ...(await orig<Record<string, unknown>>()), sendMail: (m: unknown) => sendMail(m) }));
const session = vi.hoisted(() => ({ valid: true }));
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("../lib/owner-auth", async (orig) => ({ ...(await orig<Record<string, unknown>>()), hasValidOwnerSession: () => session.valid }));

async function lib() {
  return await import("../lib/owner-counter-sale");
}

async function product(): Promise<{ sku: string; id: string; price: number }> {
  const row = (await sql(`SELECT id::text AS id, sku, price_paise::int AS price FROM products WHERE shop_id = $1 AND on_hand >= 10 ORDER BY sku LIMIT 1`, [SHOP_ID]))[0]!;
  return { sku: String(row.sku), id: String(row.id), price: Number(row.price) };
}

const base = { customer_name: "Asha Rao", phone: "98765 43210", email: "asha@shop-mail.in", payment: "cod" };

beforeEach(async () => {
  await resetOrders();
  sendMail.mockReset();
  sendMail.mockResolvedValue({ ok: true, provider: "resend", id: "m1" });
  session.valid = true;
  await sql(`DELETE FROM customers WHERE phone LIKE '%9876543210' OR email = 'asha@shop-mail.in'`).catch(() => undefined);
});

describe("toE164 and parseCounterSaleBody", () => {
  it("defaults to +91 and keeps explicit country codes", async () => {
    const { toE164 } = await lib();
    expect(toE164("98765 43210")).toBe("+919876543210");
    expect(toE164("09876543210")).toBe("+919876543210");
    expect(toE164("919876543210")).toBe("+919876543210");
    expect(toE164("+1 415 555 0100")).toBe("+14155550100");
    expect(toE164("12345")).toBeNull();
    expect(toE164("abc")).toBeNull();
  });

  it("rejects bad input with friendly messages", async () => {
    const { parseCounterSaleBody } = await lib();
    const ok = { ...base, lines: [{ sku: "A", qty: 1 }] };
    expect(parseCounterSaleBody(ok).phone).toBe("+919876543210");
    expect(() => parseCounterSaleBody({ ...ok, customer_name: " " })).toThrow(/name/i);
    expect(() => parseCounterSaleBody({ ...ok, phone: "12" })).toThrow(/phone/i);
    expect(() => parseCounterSaleBody({ ...ok, email: "nope" })).toThrow(/email/i);
    expect(() => parseCounterSaleBody({ ...ok, lines: [] })).toThrow(/item/i);
    expect(() => parseCounterSaleBody({ ...ok, lines: [{ sku: "A", qty: 0 }] })).toThrow(/quantity/i);
    expect(() => parseCounterSaleBody({ ...ok, lines: [{ sku: "A", qty: 1, unit_price_paise: -1 }] })).toThrow(/price/i);
    expect(() => parseCounterSaleBody({ ...ok, lines: Array.from({ length: 51 }, () => ({ sku: "A", qty: 1 })) })).toThrow(/at most/);
    expect(() => parseCounterSaleBody({ ...ok, payment: "card" })).toThrow(/pays/);
  });
});

describe("createOwnerCounterSale", () => {
  it("creates an owner order, takes stock, records sales and activity", async () => {
    const { createOwnerCounterSale, parseCounterSaleBody } = await lib();
    const p = await product();
    const before = Number((await sql(`SELECT on_hand::float AS n FROM products WHERE id = $1`, [p.id]))[0]!.n);
    const input = parseCounterSaleBody({ ...base, lines: [{ sku: p.sku, qty: 2 }] });
    const out = await createOwnerCounterSale(SHOP_ID, input);
    expect(out).toMatchObject({ status: "held_for_counter", total_paise: p.price * 2, customer_created: true });
    const order = (await sql(`SELECT source, pay_method, status, total_paise::int AS t FROM orders WHERE id = $1`, [out.id]))[0]!;
    expect(order).toMatchObject({ source: "owner", pay_method: "counter", status: "held_for_counter", t: p.price * 2 });
    expect(Number((await sql(`SELECT on_hand::float AS n FROM products WHERE id = $1`, [p.id]))[0]!.n)).toBe(before - 2);
    expect((await sql(`SELECT delta::float AS d, reason FROM stock_ledger WHERE order_id = $1`, [out.id]))[0]).toMatchObject({ d: -2, reason: "order_hold" });
    expect(Number((await sql(`SELECT sum(qty)::float AS q FROM sales_daily WHERE product_id = $1`, [p.id]))[0]!.q)).toBeGreaterThanOrEqual(2);
    expect((await sql(`SELECT 1 FROM action_log WHERE action = 'owner_counter_sale' AND detail->>'order_id' = $1`, [out.id])).length).toBe(1);
    expect((await sql(`SELECT phone FROM customers WHERE id = $1`, [out.customer_id]))[0]!.phone).toBe("+919876543210");
  });

  it("paid now and Save & mark paid set status paid; udhaar adds a ledger credit", async () => {
    const { createOwnerCounterSale, parseCounterSaleBody } = await lib();
    const p = await product();
    const lines = [{ sku: p.sku, qty: 1, unit_price_paise: 5000 }];
    const cash = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, email: "", payment: "cash", lines }));
    expect(cash.status).toBe("paid");
    expect((await sql(`SELECT paid_at IS NOT NULL AS p, total_paise::int AS t FROM orders WHERE id = $1`, [cash.id]))[0]).toMatchObject({ p: true, t: 5000 });
    const cod = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, email: "", payment: "cod", mark_paid: true, lines }));
    expect(cod.status).toBe("paid");
    const credit = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, email: "", payment: "udhaar", lines }));
    expect(credit.status).toBe("on_credit");
    expect((await sql(`SELECT amount_paise::int AS a FROM customer_ledger WHERE order_id = $1`, [credit.id]))[0]!.a).toBe(5000);
  });

  it("matches an existing customer by phone (any format) or by email and never creates a duplicate", async () => {
    const { createOwnerCounterSale, parseCounterSaleBody } = await lib();
    const p = await product();
    const lines = [{ sku: p.sku, qty: 1 }];
    const first = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, lines }));
    const byPhone = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, customer_name: "Other", phone: "+91 98765-43210", email: "", lines }));
    expect(byPhone).toMatchObject({ customer_id: first.customer_id, customer_created: false });
    const byEmail = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, phone: "9123456789", email: "ASHA@shop-mail.in", lines }));
    expect(byEmail).toMatchObject({ customer_id: first.customer_id, customer_created: false });
  });

  it("keeps a same-last-10-digits number with another country code as a different customer", async () => {
    const { createOwnerCounterSale, parseCounterSaleBody } = await lib();
    const p = await product();
    const lines = [{ sku: p.sku, qty: 1 }];
    const indian = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, email: "", lines }));
    const uk = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, customer_name: "Tom", phone: "+44 98765 43210", email: "", lines }));
    expect(uk.customer_created).toBe(true);
    expect(uk.customer_id).not.toBe(indian.customer_id);
    await sql(`DELETE FROM customers WHERE id = $1`, [uk.customer_id]).catch(() => undefined);
  });

  it("returns a masked phone and flags an email typed for an existing customer", async () => {
    const { createOwnerCounterSale, parseCounterSaleBody } = await lib();
    const p = await product();
    const lines = [{ sku: p.sku, qty: 1 }];
    const first = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, email: "", lines }));
    expect(first.customer_phone_masked).toBe("+91******3210");
    expect(first.email_ignored).toBe(false);
    const again = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, lines }));
    expect(again).toMatchObject({ customer_created: false, email_ignored: true });
  });

  it("refuses short stock and leaves nothing behind", async () => {
    const { createOwnerCounterSale, parseCounterSaleBody } = await lib();
    const p = await product();
    const orders = Number((await sql(`SELECT count(*)::int AS n FROM orders`))[0]!.n);
    await expect(
      createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, lines: [{ sku: p.sku, qty: 5000 }] })),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, lines: [{ sku: "NOPE-SKU", qty: 1 }] })),
    ).rejects.toMatchObject({ status: 400 });
    expect(Number((await sql(`SELECT count(*)::int AS n FROM orders`))[0]!.n)).toBe(orders);
    expect((await sql(`SELECT 1 FROM customers WHERE phone = '+919876543210'`)).length).toBe(0);
  });
});

describe("welcome email", () => {
  it("is sent once to a new customer with an email, with shop name and bot link", async () => {
    const { createOwnerCounterSale, parseCounterSaleBody } = await lib();
    const { applyOwnerOrderAction } = await import("../lib/order-actions");
    const p = await product();
    const out = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, lines: [{ sku: p.sku, qty: 1 }] }));
    expect(out.welcome_email).toBe("sent");
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0]![0] as { to: string; subject: string; text: string };
    const shop = String((await sql(`SELECT name FROM shops WHERE id = $1`, [SHOP_ID]))[0]!.name);
    expect(mail.to).toBe("asha@shop-mail.in");
    expect(mail.text).toContain(shop);
    expect(mail.text).toContain("https://t.me/baatkhatabot");
    expect(mail.text).toContain("@baatkhatabot");
    expect(mail.text).toMatch(/Hinglish/);
    // Mark paid later does not send it again.
    await applyOwnerOrderAction(out.id, "mark_paid");
    // A second order for the same customer never sends one either.
    const again = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, lines: [{ sku: p.sku, qty: 1 }] }));
    expect(again.welcome_email).toBe("not_due");
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("is not sent for an existing customer or when no email is given", async () => {
    const { createOwnerCounterSale, parseCounterSaleBody } = await lib();
    const p = await product();
    const lines = [{ sku: p.sku, qty: 1 }];
    const none = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, email: "", lines }));
    expect(none.welcome_email).toBe("not_due");
    // Existing customer matched by phone, even if an email is typed now.
    const existing = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, lines }));
    expect(existing.customer_created).toBe(false);
    expect(existing.welcome_email).toBe("not_due");
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("soft-fails when mail is not configured and Mark paid retries it", async () => {
    const { createOwnerCounterSale, parseCounterSaleBody } = await lib();
    const { applyOwnerOrderAction } = await import("../lib/order-actions");
    const p = await product();
    sendMail.mockResolvedValueOnce({ ok: false, reason: "not_configured" });
    const out = await createOwnerCounterSale(SHOP_ID, parseCounterSaleBody({ ...base, lines: [{ sku: p.sku, qty: 1 }] }));
    expect(out.welcome_email).toBe("failed");
    expect((await sql(`SELECT welcome_email_sent_at FROM customers WHERE id = $1`, [out.customer_id]))[0]!.welcome_email_sent_at).toBeNull();
    await applyOwnerOrderAction(out.id, "mark_paid");
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect((await sql(`SELECT welcome_email_sent_at IS NOT NULL AS s FROM customers WHERE id = $1`, [out.customer_id]))[0]!.s).toBe(true);
  });

  it("builds Hindi and English copy when the language is known", async () => {
    const { buildWelcomeEmail } = await import("../lib/welcome-email");
    expect(buildWelcomeEmail({ shopName: "Raju Store", language: "hi" }).text).toContain("https://t.me/baatkhatabot");
    const en = buildWelcomeEmail({ shopName: "Raju Store", customerName: "Asha <b>", language: "en" });
    expect(en.text).not.toMatch(/Hinglish/);
    expect(en.html).toContain("Asha &lt;b&gt;");
  });
});

describe("POST /api/owner/orders", () => {
  it("rejects without an owner session", async () => {
    session.valid = false;
    const { POST } = await import("../app/api/owner/orders/route");
    const res = await POST(new Request("http://x/api/owner/orders", { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
    expect((await sql(`SELECT 1 FROM orders WHERE source = 'owner'`)).length).toBe(0);
  });

  it("returns 400 for invalid input and 201 on success without raw errors", async () => {
    const { POST } = await import("../app/api/owner/orders/route");
    const call = (body: unknown) => POST(new Request("http://x/api/owner/orders", { method: "POST", body: JSON.stringify(body) }));
    const bad = await call({ shop_id: SHOP_ID, ...base, lines: [] });
    expect(bad.status).toBe(400);
    const p = await product();
    const ok = await call({ shop_id: SHOP_ID, ...base, email: "", payment: "cash", lines: [{ sku: p.sku, qty: 1 }] });
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as { status: string }).status).toBe("paid");
    const unknownShop = await call({ shop_id: "22222222-2222-4222-8222-222222222222", ...base, lines: [{ sku: p.sku, qty: 1 }] });
    expect(unknownShop.status).toBe(404);
  });

  it("is on the owner-auth path list", async () => {
    const { pathRequiresOwnerAuth } = await import("../lib/owner-auth");
    expect(pathRequiresOwnerAuth("/api/owner/orders", new URLSearchParams())).toBe(true);
  });
});
