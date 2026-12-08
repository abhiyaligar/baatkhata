import { describe, expect, it } from "vitest";
import { asksForConfirmation, hasReadAnswer } from "../lib/owner-assistant";

describe("asksForConfirmation does not fire on read-only order lists", () => {
  it("ignores the order status 'confirmed' (QA: show last 5 orders)", () => {
    const reply = "Last 5 orders:\n1. Abhi, ₹430 (confirmed)\n2. Mid Fix, ₹410 (Confirmed)\n3. chotu, ₹283 (pending)";
    expect(asksForConfirmation(reply)).toBe(false);
    expect(asksForConfirmation("2 orders confirmed, 3 pending.")).toBe(false);
  });

  it("still detects real confirm requests", () => {
    expect(asksForConfirmation("Please confirm to restock 12 units.")).toBe(true);
    expect(asksForConfirmation("Confirm karein?")).toBe(true);
    expect(asksForConfirmation("Reply yes to apply.")).toBe(true);
    expect(asksForConfirmation("Do you want to confirm?")).toBe(true);
  });

  it("treats a successful read tool as an answer, but not a proposal", () => {
    expect(hasReadAnswer([{ name: "list_recent_orders", ok: true, summary: "5 orders" }])).toBe(true);
    expect(hasReadAnswer([{ name: "adjust_stock", ok: true, summary: "Awaiting confirm: +5" }])).toBe(false);
    expect(hasReadAnswer([{ name: "list_recent_orders", ok: false, summary: "error" }])).toBe(false);
  });
});
