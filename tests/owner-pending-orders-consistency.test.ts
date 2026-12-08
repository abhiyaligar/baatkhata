import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

import { emptySessionMemory } from "../lib/owner-assistant-ops";
import { approveOrdersTool } from "../lib/owner-assistant-orders";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

async function makeOrders(count: number, status: string, total = 37_500): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    const cust = await sql(`INSERT INTO customers (shop_id, name, language) VALUES ($1, $2, 'en') RETURNING id`, [SHOP_ID, `Cust ${status} ${i + 1}`]);
    await sql(
      `INSERT INTO orders (shop_id, customer_id, status, subtotal_paise, total_paise, input_format, raw_text)
       VALUES ($1, $2, $3, $4, $4, 'text', 'x')`,
      [SHOP_ID, cust[0]!.id, status, total],
    );
  }
}

beforeEach(async () => {
  await resetOrders();
});

describe("'approve all pending orders' sees the same pending orders list_orders shows (QA rows 43, 154)", () => {
  it("with no status it plans the 4 UPI-draft orders", async () => {
    await makeOrders(4, "upi_draft");
    const out = await approveOrdersTool(SHOP_ID, {}, emptySessionMemory());
    expect(out.ok).toBe(true);
    expect((out.pending?.steps[0]!.args.order_ids as string[]).length).toBe(4);
  });

  it("status 'pending' covers both held-at-counter and UPI-draft orders, and leaves paid ones alone", async () => {
    await makeOrders(2, "upi_draft");
    await makeOrders(1, "held_for_counter");
    await makeOrders(3, "paid");
    const out = await approveOrdersTool(SHOP_ID, { status: "pending" }, emptySessionMemory());
    expect((out.pending?.steps[0]!.args.order_ids as string[]).length).toBe(3);
  });

  it("'counter orders' stays exact and, when none are held, points at the waiting UPI drafts instead of saying nothing is pending", async () => {
    await makeOrders(4, "upi_draft");
    const out = await approveOrdersTool(SHOP_ID, { status: "held at counter" }, emptySessionMemory());
    expect(out.ok).toBe(false);
    expect(out.content).toContain("4 other orders are waiting for approval");
    expect(out.content).toMatch(/UPI draft/i);
  });
});

describe("list_orders understands 'pending' (QA row 43: 'kitne orders pending hain')", () => {
  it("status 'pending' lists the UPI-draft orders instead of failing as an unknown status", async () => {
    const { tryRunReportTool } = await import("../lib/owner-assistant-reports");
    await makeOrders(4, "upi_draft");
    await sql(`UPDATE orders SET created_at = now() - interval '3 days'`);
    const call = { id: "t", type: "function" as const, function: { name: "list_orders", arguments: JSON.stringify({ status: "pending", period: "30d" }) } };
    const out = await tryRunReportTool(SHOP_ID, call);
    const json = JSON.parse(out!.content) as { orders?: unknown[]; summary_sentence: string };
    expect(out!.ok).toBe(true);
    expect(json.orders).toHaveLength(4);
  });
});
