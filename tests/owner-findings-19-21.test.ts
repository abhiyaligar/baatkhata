import { describe, expect, it } from "vitest";
import { buildReorderPriorities, summarisePriorities } from "../lib/reorder-priority";
import { confidenceLine, demandAdjustment } from "../lib/rules/demand";
import { planReorder } from "../lib/rules/reorder";
import { cleanAliasPhrase, groupUnmatchedPhrases } from "../lib/match-corrections";
import { renderBrief } from "../lib/daily-brief";
import { cronSecretMatches } from "../lib/cron-auth";
import { pathRequiresOwnerAuth } from "../lib/owner-auth";
import { parsePendingAction } from "../lib/owner-assistant-ops";

const alert = (sku: string, qty = 10) => ({ sku, name: sku, on_hand: 1, suggested_qty: qty, reason: "low_cover" });

describe("19: reorder priorities account for open drafts and POs", () => {
  const rows = buildReorderPriorities(
    [alert("A"), alert("B"), alert("C")],
    [
      { id: "d-b", sku: "B", status: "pending_owner", suggested_qty: 5 },
      { id: "d-c", sku: "C", status: "confirmed", suggested_qty: 8, supplier_name: "Sharma" },
      { id: "d-x", sku: "A", status: "delivered", suggested_qty: 3 },
    ],
  );
  it("only SKUs without an open draft or PO still need a reorder", () => {
    expect(rows.map((r) => [r.sku, r.state])).toEqual([
      ["A", "needs_draft"],
      ["B", "draft_pending"],
      ["C", "po_open"],
    ]);
    expect(summarisePriorities(rows)).toBe("3 low: 1 need a new reorder, 1 have a draft waiting for approval, 1 already have a purchase order open.");
  });
  it("offers the matching one-tap action", () => {
    const by = Object.fromEntries(rows.map((r) => [r.sku, r.actions.map((a) => a.kind)]));
    expect(by.A).toEqual(["restock_sku", "adjust_stock"]);
    expect(by.B).toEqual(["approve_reorder", "adjust_stock"]);
    expect(by.C).toEqual(["send_po", "adjust_stock"]);
    expect(rows[1]!.actions[0]!.step?.args).toEqual({ reorder_id: "d-b", sku: "B" });
    expect(rows[2]!.state_label).toContain("Sharma");
  });
  it("one-tap steps parse as confirmable plans; adjust stock only prefills a prompt", () => {
    const step = rows[1]!.actions[0]!.step!;
    const plan = parsePendingAction({ id: "p", tool: step.tool, summary: step.summary, args: step.args });
    expect(plan?.tool).toBe("approve_reorder");
    expect(rows[0]!.actions[1]!.prompt).toBe("Set A on hand to ");
  });
  it("pending draft wins over a confirmed PO for the same SKU", () => {
    const merged = buildReorderPriorities(
      [alert("A")],
      [
        { id: "po", sku: "A", status: "confirmed", suggested_qty: 1 },
        { id: "dr", sku: "A", status: "pending_owner", suggested_qty: 2 },
      ],
    );
    expect(merged[0]!.open_reorder_id).toBe("dr");
  });
});

describe("20: weekday and trend in restock quality", () => {
  // 2026-05-10 is a Sunday; the window ends Sunday so tomorrow is Monday.
  const flat = Array.from({ length: 7 }, () => ({ qty: 10, isObserved: true }));
  it("leaves flat sales alone", () => {
    expect(demandAdjustment({ dailyQty: flat, endDay: "2026-05-10", horizonDays: 3 })).toEqual({ factor: 1, note: null });
  });
  it("raises demand when sales are rising", () => {
    const rising = [4, 4, 4, 4, 12, 14, 16].map((qty) => ({ qty, isObserved: true }));
    const adj = demandAdjustment({ dailyQty: rising, endDay: "2026-05-10", horizonDays: 7 });
    expect(adj.factor).toBeGreaterThan(1);
    expect(adj.note).toMatch(/rising/);
  });
  it("uses the upcoming weekdays", () => {
    // Days run Mon..Sun. Mon (next day) sold 30, others 10.
    const qty = [30, 10, 10, 10, 10, 10, 10].map((q) => ({ qty: q, isObserved: true }));
    const adj = demandAdjustment({ dailyQty: qty, endDay: "2026-05-10", horizonDays: 1 });
    expect(adj.factor).toBeGreaterThan(1);
    expect(adj.note).toMatch(/Mon usually sell more/);
  });
  it("skips adjustment with too little data", () => {
    const sparse = flat.map((d, i) => ({ ...d, isObserved: i < 3 }));
    expect(demandAdjustment({ dailyQty: sparse, endDay: "2026-05-10", horizonDays: 3 }).factor).toBe(1);
  });
  it("planReorder keeps old behaviour without a factor and raises qty with one", () => {
    const base = { onHand: 5, dailyQty: flat, leadTimeDays: 2, safetyDays: 1, unitPricePaise: 100 };
    const plain = planReorder(base);
    expect(plain.suggestedQty).toBe(25);
    const up = planReorder({ ...base, demandFactor: 1.5, demandNote: "sales are rising" });
    expect(up.suggestedQty).toBeGreaterThan(plain.suggestedQty);
    expect(up.confidencePercent).toBe(100);
    expect(up.confidenceReason).toBe("7 of 7 days of sales seen; sales are rising");
  });
  it("shows confidence as a percent with a reason", () => {
    expect(confidenceLine(5 / 7, 5, null)).toEqual({ percent: 71, reason: "5 of 7 days of sales seen" });
  });
});

