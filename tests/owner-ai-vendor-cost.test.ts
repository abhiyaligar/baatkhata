/**
 * Live failure: "lnk MILK-1L to sharma at cost 24" offered to change MILK-1L's selling price from ₹60 to ₹24.
 * A cost is what the shop pays the vendor: it goes to cost_paise and never touches price_paise.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Step = () => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  const base = (await import("./helpers/transcript")).sieMock(actual);
  return {
    ...base,
    async chat(_body: { messages: Msg[] }) {
      const step = script.shift();
      if (!step) throw new Error("unscripted chat call");
      const out = step();
      const toolCalls = out.tool
        ? [{ id: `call_${script.length}`, type: "function", function: { name: out.tool.name, arguments: JSON.stringify(out.tool.args) } }]
        : [];
      return {
        content: out.content,
        finishReason: "stop",
        toolCalls,
        message: { role: "assistant", content: out.content || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
        raw: {},
      };
    },
  };
});

import { OWNER_ALL_TOOLS, runOwnerAssistant } from "../lib/owner-assistant";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const call = (name: string, args: Record<string, unknown>): Step => () => ({ content: "", tool: { name, args } });
const say = (content: string): Step => () => ({ content });

const row = async (sku: string) => (await sql(`SELECT price_paise, cost_paise, supplier_id FROM products WHERE sku = $1`, [sku]))[0]!;

let other = "";

beforeEach(async () => {
  script = [];
  await resetOrders();
  const vendor = await sql(`SELECT id FROM suppliers WHERE shop_id = $1 AND name <> 'Sharma Wholesale' ORDER BY name LIMIT 1`, [SHOP_ID]);
  other = String(vendor[0]!.id);
});

describe("link_vendor_sku cost is a vendor cost, never the selling price", () => {
  it("the tool schema offers cost_rupees and no price field", () => {
    const tool = OWNER_ALL_TOOLS.find((t) => t.function.name === "link_vendor_sku")!;
    const props = Object.keys((tool.function.parameters as { properties: Record<string, unknown> }).properties);
    expect(props).toContain("cost_rupees");
    expect(props.some((p) => p.startsWith("price"))).toBe(false);
  });

  it("'lnk MILK-1L to sharma at cost 24' plans a vendor cost and says the selling price is unchanged", async () => {
    const before = await row("MILK-1L");
    expect(Number(before.price_paise)).toBe(6000);
    script = [call("link_vendor_sku", { sku: "MILK-1L", vendor_name: "sharma", cost_rupees: 24 }), say("I have linked MILK-1L. Please Confirm.")];
    const out = await runOwnerAssistant(SHOP_ID, [], "lnk MILK-1L to sharma at cost 24", null, { preferred_language: "en" });
    expect(out.pending_action?.tool).toBe("link_vendor_sku");
    expect(out.pending_action?.summary).toContain("vendor cost ₹24 (selling price unchanged ₹60)");
    expect(out.pending_action?.summary).not.toMatch(/price ₹60\.00 → /);
    expect(out.pending_action?.args.cost_paise).toBe(2400);
    expect(out.pending_action?.args).not.toHaveProperty("price_paise");
    expect(out.message).toContain("vendor cost ₹24 (selling price unchanged ₹60)");
    expect(await row("MILK-1L")).toEqual(before);
  });

  it("when the model also sends the 24 as a price, it is turned into a cost and the selling price is not planned", async () => {
    script = [
      call("link_vendor_sku", { sku: "MILK-1L", vendor_name: "sharma", cost_rupees: 24 }),
      call("update_sku", { sku: "MILK-1L", price_rupees: 24 }),
      say("I will change the price of MILK-1L from ₹60 to ₹24. Please Confirm."),
    ];
    const out = await runOwnerAssistant(SHOP_ID, [], "lnk MILK-1L to sharma at cost 24", null, { preferred_language: "en" });
    const steps = out.pending_action?.steps ?? [out.pending_action!];
    for (const step of steps) {
      expect(step.summary).not.toMatch(/price ₹/);
      expect(step.args.patch ?? {}).not.toHaveProperty("price_paise");
    }
    expect(out.message).not.toMatch(/₹60\.00 → ₹24|from ₹60 to ₹24/);
  });

  it("Confirm sets cost_paise and leaves price_paise alone, moving the vendor when it differs", async () => {
    script = [call("link_vendor_sku", { sku: "MILK-1L", supplier_id: other, cost_rupees: 24.5 }), say("Please Confirm.")];
    const planned = await runOwnerAssistant(SHOP_ID, [], "move MILK-1L to the other vendor, cost 24.50", null, { preferred_language: "en" });
    expect(planned.pending_action?.summary).toContain("vendor cost ₹24.50 (selling price unchanged ₹60)");
    script = [say("Done.")];
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    const after = await row("MILK-1L");
    expect(Number(after.cost_paise)).toBe(2450);
    expect(Number(after.price_paise)).toBe(6000);
    expect(String(after.supplier_id)).toBe(other);
  });

  it("a SKU already on that vendor still plans the cost", async () => {
    script = [call("link_vendor_sku", { sku: "MILK-1L", vendor_name: "sharma", cost_rupees: 24 }), say("Please Confirm.")];
    const planned = await runOwnerAssistant(SHOP_ID, [], "lnk MILK-1L to sharma at cost 24", null, { preferred_language: "en" });
    script = [say("Done.")];
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    const after = await row("MILK-1L");
    expect(Number(after.cost_paise)).toBe(2400);
    expect(Number(after.price_paise)).toBe(6000);
  });

  it("link without a cost still plans only the move", async () => {
    script = [call("link_vendor_sku", { sku: "MILK-1L", supplier_id: other }), say("Please Confirm.")];
    const out = await runOwnerAssistant(SHOP_ID, [], "move MILK-1L to the other vendor", null, { preferred_language: "en" });
    expect(out.pending_action?.summary).toMatch(/^Move MILK-1L /);
    expect(out.pending_action?.summary).not.toContain("vendor cost");
  });

  it("update_sku: 'set cost of MILK-1L to 24' plans a cost, not a price", async () => {
    script = [call("update_sku", { sku: "MILK-1L", price_rupees: 24 }), say("Please Confirm.")];
    const out = await runOwnerAssistant(SHOP_ID, [], "set cost of MILK-1L to 24", null, { preferred_language: "en" });
    expect(out.pending_action?.summary).toContain("vendor cost ₹24 (selling price unchanged ₹60)");
    expect(out.pending_action?.summary).not.toMatch(/price ₹60\.00/);
  });

  it("'set price of MILK-1L to 62' is still a price change", async () => {
    script = [call("update_sku", { sku: "MILK-1L", price_rupees: 62 }), say("Please Confirm.")];
    const out = await runOwnerAssistant(SHOP_ID, [], "set price of MILK-1L to 62", null, { preferred_language: "en" });
    expect(out.pending_action?.summary).toContain("₹62");
  });
});
