/**
 * Owner AI undo_last_change is confirm-then-act and field-safe. Regression for the QA sweep rows 149 to 153:
 * "undo the last change" used to run at once and restore stale absolute stock; "revert last price change" undid a stock move.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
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

import { runOwnerAssistant } from "../lib/owner-assistant";
import { undoLastCatalogueChange, updateProduct } from "../lib/products";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

async function onHand(sku: string): Promise<number> {
  return Number((await sql(`SELECT on_hand FROM products WHERE sku = $1`, [sku]))[0]!.on_hand);
}
async function price(sku: string): Promise<number> {
  return Number((await sql(`SELECT price_paise FROM products WHERE sku = $1`, [sku]))[0]!.price_paise);
}
async function ageLastLog(hours: number): Promise<void> {
  await sql(`UPDATE action_log SET created_at = now() - make_interval(hours => $1) WHERE action = 'sku_updated'`, [hours]);
}

function askUndo(message: string, change_type?: string) {
  script = [
    () => ({ content: "", tool: { name: "undo_last_change", args: change_type ? { change_type } : {} } }),
    () => ({ content: "Undone." }),
  ];
  return runOwnerAssistant(SHOP_ID, [], message, null, { preferred_language: "en" });
}

beforeEach(async () => {
  script = [];
  await resetOrders();
  await sql(`DELETE FROM action_log WHERE action IN ('sku_updated','stock_adjusted','sku_undone','sku_created')`);
});

describe("undo_last_change is confirm-then-act", () => {
  it('"undo the last change" returns a pending action naming product, field and values, and changes nothing', async () => {
    const before = await price("ATTA-5");
    await updateProduct(SHOP_ID, "ATTA-5", { price_paise: before + 500 }, { source: "owner_ai_ops" });
    const result = await askUndo("undo the last change");
    expect(result.pending_action).not.toBeNull();
    const summary = result.pending_action!.summary;
    expect(summary).toContain("ATTA-5");
    expect(summary).toMatch(/price ₹[\d.]+ → ₹[\d.]+/);
    expect(await price("ATTA-5")).toBe(before + 500);
    expect(result.activity_lines ?? []).toEqual([]);

    script = [() => ({ content: "Done." })];
    const confirmed = await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: result.pending_action });
    expect(confirmed.pending_action ?? null).toBeNull();
    expect(await price("ATTA-5")).toBe(before);
  });

  it('"revert last price change" does not undo a newer stock move', async () => {
    const before = await price("ATTA-5");
    await updateProduct(SHOP_ID, "ATTA-5", { price_paise: before + 500 }, { source: "owner_ai_ops" });
    const stock = await onHand("BISCUIT");
    await updateProduct(SHOP_ID, "BISCUIT", { on_hand: stock + 10 }, { source: "owner_ai_ops" });

    const result = await askUndo("revert last price change", "price");
    const summary = result.pending_action!.summary;
    expect(summary).toContain("ATTA-5");
    expect(summary).not.toContain("BISCUIT");
    expect(summary).not.toMatch(/stock/);
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: result.pending_action });
    expect(await price("ATTA-5")).toBe(before);
    expect(await onHand("BISCUIT")).toBe(stock + 10);
  });

  it("restores only the fields the change touched", async () => {
    const original = await price("ATTA-5");
    await updateProduct(SHOP_ID, "ATTA-5", { price_paise: original + 500 }, { source: "owner_ai_ops" });
    await updateProduct(SHOP_ID, "ATTA-5", { safety_days: 9 }, { source: "owner_ai_ops" });
    const result = await undoLastCatalogueChange(SHOP_ID);
    expect(String(result.summary)).toContain("safety days");
    expect(await price("ATTA-5")).toBe(original + 500);
  });

  it("reverses a stock change as an inverse delta, so later sales survive", async () => {
    await sql(`UPDATE products SET on_hand = 50 WHERE sku = 'BISCUIT'`);
    const start = await onHand("BISCUIT");
    await updateProduct(SHOP_ID, "BISCUIT", { on_hand: start + 20 }, { source: "owner_ai_ops" });
    await sql(`UPDATE products SET on_hand = on_hand - 5 WHERE sku = 'BISCUIT'`);
    const result = await askUndo("undo the last change");
    expect(result.pending_action!.summary).toMatch(/stock \d+ → \d+/);
    expect(result.pending_action!.summary).toMatch(/Note: .*stock moved since/);
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: result.pending_action });
    expect(await onHand("BISCUIT")).toBe(start - 5);
  });

  it("refuses a stock undo that would go below zero", async () => {
    const start = await onHand("BISCUIT");
    await updateProduct(SHOP_ID, "BISCUIT", { on_hand: start + 20 }, { source: "owner_ai_ops" });
    await sql(`UPDATE products SET on_hand = 3 WHERE sku = 'BISCUIT'`);
    const result = await askUndo("undo the last change");
    expect(result.pending_action ?? null).toBeNull();
    expect(await onHand("BISCUIT")).toBe(3);
  });

  it("refuses changes older than 24 hours", async () => {
    const before = await price("ATTA-5");
    await updateProduct(SHOP_ID, "ATTA-5", { price_paise: before + 500 }, { source: "owner_ai_ops" });
    await ageLastLog(48);
    const result = await askUndo("undo the last change");
    expect(result.pending_action ?? null).toBeNull();
    await expect(undoLastCatalogueChange(SHOP_ID)).rejects.toThrow(/hours old/);
    expect(await price("ATTA-5")).toBe(before + 500);
  });

  it("confirm refuses when a newer change appeared after the preview", async () => {
    const before = await price("ATTA-5");
    await updateProduct(SHOP_ID, "ATTA-5", { price_paise: before + 500 }, { source: "owner_ai_ops" });
    const result = await askUndo("undo the last change");
    await updateProduct(SHOP_ID, "ATTA-5", { price_paise: before + 900 }, { source: "owner_ai_ops" });
    script = [() => ({ content: "Could not undo." })];
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: result.pending_action });
    expect(await price("ATTA-5")).toBe(before + 900);
  });
});
