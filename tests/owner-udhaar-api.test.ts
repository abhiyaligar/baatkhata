import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
let signedIn = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));
const sendTelegramText = vi.fn(async (_chat: string, _text: string) => undefined);
vi.mock("../lib/webhooks/telegram", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sendTelegramText: (chat: string, text: string) => sendTelegramText(chat, text),
}));

import { badgeLabel, navBadgeCounts } from "../lib/owner-nav-badges";
import { pathRequiresOwnerAuth } from "../lib/owner-auth";
import { rupeesToPaise } from "../lib/udhaar-input";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const list = () => import("../app/api/owner/udhaar/route");
const detail = () => import("../app/api/owner/udhaar/[customerId]/route");
const entries = () => import("../app/api/owner/udhaar/entries/[entryId]/route");
const settings = () => import("../app/api/owner/udhaar/settings/route");

const post = (body: unknown) =>
  new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const get = (query: string) => new Request(`http://localhost/x?${query}`);
const ctx = (customerId: string) => ({ params: Promise.resolve({ customerId }) });

async function customer(name: string, telegram: string | null = null): Promise<string> {
  const rows = await sql(
    `INSERT INTO customers (shop_id, name, phone, telegram_chat_id, language) VALUES ($1, $2, '9000000001', $3, 'en') RETURNING id`,
    [SHOP_ID, name, telegram],
  );
  return String(rows[0]!.id);
}

