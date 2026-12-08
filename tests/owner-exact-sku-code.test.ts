import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock((await orig()) as Record<string, unknown>));

import { searchProducts } from "../lib/agent/search";
import { SHOP_ID, resetOrders } from "./helpers/transcript";

beforeEach(async () => {
  await resetOrders();
});

describe("an exact SKU code in the owner's text wins over the category search (QA row 124)", () => {
  it("'BISCUIT ka stock 40 kar do' resolves to the SKU BISCUIT, not a which-biscuit question", async () => {
    const r = await searchProducts(SHOP_ID, "BISCUIT ka stock 40 kar do");
    expect(r.ambiguous).toBe(false);
    expect(r.results[0]!.sku).toBe("BISCUIT");
  });

  it("the model's own search for the category is unique when the owner's text names the code, in any case", async () => {
    const r = await searchProducts(SHOP_ID, "biscuits", { ownerText: "BISCUIT ka stock 40 kar do" });
    expect(r.ambiguous).toBe(false);
    expect(r.results[0]!.sku).toBe("BISCUIT");
  });

  it("a category word with no code in the owner's text is still ambiguous", async () => {
    const r = await searchProducts(SHOP_ID, "biscuits", { ownerText: "Parle ka stock 40 kar do" });
    expect(r.ambiguous).toBe(true);
  });
});
