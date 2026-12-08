import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock((await orig()) as Record<string, unknown>));

import { draftVendorEmailTool, emptySessionMemory } from "../lib/owner-assistant-ops";
import { SHOP_ID, resetOrders } from "./helpers/transcript";

beforeEach(async () => {
  await resetOrders();
});

describe("draft_vendor_email honours the vendor the owner named (QA row 144)", () => {
  it("'draft an email to Mehta Dry Fruits Mart for 20 ATTA-5' is addressed to Mehta, not the linked vendor", async () => {
    const args = { sku: "ATTA-5", qty: 20, vendor_name: "Mehta Dry Fruits Mart", send: true };
    const out = await draftVendorEmailTool(SHOP_ID, args, emptySessionMemory());
    expect(out.pending?.summary).toContain("Mehta Dry Fruits Mart");
    expect(out.pending?.summary).not.toContain("Sharma Wholesale");
    expect(out.pending?.summary).toContain("ATTA-5 × 20");
  });

  it("the preview names the chosen vendor and says it differs from the linked one", async () => {
    const out = await draftVendorEmailTool(
      SHOP_ID,
      { sku: "ATTA-5", qty: 20, vendor_name: "Mehta Dry Fruits Mart" },
      emptySessionMemory(),
    );
    const body = JSON.parse(out.content) as { draft: { vendor_name: string }; note?: string };
    expect(body.draft.vendor_name).toContain("Mehta Dry Fruits Mart");
    expect(body.note).toContain("Mehta Dry Fruits Mart");
  });

  it("without a named vendor the linked vendor is still used", async () => {
    const out = await draftVendorEmailTool(SHOP_ID, { sku: "ATTA-5", qty: 20 }, emptySessionMemory());
    const body = JSON.parse(out.content) as { draft: { vendor_name: string }; note?: string };
    expect(body.draft.vendor_name).toBe("Sharma Wholesale");
    expect(body.note).toBeUndefined();
  });
});