describe("owner udhaar API", () => {
  beforeEach(async () => {
    signedIn = true;
    sendTelegramText.mockClear();
    await resetOrders();
  });

  it("is on the owner-only path list", () => {
    for (const path of ["/api/owner/udhaar", "/api/owner/udhaar/abc", "/api/owner/udhaar/entries/abc", "/api/owner/udhaar/settings"]) {
      expect(pathRequiresOwnerAuth(path, new URLSearchParams()), path).toBe(true);
    }
  });

  it("rejects every route without an owner session", async () => {
    signedIn = false;
    const id = "00000000-0000-4000-8000-000000000000";
    expect((await (await list()).GET(get(`shop_id=${SHOP_ID}`))).status).toBe(401);
    expect((await (await detail()).GET(get(`shop_id=${SHOP_ID}`), ctx(id))).status).toBe(401);
    expect((await (await detail()).POST(post({ shop_id: SHOP_ID, action: "add_credit", amount_rupees: 1 }), ctx(id))).status).toBe(401);
    expect((await (await entries()).POST(post({ shop_id: SHOP_ID }), { params: Promise.resolve({ entryId: id }) })).status).toBe(401);
    expect((await (await settings()).POST(post({ shop_id: SHOP_ID, customer_enabled: true }))).status).toBe(401);
  });

  it("converts rupees to paise and refuses bad amounts", () => {
    expect(rupeesToPaise("250.5")).toBe(25050);
    expect(rupeesToPaise(10)).toBe(1000);
    for (const bad of [0, "0", -5, "1.234", "abc", "", null, 99999999999]) expect(() => rupeesToPaise(bad), String(bad)).toThrow();
  });

  it("add credit, record payment, list, ledger and reversal", async () => {
    const id = await customer("Zed Udhaar Test");
    const credit = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "add_credit", amount_rupees: 500, note: "rice" }), ctx(id));
    expect(credit.status).toBe(200);
    expect((await credit.json()).balance_paise).toBe(50000);

    const over = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "record_payment", method: "cash", amount_rupees: 900 }), ctx(id));
    expect(over.status).toBe(409);
    const noMethod = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "record_payment", amount_rupees: 10 }), ctx(id));
    expect(noMethod.status).toBe(400);
    const paid = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "record_payment", method: "upi", amount_rupees: 200 }), ctx(id));
    expect((await paid.json()).balance_paise).toBe(30000);

    const listed = await (await (await list()).GET(get(`shop_id=${SHOP_ID}&q=Zed%20Udhaar&limit=10&offset=0`))).json();
    expect(listed.total).toBe(1);
    expect(listed.customers[0].balance_paise).toBe(30000);
    expect(listed.total_outstanding_paise).toBe(30000);

    const ledger = await (await (await detail()).GET(get(`shop_id=${SHOP_ID}&limit=10`), ctx(id))).json();
    expect(ledger.items).toHaveLength(2);
    const payment = ledger.items.find((item: { kind: string }) => item.kind === "payment");
    const rev = await (await entries()).POST(post({ shop_id: SHOP_ID }), { params: Promise.resolve({ entryId: payment.id }) });
    expect(rev.status).toBe(200);
    expect((await rev.json()).balance_paise).toBe(50000);
    const again = await (await entries()).POST(post({ shop_id: SHOP_ID }), { params: Promise.resolve({ entryId: payment.id }) });
    expect(again.status).toBe(409);
  });

  it("sorts and pages the list", async () => {
    const a = await customer("Aaa Sort Test");
    const b = await customer("Bbb Sort Test");
    await (await detail()).POST(post({ shop_id: SHOP_ID, action: "add_credit", amount_rupees: 100 }), ctx(a));
    await (await detail()).POST(post({ shop_id: SHOP_ID, action: "add_credit", amount_rupees: 900 }), ctx(b));
    const byBalance = await (await (await list()).GET(get(`shop_id=${SHOP_ID}&q=Sort%20Test&sort=balance&dir=desc`))).json();
    expect(byBalance.customers.map((c: { name: string }) => c.name)).toEqual(["Bbb Sort Test", "Aaa Sort Test"]);
    const byName = await (await (await list()).GET(get(`shop_id=${SHOP_ID}&q=Sort%20Test&sort=name&dir=asc&limit=1&offset=1`))).json();
    expect(byName.customers.map((c: { name: string }) => c.name)).toEqual(["Bbb Sort Test"]);
    expect(byName.total).toBe(2);
    expect(byName.total_outstanding_paise).toBe(100000);
  });

  it("sends a reminder only on request and explains when nothing can reach the customer", async () => {
    const quiet = await customer("Quiet Customer");
    await (await detail()).POST(post({ shop_id: SHOP_ID, action: "add_credit", amount_rupees: 80 }), ctx(quiet));
    const none = await (await detail()).POST(post({ shop_id: SHOP_ID, action: "send_reminder" }), ctx(quiet));
    expect(none.status).toBe(409);
    expect((await none.json()).error).toMatch(/cannot reach/i);

    const settled = await customer("Settled Customer");
    expect((await (await detail()).POST(post({ shop_id: SHOP_ID, action: "send_reminder" }), ctx(settled))).status).toBe(409);
    expect(sendTelegramText).not.toHaveBeenCalled();
  });

  it("customer-side udhaar setting defaults off and toggles", async () => {
    const before = await (await (await settings()).GET(get(`shop_id=${SHOP_ID}`))).json();
    expect(before.customer_enabled).toBe(false);
    expect((await (await settings()).POST(post({ shop_id: SHOP_ID, customer_enabled: "yes" }))).status).toBe(400);
    const on = await (await settings()).POST(post({ shop_id: SHOP_ID, customer_enabled: true }));
    expect((await on.json()).customer_enabled).toBe(true);
    expect((await (await (await settings()).GET(get(`shop_id=${SHOP_ID}`))).json()).customer_enabled).toBe(true);
    await (await settings()).POST(post({ shop_id: SHOP_ID, customer_enabled: false }));
  });

  it("nav badge counts customers who owe", () => {
    const base = { drafts: [], orders: [], alerts: [] };
    expect(navBadgeCounts({ ...base, udhaarOwing: 7 }).udhaar).toBe(7);
    expect(navBadgeCounts(base).udhaar).toBeUndefined();
    expect(badgeLabel(0)).toBe("");
  });
});
