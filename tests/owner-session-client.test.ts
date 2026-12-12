import { describe, expect, it } from "vitest";
import { emptyClientSession, parseClientSession } from "../lib/owner-session-client";

const OID = "11111111-1111-4111-8111-111111111111";

describe("owner session client round-trip", () => {
  it("keeps order_ids, pick_skus and stock_pick from the server session", () => {
    const parsed = parseClientSession({
      last_sku: " ATA-1 ",
      last_vendor_id: null,
      last_vendor_name: "Ravi",
      order_ids: [OID, "x"],
      pick_skus: ["A", "B"],
      stock_pick: { delta: 5, rest: [{ sku: "C", delta: 2 }, { sku: "", delta: 1 }] },
    });
    expect(parsed).toEqual({
      last_sku: "ATA-1",
      last_vendor_id: null,
      last_vendor_name: "Ravi",
      order_ids: [OID, "x"],
      pick_skus: ["A", "B"],
      stock_pick: { delta: 5, rest: [{ sku: "C", delta: 2 }] },
    });
  });

  it("drops junk and omits empty optional fields", () => {
    expect(parseClientSession("nope")).toBeNull();
    expect(parseClientSession([])).toBeNull();
    const parsed = parseClientSession({ order_ids: [1, null], pick_skus: "a", stock_pick: { delta: "5" } });
    expect(parsed).toEqual(emptyClientSession());
  });
});
