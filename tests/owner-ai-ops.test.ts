import { describe, expect, it } from "vitest";
import {
  OWNER_SKU_TOOLS,
  claimsMutatingOpsSuccess,
  claimsWriteSuccess,
  hasSuccessfulWrite,
} from "../lib/owner-assistant";
import {
  activityLineForTool,
  emptySessionMemory,
  looksLikeCancellation,
  looksLikeConfirmation,
  looksLikeRestockIt,
  mergePendingActions,
  mergeSessionMemory,
  normalizeSessionMemory,
  parseMakeItOnHand,
  parsePendingAction,
  planFromSteps,
  sessionPromptBlock,
} from "../lib/owner-assistant-ops";

describe("owner AI ops tools", () => {
  it("exposes catalogue and ops tools including plans + bulk price", () => {
    const names = OWNER_SKU_TOOLS.map((tool) => tool.function.name).sort();
    expect(names).toEqual(
      [
        "adjust_stock",
        "bulk_import_skus",
        "bulk_price_change",
        "bulk_retire_skus",
        "bulk_set_substitute_groups",
        "bulk_update_aliases",
        "create_sku",
        "daily_sales",
        "draft_vendor_email",
        "get_sku",
        "link_vendor_sku",
        "list_recent_orders",
        "list_skus",
        "list_stock_alerts",
        "list_vendors",
        "create_purchase_order",
        "restock_matching",
        "restock_sku",
        "search_products",
        "undo_last_change",
        "update_sku",
      ].sort(),
    );
    const adjust = OWNER_SKU_TOOLS.find((tool) => tool.function.name === "adjust_stock");
    expect(JSON.stringify(adjust?.function.parameters)).toContain("delta");
    const draft = OWNER_SKU_TOOLS.find((tool) => tool.function.name === "draft_vendor_email");
    expect(JSON.stringify(draft?.function.parameters)).toContain("send");
    const matching = OWNER_SKU_TOOLS.find((tool) => tool.function.name === "restock_matching");
    expect(JSON.stringify(matching?.function.parameters)).toContain("include_vendor_email");
    const bulkPrice = OWNER_SKU_TOOLS.find((tool) => tool.function.name === "bulk_price_change");
    expect(JSON.stringify(bulkPrice?.function.parameters)).toContain("percent");
  });

  it("parses confirm / cancel chat phrases", () => {
    expect(looksLikeConfirmation("yes")).toBe(true);
    expect(looksLikeConfirmation("Confirm")).toBe(true);
    expect(looksLikeConfirmation("haan")).toBe(true);
    expect(looksLikeConfirmation("what is low?")).toBe(false);
    expect(looksLikeCancellation("cancel")).toBe(true);
    expect(looksLikeCancellation("no")).toBe(true);
    expect(looksLikeCancellation("restock milk")).toBe(false);
  });

  it("parses make-it-N as absolute on-hand for session follow-ups", () => {
    expect(parseMakeItOnHand("make it 50")).toBe(50);
    expect(parseMakeItOnHand("Make it 11")).toBe(11);
    expect(parseMakeItOnHand("set it to 12")).toBe(12);
    expect(parseMakeItOnHand("on hand 8")).toBe(8);
    expect(parseMakeItOnHand("make it +12")).toBeNull();
    expect(parseMakeItOnHand("adjust MILK-1L to 50")).toBeNull();
    expect(looksLikeRestockIt("restock it")).toBe(true);
    expect(looksLikeRestockIt("restock MILK-1L")).toBe(false);
  });

  it("keeps scoped session memory for last SKU/vendor", () => {
    const base = emptySessionMemory();
    const next = mergeSessionMemory(base, { last_sku: "MILK-1L", last_vendor_name: "Sharma" });
    expect(next.last_sku).toBe("MILK-1L");
    expect(sessionPromptBlock(next)).toContain("MILK-1L");
    expect(sessionPromptBlock(next)).toContain("Sharma");
    expect(normalizeSessionMemory({ last_sku: "  BISCUIT ", last_vendor_id: "nope" }).last_sku).toBe(
      "BISCUIT",
    );
    expect(normalizeSessionMemory({ last_sku: "  BISCUIT ", last_vendor_id: "nope" }).last_vendor_id).toBe(
      null,
    );
  });

  it("parses pending confirm-then-act plans with steps", () => {
    const pending = parsePendingAction({
      id: "p1",
      tool: "adjust_stock",
      summary: "Set MILK-1L on hand 10 → 50 (+40)",
      args: { sku: "MILK-1L", on_hand: 50, delta: 40 },
    });
    expect(pending?.tool).toBe("adjust_stock");
    expect(pending?.args.on_hand).toBe(50);
    expect(pending?.steps).toHaveLength(1);
    expect(parsePendingAction({ tool: "nope" })).toBeNull();

    const multi = parsePendingAction({
      id: "p2",
      tool: "multi_step_plan",
      summary: "Restock Maggi · Send vendor email",
      args: { step_count: 2 },
      steps: [
        { tool: "restock_sku", summary: "Restock MAGGI-70G", args: { sku: "MAGGI-70G" } },
        {
          tool: "send_vendor_email",
          summary: "Send vendor email for MAGGI-70G",
          args: { sku: "MAGGI-70G", subject: "PO", body: "Please send", email: "a@b.c" },
        },
      ],
    });
    expect(multi?.tool).toBe("multi_step_plan");
    expect(multi?.steps).toHaveLength(2);
    expect(multi?.steps[1]?.tool).toBe("send_vendor_email");
  });

  it("merges multiple pending actions into one Confirm plan", () => {
    const first = planFromSteps([
      { tool: "restock_sku", summary: "Restock MAGGI-70G", args: { sku: "MAGGI-70G" } },
    ]);
    const second = planFromSteps([
      {
        tool: "send_vendor_email",
        summary: "Send vendor email for MAGGI-70G",
        args: { sku: "MAGGI-70G", subject: "PO", body: "hi", email: "v@shop.test" },
      },
    ]);
    const merged = mergePendingActions(first, second);
    expect(merged?.tool).toBe("multi_step_plan");
    expect(merged?.steps).toHaveLength(2);
    expect(merged?.summary).toContain("Restock MAGGI-70G");
    expect(merged?.summary).toContain("Send vendor email");
  });

  it("builds activity lines for successful ops and ignores pending proposals", () => {
    expect(activityLineForTool("restock_sku", true, "Restocked MILK-1L +12")).toBe(
      "Restocked MILK-1L +12",
    );
    expect(activityLineForTool("adjust_stock", true, "Awaiting confirm: Set MILK-1L")).toBeNull();
    expect(activityLineForTool("list_stock_alerts", true, "3 stock alerts")).toBeNull();
    expect(activityLineForTool("bulk_price_change", true, "Priced 3 “oil” SKUs")).toBe(
      "Priced 3 “oil” SKUs",
    );
  });

  it("does not treat pending proposals as successful writes", () => {
    expect(
      hasSuccessfulWrite([
        { name: "adjust_stock", ok: true, summary: "Awaiting confirm: Set MILK-1L on hand 10 → 50" },
      ]),
    ).toBe(false);
    expect(
      hasSuccessfulWrite([{ name: "confirm_pending_action", ok: true, summary: "Restocked MILK-1L +12" }]),
    ).toBe(true);
    expect(claimsMutatingOpsSuccess("Restocked MILK-1L already.")).toBe(true);
    expect(claimsWriteSuccess("What price should I use?")).toBe(false);
  });
});
