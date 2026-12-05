import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
const sendTelegramText = vi.fn(async (_chat: string, _text: string) => undefined);
vi.mock("../lib/webhooks/telegram", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sendTelegramText: (chat: string, text: string) => sendTelegramText(chat, text),
}));
let signedIn = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));

import { readFileSync } from "node:fs";
import { CHAT_LANGUAGE_PREFERENCE_IDS } from "../lib/chat-language-preference";
import { BRIEF_TEXTS } from "../lib/daily-brief-templates";
import { buildBriefData, renderBrief, shopYesterday, type BriefData } from "../lib/daily-brief";
import { MAX_ATTEMPTS, claim, isDue, schedulerEnabled, startDailyBriefScheduler, tick, type SchedulerDeps } from "../lib/daily-brief-scheduler";
import { OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import { OWNER_AI_DEFAULT_FAVORITES } from "../lib/owner-ai-favorites";
import { ownerLanguageSystemAddon } from "../lib/owner-assistant-language";
import { tryRunBriefTool } from "../lib/owner-assistant-brief";
import { checkReplyNumbers } from "../lib/owner-money-check";
import { addCredit } from "../lib/udhaar";
import { addBill } from "../lib/vendor-payables";
import { shopCalendarDay } from "../lib/shop-time";
import { SHOP_ID, database, resetOrders, sql } from "./helpers/transcript";

const db = {
  query: async (text: string, params?: unknown[]) =>
    (await database()).query(text, params as unknown[]) as Promise<{ rows: Array<Record<string, unknown>> }>,
};
const post = (body: unknown) =>
  new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const put = (body: unknown) =>
  new Request("http://localhost/x", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

const DAY = "2026-05-10";
const TODAY = "2026-05-11";
/** 2026-05-11 08:30 in Asia/Kolkata. */
const NOW = new Date("2026-05-11T03:00:00Z");

async function seedYesterdayOrders() {
  const product = (await sql(`SELECT id FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 2`, [SHOP_ID])) as Array<{ id: string }>;
  await sql(`UPDATE products SET cost_paise = NULL WHERE shop_id = $1`, [SHOP_ID]);
  await sql(`UPDATE products SET cost_paise = 1000 WHERE id = $1`, [product[0]!.id]);
  for (const [status, total] of [["paid", 5000], ["held_for_counter", 3000], ["on_credit", 2000]] as const) {
    const order = await sql(
      `INSERT INTO orders (shop_id, status, subtotal_paise, total_paise, input_format, raw_text, created_at)
       VALUES ($1, $2, $3, $3, 'text', 'x', $4::timestamptz) RETURNING id`,
      [SHOP_ID, status, total, "2026-05-10T06:00:00Z"],
    );
    await sql(
      `INSERT INTO order_lines (order_id, product_id, raw_phrase, qty, fulfilled_qty, price_paise, line_total_paise, match_reason, decision)
       VALUES ($1, $2, 'x', 2, 2, $3, $3, 'test', 'accept')`,
      [order[0]!.id, product[0]!.id, total],
    );
  }
  // Margin reads sales_daily x price: the three orders sold 6 units that day.
  await sql(`INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed) VALUES ($1, $2, '2026-05-10', 6, true)
             ON CONFLICT (shop_id, product_id, day) DO UPDATE SET qty = 6`, [SHOP_ID, product[0]!.id]);
  // An order from the day before and one today must not count.
  await sql(
    `INSERT INTO orders (shop_id, status, subtotal_paise, total_paise, input_format, raw_text, created_at)
     VALUES ($1, 'paid', 9900, 9900, 'text', 'x', '2026-05-09T06:00:00Z'), ($1, 'paid', 7700, 7700, 'text', 'x', '2026-05-11T02:00:00Z')`,
    [SHOP_ID],
  );
}

beforeEach(async () => {
  signedIn = true;
  sendTelegramText.mockClear();
  process.env.TELEGRAM_BOT_TOKEN = "test-token";
  await resetOrders();
  await sql(`DELETE FROM shop_daily_brief_log`);
  await sql(`DELETE FROM shop_daily_brief_settings`);
  await sql(`DELETE FROM shop_channels WHERE shop_id = $1`, [SHOP_ID]);
});

describe("migration", () => {
  it("is additive and idempotent", () => {
    const sqlText = readFileSync("db/migrations/026_daily_brief.sql", "utf8");
    expect(sqlText).not.toMatch(/DROP\s+(TABLE|COLUMN)/i);
    expect(sqlText.match(/CREATE TABLE/g)).toHaveLength(2);
    expect(sqlText.match(/IF NOT EXISTS/g)).toHaveLength(2);
  });
});

describe("buildBriefData", () => {
  it("uses yesterday in shop time and splits paid, held and credit", async () => {
    await seedYesterdayOrders();
    const data = await buildBriefData(SHOP_ID, { now: NOW });
    expect(data.day).toBe(DAY);
    expect(data.today).toBe(TODAY);
    expect(data.sales).toMatchObject({
      order_count: 3,
      units: 6,
      value_paise: 10000,
      paid_paise: 5000,
      held_paise: 3000,
      credit_paise: 2000,
    });
    expect(data.margin.margin_paise).not.toBeNull();
    expect(data.margin.skus_without_cost).toBeGreaterThan(0);
    // Held-for-counter and credit orders are not "waiting for payment": only choose-payment and UPI drafts are.
    expect(data.waiting_payment).toEqual({ count: 0, value_paise: 0 });
    await sql(
      `INSERT INTO orders (shop_id, status, subtotal_paise, total_paise, input_format, raw_text, created_at)
       VALUES ($1, 'upi_draft', 700, 700, 'text', 'x', '2026-04-01T06:00:00Z'), ($1, 'awaiting_payment_choice', 300, 300, 'text', 'x', now()),
              ($1, 'held_for_counter', 900, 900, 'text', 'x', now())`,
      [SHOP_ID],
    );
    const again = await buildBriefData(SHOP_ID, { now: NOW });
    expect(again.waiting_payment).toEqual({ count: 2, value_paise: 1000 });
    expect(renderBrief(again, "hinglish")).toContain("Payment ka intezaar karte order: 2");
  });

  it("flags margin built on placeholder costs as an estimate", async () => {
    await seedYesterdayOrders();
    const [prod] = (await sql(`SELECT id FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 1`, [SHOP_ID])) as Array<{ id: string }>;
    await sql(`UPDATE products SET cost_is_placeholder = true WHERE id = $1`, [prod!.id]);
    const data = await buildBriefData(SHOP_ID, { now: NOW });
    expect(data.margin.estimated_cost_skus).toBe(1);
    expect(renderBrief(data, "en")).toContain("estimated cost");
    await sql(`UPDATE products SET cost_is_placeholder = false WHERE id = $1`, [prod!.id]);
    const real = await buildBriefData(SHOP_ID, { now: NOW });
    expect(real.margin.estimated_cost_skus).toBe(0);
    expect(renderBrief(real, "en")).not.toContain("estimated cost");
  });

  it("takes units from orders and margin from sales_daily, and the two can differ", async () => {
    await seedYesterdayOrders();
    const [prod] = (await sql(`SELECT id FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 1`, [SHOP_ID])) as Array<{ id: string }>;
    const before = await buildBriefData(SHOP_ID, { now: NOW });
    await sql(`UPDATE sales_daily SET qty = 1 WHERE shop_id = $1 AND product_id = $2 AND day = '2026-05-10'`, [SHOP_ID, prod!.id]);
    const after = await buildBriefData(SHOP_ID, { now: NOW });
    expect(after.sales.units).toBe(before.sales.units);
    expect(after.sales.units).toBe(6);
    expect(after.margin.margin_paise).not.toBe(before.margin.margin_paise);
    await sql(`DELETE FROM sales_daily WHERE shop_id = $1 AND day = '2026-05-10'`, [SHOP_ID]);
    const none = await buildBriefData(SHOP_ID, { now: NOW });
    expect(none.sales.units).toBe(6);
    expect(none.margin.margin_paise).toBeNull();
  });

  it("reports udhaar, vendor dues, out of stock and drafts, and counts SKUs without cost", async () => {
    const [prod] = (await sql(`SELECT id, sku FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 1`, [SHOP_ID])) as Array<{ id: string; sku: string }>;
    await sql(`UPDATE products SET on_hand = 0 WHERE id = $1`, [prod!.id]);
    const customer = await sql(`INSERT INTO customers (shop_id, name, phone, language) VALUES ($1, 'Brief Customer', '9811111111', 'en') RETURNING id`, [SHOP_ID]);
    await addCredit(SHOP_ID, String(customer[0]!.id), 45000);
    const vendor = await sql(`INSERT INTO suppliers (shop_id, name, lead_time_days) VALUES ($1, 'Brief Vendor', 2) RETURNING id`, [SHOP_ID]);
    await addBill(SHOP_ID, String(vendor[0]!.id), 70000, { dueDate: "2026-05-12" });
    const data = await buildBriefData(SHOP_ID, { now: NOW });
    expect(data.out_of_stock_count).toBeGreaterThanOrEqual(1);
    expect(data.udhaar.total_paise).toBeGreaterThanOrEqual(45000);
    expect(data.vendors.due_soon.map((v) => v.name)).toContain("Brief Vendor");
    expect(data.udhaar.top.length).toBeLessThanOrEqual(3);
    expect(data.vendors.total_paise).toBeGreaterThan(0);
    expect(data.margin.skus_without_cost).toBeGreaterThanOrEqual(0);
    const text = renderBrief(data, "en");
    expect(text).toContain("Udhaar to collect");
    expect(text).toContain("You owe vendors");
    expect(text.length).toBeLessThan(1500);
  });

  it("computes the shop day, not the UTC day", () => {
    expect(shopYesterday(new Date("2026-05-10T20:00:00Z"))).toBe("2026-05-10");
    expect(shopCalendarDay(new Date("2026-05-10T20:00:00Z"))).toBe("2026-05-11");
  });
});

function sample(overrides: Partial<BriefData> = {}): BriefData {
  return {
    shop_name: "Ravi Stores",
    day: DAY,
    today: TODAY,
    sales: { order_count: 12, units: 40, value_paise: 123400, paid_paise: 100000, paid_count: 9, held_paise: 13400, held_count: 2, credit_paise: 10000, credit_count: 1 },
    margin: { margin_paise: 20000, margin_percent: 16.2, skus_without_cost: 7, estimated_cost_skus: 2 },
    low_stock: [{ name: "Atta", on_hand: 2 }, { name: "Dal", on_hand: 1 }],
    low_stock_count: 5,
    out_of_stock: [{ name: "Salt" }],
    out_of_stock_count: 1,
    reorder_drafts_waiting: 2,
    purchase_orders_open: 1,
    waiting_payment: { count: 3, value_paise: 45000 },
    udhaar: { total_paise: 250000, customers: 8, overdue_customers: 3, top: [{ name: "Asha", balance_paise: 90000 }] },
    vendors: { total_paise: 400000, vendors_owed: 4, overdue_paise: 100000, due_soon: [{ name: "Sharma", balance_paise: 50000, due_date: "2026-05-13" }] },
    unmatched: [{ phrase: "jeera", count: 2 }],
    ...overrides,
  };
}

describe("renderBrief", () => {
  it("renders every section in all 11 languages with numbers and no leftover placeholders", () => {
    expect(Object.keys(BRIEF_TEXTS).sort()).toEqual([...CHAT_LANGUAGE_PREFERENCE_IDS].sort());
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) {
      const text = renderBrief(sample(), id);
      expect(text, id).toContain("12");
      expect(text, id).toContain("₹1234.00");
      expect(text, id).toContain("₹2500.00");
      expect(text, id).toContain("₹4000.00");
      expect(text, id).not.toMatch(/\{|\}|\bundefined\b|\bNaN\b|\bnull\b/);
      expect(text, id).not.toContain("—");
      expect(text.split("\n").length, id).toBeGreaterThanOrEqual(10);
      expect(text.length, id).toBeLessThan(2000);
    }
  });

  it("omits empty sections and says so when nothing needs attention", () => {
    const empty = sample({
      sales: { order_count: 0, units: 0, value_paise: 0, paid_paise: 0, paid_count: 0, held_paise: 0, held_count: 0, credit_paise: 0, credit_count: 0 },
      margin: { margin_paise: null, margin_percent: null, skus_without_cost: 0, estimated_cost_skus: 0 },
      low_stock: [], low_stock_count: 0, out_of_stock: [], out_of_stock_count: 0,
      reorder_drafts_waiting: 0, purchase_orders_open: 0, waiting_payment: { count: 0, value_paise: 0 },
      udhaar: { total_paise: 0, customers: 0, overdue_customers: 0, top: [] },
      vendors: { total_paise: 0, vendors_owed: 0, overdue_paise: 0, due_soon: [] },
      unmatched: [],
    });
    const text = renderBrief(empty, "en");
    expect(text).toContain("no orders");
    expect(text).toContain("Nothing needs your attention");
    expect(text).not.toContain("Udhaar");
    expect(text).not.toContain("vendors");
    expect(text.split("\n")).toHaveLength(3);
  });

  it("flags non-English templates for native-speaker review in source", () => {
    expect(readFileSync("lib/daily-brief-templates.ts", "utf8")).toContain("NEEDS NATIVE-SPEAKER REVIEW");
  });
});

describe("isDue", () => {
  it("compares the Asia/Kolkata clock, not UTC", () => {
    expect(isDue(new Date("2026-05-11T02:29:00Z"), "08:00")).toBe(false); // 07:59 IST
    expect(isDue(new Date("2026-05-11T02:30:00Z"), "08:00")).toBe(true); // 08:00 IST
    expect(isDue(new Date("2026-05-11T08:00:00Z"), "08:00")).toBe(true);
    expect(isDue(new Date("2026-05-11T08:00:00Z"), "bad")).toBe(false);
  });
  it("rolls over at shop midnight", () => {
    // 23:59 IST is due, 00:00 IST on the next day is not until the send time comes round again.
    expect(isDue(new Date("2026-05-11T18:29:00Z"), "08:00")).toBe(true);
    expect(isDue(new Date("2026-05-11T18:30:00Z"), "08:00")).toBe(false);
    expect(isDue(new Date("2026-05-11T18:30:00Z"), "00:00")).toBe(true);
  });
});

describe("claim", () => {
  it("lets only one caller claim a day, even concurrently", async () => {
    const results = await Promise.all([claim(db, SHOP_ID, TODAY), claim(db, SHOP_ID, TODAY), claim(db, SHOP_ID, TODAY)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await claim(db, SHOP_ID, TODAY)).toBe(false);
    expect(await claim(db, SHOP_ID, "2026-05-12")).toBe(true);
  });
  it("re-claims a failed day only after the retry delay and up to the attempt limit", async () => {
    expect(await claim(db, SHOP_ID, TODAY)).toBe(true);
    await sql(`UPDATE shop_daily_brief_log SET status = 'failed'`);
    expect(await claim(db, SHOP_ID, TODAY)).toBe(false); // too soon
    for (let n = 1; n < MAX_ATTEMPTS; n += 1) {
      await sql(`UPDATE shop_daily_brief_log SET status = 'failed', claimed_at = now() - interval '10 minutes'`);
      expect(await claim(db, SHOP_ID, TODAY)).toBe(true);
    }
    await sql(`UPDATE shop_daily_brief_log SET status = 'failed', claimed_at = now() - interval '10 minutes'`);
    expect(await claim(db, SHOP_ID, TODAY)).toBe(false);
  });
  it("never re-claims a row stuck in sending or already sent", async () => {
    expect(await claim(db, SHOP_ID, TODAY)).toBe(true);
    await sql(`UPDATE shop_daily_brief_log SET claimed_at = now() - interval '1 day'`);
    expect(await claim(db, SHOP_ID, TODAY)).toBe(false);
    await sql(`UPDATE shop_daily_brief_log SET status = 'sent'`);
    expect(await claim(db, SHOP_ID, TODAY)).toBe(false);
  });
});

function deps(overrides: Partial<SchedulerDeps> = {}): SchedulerDeps {
  return {
    db,
    now: () => NOW,
    shops: async () => [{ shop_id: SHOP_ID, send_time: "08:00" }],
    gap: async () => null,
    send: vi.fn(async () => ({ channel: "telegram" })),
    log: () => undefined,
    ...overrides,
  };
}

describe("scheduler tick", () => {
  it("sends once per shop per day across repeated ticks and instances", async () => {
    const send = vi.fn(async () => ({ channel: "telegram" }));
    const a = deps({ send });
    const b = deps({ send });
    const sent = (await Promise.all([tick(a), tick(b), tick(a)])).flat();
    expect(sent).toEqual([SHOP_ID]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await tick(a)).toEqual([]);
    const rows = await sql(`SELECT status, channel, to_char(brief_day, 'YYYY-MM-DD') AS d, sent_at FROM shop_daily_brief_log`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "sent", channel: "telegram", d: TODAY });
    expect(rows[0]!.sent_at).not.toBeNull();
    // The next shop day sends again.
    const next = deps({ send, now: () => new Date("2026-05-12T03:00:00Z") });
    expect(await tick(next)).toEqual([SHOP_ID]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("does nothing before the send time", async () => {
    const send = vi.fn(async () => ({ channel: "telegram" }));
    expect(await tick(deps({ send, now: () => new Date("2026-05-11T01:00:00Z") }))).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    expect(await sql(`SELECT 1 FROM shop_daily_brief_log`)).toHaveLength(0);
  });

  it("records a failure with the error and retries later, never throwing", async () => {
    const send = vi.fn(async () => {
      throw new Error("telegram down");
    });
    expect(await tick(deps({ send }))).toEqual([]);
    let rows = await sql(`SELECT status, error, attempts FROM shop_daily_brief_log`);
    expect(rows[0]).toMatchObject({ status: "failed", error: "telegram down", attempts: 1 });
    expect(await tick(deps({ send }))).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1); // retry delay not over yet
    await sql(`UPDATE shop_daily_brief_log SET claimed_at = now() - interval '10 minutes'`);
    const ok = vi.fn(async () => ({ channel: "telegram" }));
    expect(await tick(deps({ send: ok }))).toEqual([SHOP_ID]);
    rows = await sql(`SELECT status, attempts FROM shop_daily_brief_log`);
    expect(rows[0]).toMatchObject({ status: "sent", attempts: 2 });
  });

  it("records no_channel once, does not send, and sends after a channel is set", async () => {
    const send = vi.fn(async () => ({ channel: "telegram" }));
    let gap: string | null = "No Telegram chat is set up for this shop";
    const d = deps({ send, gap: async () => gap });
    await tick(d);
    await tick(d);
    expect(send).not.toHaveBeenCalled();
    expect(await sql(`SELECT status FROM shop_daily_brief_log`)).toEqual([{ status: "no_channel" }]);
    gap = null;
    expect(await tick(d)).toEqual([SHOP_ID]);
  });

  it("one failing shop does not stop the others", async () => {
    const other = "22222222-2222-4222-8222-222222222222";
    await sql(`INSERT INTO shops (id, name, owner_phone, upi_vpa) VALUES ($1, 'Other', '9000000000', 'o@upi') ON CONFLICT DO NOTHING`, [other]);
    const send = vi.fn(async (shopId: string) => {
      if (shopId === SHOP_ID) throw new Error("boom");
      return { channel: "telegram" };
    });
    const d = deps({
      send,
      shops: async () => [{ shop_id: SHOP_ID, send_time: "08:00" }, { shop_id: other, send_time: "08:00" }],
    });
    expect(await tick(d)).toEqual([other]);
    await sql(`DELETE FROM shop_daily_brief_log WHERE shop_id = $1`, [other]);
    await sql(`DELETE FROM shops WHERE id = $1`, [other]);
  });

  it("is not started under test or during build, and is off without a database", () => {
    expect(schedulerEnabled()).toBe(false);
    expect(schedulerEnabled({ NODE_ENV: "production", DATABASE_URL: "postgres://x" } as NodeJS.ProcessEnv)).toBe(true);
    expect(schedulerEnabled({ NODE_ENV: "production", DATABASE_URL: "postgres://x", NEXT_PHASE: "phase-production-build" } as NodeJS.ProcessEnv)).toBe(false);
    expect(schedulerEnabled({ NODE_ENV: "production", DATABASE_URL: "postgres://x", VITEST: "1" } as NodeJS.ProcessEnv)).toBe(false);
    expect(schedulerEnabled({ NODE_ENV: "production" } as NodeJS.ProcessEnv)).toBe(false);
    expect(schedulerEnabled({ NODE_ENV: "production", DATABASE_URL: "postgres://x", DAILY_BRIEF_SCHEDULER: "0" } as NodeJS.ProcessEnv)).toBe(false);
    const stop = startDailyBriefScheduler();
    expect(typeof stop).toBe("function");
    stop();
  });

  it("is registered in instrumentation next to the warm-up", () => {
    expect(readFileSync("instrumentation.ts", "utf8")).toContain("startDailyBriefScheduler");
  });
});

describe("owner API", () => {
  const settings = () => import("../app/api/owner/daily-brief/route");
  const preview = () => import("../app/api/owner/daily-brief/preview/route");
  const sendNow = () => import("../app/api/owner/daily-brief/send-now/route");
  const get = (q: string) => new Request(`http://localhost/x?${q}`);

  it("refuses without an owner session", async () => {
    signedIn = false;
    expect((await (await settings()).GET(get(`shop_id=${SHOP_ID}`))).status).toBe(401);
    expect((await (await settings()).PUT(put({ shop_id: SHOP_ID }))).status).toBe(401);
    expect((await (await preview()).GET(get(`shop_id=${SHOP_ID}`))).status).toBe(401);
    expect((await (await sendNow()).POST(post({ shop_id: SHOP_ID }))).status).toBe(401);
  });

  it("returns defaults with the no-channel message, validates and saves settings", async () => {
    const first = await (await (await settings()).GET(get(`shop_id=${SHOP_ID}`))).json();
    expect(first).toMatchObject({ enabled: true, send_time: "08:00", channel: "none", last_send: null });
    expect(first.channel_gap).toContain("No Telegram chat is set up for this shop");
    expect((await (await settings()).GET(get(""))).status).toBe(400);
    for (const bad of ["25:00", "8:00", "08:60", "", 800, null]) {
      expect((await (await settings()).PUT(put({ shop_id: SHOP_ID, send_time: bad }))).status, String(bad)).toBe(400);
    }
    expect((await (await settings()).PUT(put({ shop_id: SHOP_ID, enabled: "yes" }))).status).toBe(400);
    expect((await (await settings()).PUT(put({ shop_id: "nope", enabled: true }))).status).toBe(400);
    const saved = await (await (await settings()).PUT(put({ shop_id: SHOP_ID, enabled: false, send_time: "21:30" }))).json();
    expect(saved).toMatchObject({ enabled: false, send_time: "21:30" });
    const again = await (await (await settings()).GET(get(`shop_id=${SHOP_ID}`))).json();
    expect(again).toMatchObject({ enabled: false, send_time: "21:30" });
  });

  it("previews without sending and without writing the log", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id) VALUES ($1, 'telegram', '12345')`, [SHOP_ID]);
    const res = await (await preview()).GET(get(`shop_id=${SHOP_ID}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(String(body.text).length).toBeGreaterThan(20);
    expect(sendTelegramText).not.toHaveBeenCalled();
    expect(await sql(`SELECT 1 FROM shop_daily_brief_log`)).toHaveLength(0);
  });

  it("send-now sends the brief to the saved chat", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id) VALUES ($1, 'telegram', '12345')`, [SHOP_ID]);
    const res = await (await sendNow()).POST(post({ shop_id: SHOP_ID }));
    expect(res.status).toBe(200);
    expect(sendTelegramText).toHaveBeenCalledTimes(1);
    expect(sendTelegramText.mock.calls[0]![0]).toBe("12345");
  });
});

describe("cron route", () => {
  it("still sends the brief with the cron secret", async () => {
    process.env.CRON_SECRET = "s3cret";
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id) VALUES ($1, 'telegram', '999')`, [SHOP_ID]);
    signedIn = false;
    const { POST } = await import("../app/api/cron/daily-summary/route");
    const denied = await POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ shop_id: SHOP_ID }) }));
    expect(denied.status).toBe(401);
    const res = await POST(
      new Request("http://localhost/x", { method: "POST", headers: { authorization: "Bearer s3cret" }, body: JSON.stringify({ shop_id: SHOP_ID }) }),
    );
    expect(res.status).toBe(200);
    expect(sendTelegramText).toHaveBeenCalledTimes(1);
    expect(String(sendTelegramText.mock.calls[0]![1])).toContain("ब्रीफ");
    delete process.env.CRON_SECRET;
  });
});

