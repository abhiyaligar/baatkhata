/**
 * Live failure: "retire the dead items with zero stock" answered "Retire 223 SKUs (hidden from Counter): BEV-COKE ..." while the
 * pending action listed 2 SKUs. The visible reply must never carry a number that the pending action's summary does not.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Step = () => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  const base = (await import("./helpers/transcript")).sieMock(actual);
  return {
    ...base,
    async chat() {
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

import { bodyContradictsPlanNumbers, runOwnerAssistant } from "../lib/owner-assistant";
import { SHOP_ID, resetOrders } from "./helpers/transcript";

const call = (name: string, args: Record<string, unknown>): Step => () => ({ content: "", tool: { name, args } });
const say = (content: string): Step => () => ({ content });

beforeEach(async () => {
  script = [];
  await resetOrders();
});

describe("the visible confirm text comes from the pending action, not model prose", () => {
  it("'retire the dead items with zero stock': 'Retire 223 SKUs' over a plan of 2 shows the plan's own count", async () => {
    script = [
      call("list_skus", { limit: 1 }),
      call("bulk_retire_skus", { skus: ["BISC-MONACO", "BISC-KRACKJACK"] }),
      say("I have found 2 items with zero stock. Retire 223 SKUs (hidden from Counter): BISC-MONACO, BISC-KRACKJACK. Please Confirm."),
    ];
    const out = await runOwnerAssistant(SHOP_ID, [], "retire the dead items with zero stock", null, { preferred_language: "en" });
    expect(out.pending_action?.summary).toMatch(/^Retire 2 SKUs /);
    expect(out.message).toContain("Retire 2 SKUs");
    expect(out.message).not.toContain("223");
  });

  it("a reply whose numbers all come from the summary is kept as written", async () => {
    script = [
      call("bulk_retire_skus", { skus: ["BISC-MONACO", "BISC-KRACKJACK"] }),
      say("Found 2 SKUs to retire: BISC-MONACO, BISC-KRACKJACK. Please Confirm."),
    ];
    const out = await runOwnerAssistant(SHOP_ID, [], "retire BISC-MONACO and BISC-KRACKJACK", null, { preferred_language: "en" });
    expect(out.message).toBe("Found 2 SKUs to retire: BISC-MONACO, BISC-KRACKJACK. Please Confirm.");
  });

  it("applies to every pending action: a wrong quantity in adjust_stock prose is replaced by the summary", async () => {
    script = [call("adjust_stock", { sku: "BISCUIT", delta: 30 }), say("Adding 300 to Parle-G. Please Confirm.")];
    const out = await runOwnerAssistant(SHOP_ID, [], "got delivery: 30 BISCUIT", null, { preferred_language: "en" });
    expect(out.message).not.toContain("300");
    expect(out.message).toContain("+30");
  });

  it("a number the owner said is allowed in the reply", () => {
    expect(bodyContradictsPlanNumbers("Order 30 Parle-G? Confirm", "Create purchase order: Parle-G × 30", "30 BISCUIT")).toBe(false);
    expect(bodyContradictsPlanNumbers("Retire 223 SKUs", "Retire 2 SKUs (hidden from Counter): A, B", "retire")).toBe(true);
    expect(bodyContradictsPlanNumbers("1. Parle-G\n2. Monaco\nConfirm", "Retire 2 SKUs: A, B", "retire")).toBe(false);
  });
});
