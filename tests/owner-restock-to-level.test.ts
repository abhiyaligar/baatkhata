import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

import { emptySessionMemory, proposeRestockSku } from "../lib/owner-assistant-ops";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

beforeEach(async () => {
  await resetOrders();
  await sql(`UPDATE products SET on_hand = 6 WHERE sku = 'ATTA-5'`);
});

describe("'restock all low items to 20' means up to level 20, not +20 each (QA row 134)", () => {
  it("to_level 20 with 6 on hand orders 14", async () => {
    const out = await proposeRestockSku(SHOP_ID, { sku: "ATTA-5", to_level: 20 }, emptySessionMemory());
    expect(out.ok).toBe(true);
    expect(out.pending?.steps[0]!.args.qty).toBe(14);
    expect(out.pending?.summary).toContain("× 14");
  });

  it("an item already at or above the level is not ordered", async () => {
    await sql(`UPDATE products SET on_hand = 25 WHERE sku = 'ATTA-5'`);
    const out = await proposeRestockSku(SHOP_ID, { sku: "ATTA-5", to_level: 20 }, emptySessionMemory());
    expect(out.ok).toBe(false);
    expect(out.pending).toBeUndefined();
  });

  it("a plain qty is still exact", async () => {
    const out = await proposeRestockSku(SHOP_ID, { sku: "ATTA-5", qty: 20 }, emptySessionMemory());
    expect(out.pending?.steps[0]!.args.qty).toBe(20);
  });
});
