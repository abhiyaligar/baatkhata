import { describe, expect, it } from "vitest";
import { SHOP_TIMEZONE, shopCalendarDay, sqlShopDate, sqlShopToday } from "../lib/shop-time";
import {
  formatActivityAction,
  formatActivityDetail,
  isOpsAuditActivity,
  isTrustEmailActivity,
} from "../lib/activity-format";

describe("shop calendar day", () => {
  it("formats Asia/Kolkata YYYY-MM-DD", () => {
    expect(SHOP_TIMEZONE).toBe("Asia/Kolkata");
    // 2026-12-03 18:30 UTC is already 2026-12-04 in India.
    expect(shopCalendarDay(new Date("2026-12-03T18:30:00.000Z"))).toBe("2026-12-04");
    expect(shopCalendarDay(new Date("2026-12-03T05:00:00.000Z"))).toBe("2026-12-03");
  });

  it("exposes SQL helpers without interpolating secrets", () => {
    expect(sqlShopToday()).toContain("Asia/Kolkata");
    expect(sqlShopDate("created_at")).toContain("created_at");
  });
});

describe("activity audit labels", () => {
  it("labels catalogue, stock, and mail actions clearly", () => {
    expect(formatActivityAction("stock_adjusted")).toMatch(/Stock/);
    expect(formatActivityAction("vendor_email_skipped")).toMatch(/vendor PO skipped/i);
    expect(isTrustEmailActivity("vendor_email_sent")).toBe(true);
    expect(isOpsAuditActivity("sku_created")).toBe(true);
  });

  it("formats vendor soft-fail detail", () => {
    const detail = formatActivityDetail(
      JSON.stringify({
        sku: "BISCUIT",
        channel: "email",
        email: "vendor@example.com",
        sent: false,
        reason: "not_configured",
        detail: "Set MAIL_FROM (or EMAIL_FROM) on the server.",
        reorder_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      }),
    );
    expect(detail).toMatch(/BISCUIT/);
    expect(detail).toMatch(/mail unset|MAIL_FROM/);
    expect(detail).toMatch(/via email/);
  });
});
