import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, sql, SHOP_ID } from "./helpers/transcript";
import { fillDays, runningBalance, sourceLabel } from "../lib/owner-charts";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

beforeEach(async () => {
  await resetOrders();
  await sql(`DELETE FROM sales_daily WHERE shop_id = $1`, [SHOP_ID]);
});

describe("chart helpers", () => {
  it("fills missing days with blanks", () => {
    const rows = fillDays("2026-01-01", "2026-01-03", [{ day: "2026-01-02", n: 5 }], (day) => ({ day, n: 0 }));
    expect(rows).toEqual([{ day: "2026-01-01", n: 0 }, { day: "2026-01-02", n: 5 }, { day: "2026-01-03", n: 0 }]);
  });

  it("builds a running balance from the opening balance", () => {
    const rows = runningBalance("2026-01-01", "2026-01-03", 100, [{ day: "2026-01-02", delta: -40 }]);
    expect(rows.map((r) => r.balance_paise)).toEqual([100, 60, 60]);
  });
});

describe("getOwnerCharts", () => {
  it("returns 30 filled days and sales value as units x current price", async () => {
    const { getOwnerCharts } = await import("../lib/owner-charts");
    const now = new Date("2026-06-15T06:00:00Z");
    const [product] = await sql(`SELECT id, sku, price_paise FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 1`, [SHOP_ID]);
    await sql(`INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed) VALUES ($1, $2, '2026-06-14', 3, true)`, [SHOP_ID, product!.id]);
    const charts = await getOwnerCharts(SHOP_ID, now);
    expect(charts.sales).toHaveLength(30);
    expect(charts.to).toBe("2026-06-15");
    const day = charts.sales.find((d) => d.day === "2026-06-14")!;
    expect(day.units).toBe(3);
    expect(day.revenue_paise).toBe(3 * Number(product!.price_paise));
    expect(charts.sales.find((d) => d.day === "2026-06-13")!.revenue_paise).toBe(0);
    expect(charts.top_skus[0]?.sku).toBe(product!.sku);
    expect(charts.udhaar).toHaveLength(30);
    expect(charts.stock.total).toBeGreaterThan(0);
  });

  it("splits orders by payment and by source channel", async () => {
    const { getOwnerCharts } = await import("../lib/owner-charts");
    const now = new Date("2026-06-15T06:00:00Z");
    const add = (source: string, pay: string | null) =>
      sql(
        `INSERT INTO orders (shop_id, status, pay_method, subtotal_paise, total_paise, input_format, raw_text, source, created_at)
         VALUES ($1, 'held_for_counter', $2, 0, 0, 'text', 'x', $3, '2026-06-14T06:00:00Z')`,
        [SHOP_ID, pay, source],
      );
    await add("telegram", "upi");
    await add("telegram", null);
    await add("web", "counter");
    const charts = await getOwnerCharts(SHOP_ID, now);
    expect(charts.orders_by_channel).toEqual([{ label: "Telegram", count: 2 }, { label: "Web", count: 1 }]);
    expect(Object.fromEntries(charts.orders_by_payment.map((r) => [r.label, r.count]))).toEqual({ upi: 1, unpaid: 1, counter: 1 });
  });

  it("humanizes source labels", () => {
    expect(["web", "telegram", "whatsapp", "owner", "unknown", "zzz"].map(sourceLabel)).toEqual([
      "Web", "Telegram", "WhatsApp", "Owner", "Unknown", "Unknown",
    ]);
  });

  it("rejects a bad shop id", async () => {
    const { getOwnerCharts } = await import("../lib/owner-charts");
    await expect(getOwnerCharts("nope")).rejects.toThrow(/uuid/);
  });
});

describe("listOwnerMessagesPage", () => {
  it("returns one page newest first with the exact total", async () => {
    const { listOwnerMessagesPage } = await import("../lib/orders");
    for (let i = 0; i < 5; i++) {
      await sql(
        `INSERT INTO messages (shop_id, direction, audience, body, blocked, payload, created_at)
         VALUES ($1, 'out', 'owner', $2, false, '{}'::jsonb, now() - make_interval(mins => $3::int))`,
        [SHOP_ID, `note ${i}`, 10 - i],
      );
    }
    const first = await listOwnerMessagesPage(SHOP_ID, { limit: 2, offset: 0 });
    expect(first.total).toBe(5);
    expect(first.items.map((m) => m.body)).toEqual(["note 4", "note 3"]);
    const last = await listOwnerMessagesPage(SHOP_ID, { limit: 2, offset: 4 });
    expect(last.items.map((m) => m.body)).toEqual(["note 0"]);
  });
});

describe("expenses empty state", () => {
  it("does not reuse the shared no-data copy", async () => {
    const { EXPENSES_EMPTY_COPY } = await import("../app/owner/OwnerCharts");
    expect(EXPENSES_EMPTY_COPY).toBe("No expenses in the last 30 days.");
  });
});
