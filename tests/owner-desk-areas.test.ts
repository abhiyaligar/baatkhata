import { describe, expect, it } from "vitest";
import {
  OWNER_AREAS,
  OWNER_TABS,
  areaIdForTab,
  defaultTabForArea,
  tabBlurb,
  tabTitle,
} from "../app/owner/desk-areas";

describe("owner desk areas", () => {
  it("groups Stock / Orders / Customers / Channels with overview home", () => {
    expect(OWNER_AREAS.map((area) => area.id)).toEqual([
      "overview",
      "stock",
      "orders",
      "customers",
      "channels",
    ]);
    expect(OWNER_TABS.map((tab) => tab.value)).toContain("stock");
    expect(OWNER_TABS.map((tab) => tab.value)).toContain("orders");
    expect(OWNER_TABS.map((tab) => tab.value)).toContain("customers");
    expect(OWNER_TABS.map((tab) => tab.value)).toContain("channels");
    expect(OWNER_TABS.every((tab) => tab.blurb.trim().length > 0)).toBe(true);
  });

  it("resolves area and titles for nested tabs", () => {
    expect(areaIdForTab("catalogue")).toBe("stock");
    expect(areaIdForTab("activity")).toBe("orders");
    expect(areaIdForTab("autonomy")).toBe("channels");
    expect(defaultTabForArea("stock")).toBe("stock");
    expect(tabTitle("catalogue")).toBe("Catalogue AI");
    expect(tabBlurb("orders")).toMatch(/filter/i);
  });
});
