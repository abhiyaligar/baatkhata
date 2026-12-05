import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { pickOpenDraft } from "../lib/rules/reorder-dedupe";

describe("pickOpenDraft", () => {
  it("returns null when there is no open draft, so one is created", () => {
    expect(pickOpenDraft([])).toBeNull();
  });

  it("returns the existing open draft instead of a second one", () => {
    expect(pickOpenDraft([{ id: "a", status: "pending_owner", suggested_qty: 6, created_at: new Date(1000) }])).toEqual({
      id: "a",
      status: "pending_owner",
    });
  });

  it("keeps the newest of several duplicates", () => {
    const picked = pickOpenDraft([
      { id: "old", status: "pending_owner", suggested_qty: 50, created_at: new Date("2025-01-01") },
      { id: "new", status: "pending_owner", suggested_qty: 4, created_at: new Date("2025-02-01") },
    ]);
    expect(picked?.id).toBe("new");
  });

  it("breaks a timestamp tie on the larger qty", () => {
    const at = new Date("2025-01-01");
    const picked = pickOpenDraft([
      { id: "small", status: "pending_owner", suggested_qty: 2, created_at: at },
      { id: "big", status: "pending_owner", suggested_qty: 9, created_at: at },
    ]);
    expect(picked?.id).toBe("big");
  });
});

describe("migration 014", () => {
  const sql = readFileSync("db/migrations/014_one_open_reorder_per_sku.sql", "utf8");
  it("collapses duplicates before building the partial unique index", () => {
    const update = sql.indexOf("UPDATE reorder_drafts");
    const index = sql.indexOf("CREATE UNIQUE INDEX IF NOT EXISTS reorder_drafts_one_open_per_sku");
    expect(update).toBeGreaterThan(-1);
    expect(index).toBeGreaterThan(update);
    expect(sql).toContain("ON reorder_drafts (shop_id, product_id)");
    expect(sql).toContain("WHERE status IN ('pending_owner', 'auto_created')");
  });
});