describe("20: match corrections and unmatched phrases", () => {
  it("accepts a clean new alias only", () => {
    expect(cleanAliasPhrase("  Tata  Salt ", ["salt"])).toBe("tata salt");
    expect(cleanAliasPhrase("salt", ["Salt"])).toBeNull();
    expect(cleanAliasPhrase("12", [])).toBeNull();
    expect(cleanAliasPhrase("x", [])).toBeNull();
    expect(cleanAliasPhrase("a".repeat(61), [])).toBeNull();
    expect(cleanAliasPhrase(42, [])).toBeNull();
  });
  it("groups repeated phrases, drops known aliases, orders by count", () => {
    const out = groupUnmatchedPhrases(
      [
        { phrase: "2 jeera", at: "2026-05-01T10:00:00Z", decision: "ask" },
        { phrase: "Jeera", at: "2026-05-03T10:00:00Z", decision: "no_match" },
        { phrase: "haldi", at: "2026-05-02T10:00:00Z", decision: "no_match" },
        { phrase: "atta", at: "2026-05-02T10:00:00Z", decision: "no_match" },
      ],
      ["atta"],
    );
    expect(out.map((p) => [p.phrase, p.count, p.kind])).toEqual([
      ["jeera", 2, "no_match"],
      ["haldi", 1, "no_match"],
    ]);
    expect(out[0]!.last_seen).toBe("2026-05-03T10:00:00.000Z");
  });
});

describe("20: daily summary, auth", () => {
  it("renders the daily brief as plain text without em dashes", () => {
    const text = renderBrief(
      {
        shop_name: "Ravi Stores",
        day: "2026-05-10",
        today: "2026-05-11",
        sales: { order_count: 1, units: 3, value_paise: 12000, paid_paise: 12000, paid_count: 1, held_paise: 0, held_count: 0, credit_paise: 0, credit_count: 0 },
        margin: { margin_paise: null, margin_percent: null, skus_without_cost: 0, estimated_cost_skus: 0 },
        low_stock: [{ name: "Atta", on_hand: 2 }],
        low_stock_count: 1,
        out_of_stock: [],
        out_of_stock_count: 0,
        reorder_drafts_waiting: 1,
        purchase_orders_open: 0,
        waiting_payment: { count: 0, value_paise: 0 },
        udhaar: { total_paise: 0, customers: 0, overdue_customers: 0, top: [] },
        vendors: { total_paise: 0, vendors_owed: 0, overdue_paise: 0, due_soon: [] },
        unmatched: [{ phrase: "jeera", count: 3 }],
      },
      "en",
    );
    expect(text).toContain("1 order, 3 units, ₹120.00");
    expect(text).toContain("Low stock (1): Atta");
    expect(text).toContain("waiting for your approval: 1");
    expect(text).toContain('"jeera" x3');
    expect(text).not.toContain("—");
  });
  it("checks the cron bearer secret and fails closed", () => {
    expect(cronSecretMatches("Bearer s3cret", "s3cret")).toBe(true);
    expect(cronSecretMatches("Bearer nope", "s3cret")).toBe(false);
    expect(cronSecretMatches("s3cret", "s3cret")).toBe(false);
    expect(cronSecretMatches(null, "s3cret")).toBe(false);
    expect(cronSecretMatches("Bearer ", "")).toBe(false);
  });
  it("gates the new owner routes in the proxy", () => {
    const empty = new URLSearchParams();
    expect(pathRequiresOwnerAuth("/api/owner/match-corrections", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/owner/unmatched", empty)).toBe(true);
  });
});