describe("get_daily_brief (Owner AI)", () => {
  const call = { id: "t", type: "function" as const, function: { name: "get_daily_brief", arguments: "{}" } };

  it("returns a read-only preview and a summary sentence, and sends nothing", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id) VALUES ($1, 'telegram', '12345')`, [SHOP_ID]);
    const out = await tryRunBriefTool(SHOP_ID, call);
    expect(out?.ok).toBe(true);
    const json = JSON.parse(out!.content);
    expect(json.sent).toBe(false);
    expect(json.text).toContain("\n");
    expect(json.summary_sentence).toMatch(/^On \d{4}-\d{2}-\d{2}/);
    expect(sendTelegramText).not.toHaveBeenCalled();
    expect(await sql(`SELECT 1 FROM shop_daily_brief_log`)).toHaveLength(0);
    expect(await tryRunBriefTool(SHOP_ID, { ...call, function: { name: "other", arguments: "{}" } })).toBeNull();
  });

  it("is owner-only, has a chip and triggers in all 11 languages, and the money check accepts its amounts", async () => {
    expect(OWNER_ONLY_TOOL_NAMES).toContain("get_daily_brief");
    expect(OWNER_AI_DEFAULT_FAVORITES.map((f) => f.label)).toContain("Daily brief");
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) expect(ownerLanguageSystemAddon(id), id).toContain("get_daily_brief");
    const out = await tryRunBriefTool(SHOP_ID, call);
    const json = JSON.parse(out!.content);
    const reply = `Udhaar to collect ₹${(json.udhaar_paise / 100).toFixed(2)}.`;
    expect(checkReplyNumbers(reply, [{ name: "get_daily_brief", content: out!.content }])).toBe(reply);
  });
});
