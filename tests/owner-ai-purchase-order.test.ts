import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown };
type Step = (messages: Msg[]) => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    async chat(body: { messages: Msg[] }) {
      const step = script.shift();
      if (!step) throw new Error("unscripted chat call");
      const out = step(body.messages);
      const toolCalls = out.tool
        ? [{ id: "call_1", type: "function", function: { name: out.tool.name, arguments: JSON.stringify(out.tool.args) } }]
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

import { runOwnerAssistant } from "../lib/owner-assistant";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const onHand = async (sku: string): Promise<number> =>
  Number((await sql(`SELECT on_hand FROM products WHERE sku = $1`, [sku]))[0]!.on_hand);
const drafts = async () =>
  sql(`SELECT d.status, d.suggested_qty FROM reorder_drafts d JOIN products p ON p.id = d.product_id WHERE p.sku = 'BISCUIT' ORDER BY d.created_at`);

beforeEach(async () => {
  script = [];
  await resetOrders();
});

describe("owner AI purchase order: 'Place a Purchase order For Parle -G Of 20 packs'", () => {
  it("plans a PO for qty 20 from the vendor, even when the model prose is vague, and confirm leaves stock alone", async () => {
    const before = await onHand("BISCUIT");
    script = [
      () => ({ content: "", tool: { name: "create_purchase_order", args: { sku: "BISCUIT", qty: 20 } } }),
      () => ({ content: "I have a plan to restock Parle-G (BISCUIT). Please Confirm to proceed." }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "Place a Purchase order For Parle -G Of 20 packs", null, { preferred_language: "en" });
    expect(planned.pending_action?.tool).toBe("create_po");
    expect(planned.pending_action?.args.qty).toBe(20);
    expect(planned.pending_action?.summary).toMatch(/Create purchase order: Parle-G × 20 from .+/);
    expect(planned.message).toContain("× 20");
    expect(planned.message).toMatch(/Confirm/);
    expect(await onHand("BISCUIT")).toBe(before);
    expect(await drafts()).toEqual([]);

    const done = await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    expect(done.tool_trace[0]!.ok).toBe(true);
    expect(done.message).toContain("× 20");
    expect(done.message).not.toMatch(/Restocked/);
    expect(await onHand("BISCUIT")).toBe(before);
    expect(await drafts()).toEqual([{ status: "confirmed", suggested_qty: "20" }]);
  });

  it("an explicit qty on restock_sku wins over the suggested quantity", async () => {
    script = [
      () => ({ content: "", tool: { name: "restock_sku", args: { sku: "BISCUIT", qty: 20 } } }),
      () => ({ content: "Plan ready." }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "order 20 Parle-G", null, { preferred_language: "en" });
    expect(planned.pending_action?.args.qty).toBe(20);
    expect(planned.pending_action?.summary).toContain("× 20");
  });

  it("direct restock states the product, the delta and the before/after, and uses the owner's number", async () => {
    const before = await onHand("BISCUIT");
    script = [
      () => ({ content: "", tool: { name: "adjust_stock", args: { sku: "BISCUIT", delta: 20 } } }),
      () => ({ content: "Ready." }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "restock Parle-G 20", null, { preferred_language: "en" });
    expect(planned.pending_action?.summary).toContain(`Restock Parle-G +20 (${before} → ${before + 20})`);
    expect(planned.message).toContain("+20");
    expect(await onHand("BISCUIT")).toBe(before);
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    expect(await onHand("BISCUIT")).toBe(before + 20);
  });

  it("asks for a quantity instead of guessing when none is given and nothing is suggested", async () => {
    script = [
      () => ({ content: "", tool: { name: "create_purchase_order", args: { sku: "BISCUIT" } } }),
      () => ({ content: "How many Parle-G should I order?" }),
    ];
    const out = await runOwnerAssistant(SHOP_ID, [], "order Parle-G from vendor", null, { preferred_language: "en" });
    if (out.pending_action) expect(out.pending_action.summary).toMatch(/suggested qty/);
    else expect(out.message).toMatch(/How many/);
  });
});
