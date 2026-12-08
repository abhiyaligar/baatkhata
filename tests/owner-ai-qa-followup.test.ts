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
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const lastTool = (messages: Msg[]): Record<string, unknown> => {
  const tool = [...messages].reverse().find((m) => m.role === "tool");
  return JSON.parse(String(tool?.content ?? "{}")) as Record<string, unknown>;
};

beforeEach(async () => {
  script = [];
  await resetOrders();
});

describe("an exact SKU code in the owner's text beats the category the model searched", () => {
  for (const text of ["BISCUIT ka stock 40 kar do", "set stock of BISCUIT to 40"]) {
    it(`'${text}': search_products("biscuits") is unique and adjust_stock is planned for BISCUIT`, async () => {
      let searched: Record<string, unknown> = {};
      script = [
        () => ({ content: "", tool: { name: "search_products", args: { query: "biscuits" } } }),
        (messages) => {
          searched = lastTool(messages);
          return { content: "", tool: { name: "adjust_stock", args: { sku: "BISCUIT", on_hand: 40 } } };
        },
        (messages) => ({ content: String(lastTool(messages).summary_sentence ?? "Confirm?") }),
      ];
      const result = await runOwnerAssistant(SHOP_ID, [], text, null, { preferred_language: "en" });
      expect(searched.ambiguous).toBe(false);
      expect((searched.results as Array<{ sku: string }>)[0]!.sku).toBe("BISCUIT");
      expect(result.pending_action?.tool).toBe("adjust_stock");
      expect(JSON.stringify(result.pending_action)).toContain("BISCUIT");
      expect(JSON.stringify(result.pending_action)).toContain("40");
    });
  }
});

describe("approve_orders honours a named customer", () => {
  async function order(name: string, status = "held_for_counter"): Promise<string> {
    const found = await sql(`SELECT id FROM customers WHERE shop_id = $1 AND name = $2`, [SHOP_ID, name]);
    const id = found[0]?.id ?? (await sql(`INSERT INTO customers (shop_id, name, language) VALUES ($1, $2, 'en') RETURNING id`, [SHOP_ID, name]))[0]!.id;
    const row = await sql(
      `INSERT INTO orders (shop_id, customer_id, status, subtotal_paise, total_paise, input_format, raw_text)
       VALUES ($1, $2, $3, 37500, 37500, 'text', 'x') RETURNING id`,
      [SHOP_ID, id, status],
    );
    return String(row[0]!.id);
  }
  const plan = async (text: string, args: Record<string, unknown>) => {
    script = [
      () => ({ content: "", tool: { name: "approve_orders", args } }),
      (messages) => ({ content: String(lastTool(messages).summary_sentence ?? lastTool(messages).error) }),
    ];
    return runOwnerAssistant(SHOP_ID, [], text, null, { preferred_language: "en" });
  };

  it("plans only Abhi's order, not the other pending ones", async () => {
    const abhi = await order("Abhi");
    await order("UX Soak");
    await order("UX Soak");
    const result = await plan("approve Abhi's order", { customer: "Abhi" });
    expect(result.pending_action?.args.order_ids).toEqual([abhi]);
  });

  it("lists every order of that customer when there are several", async () => {
    const a = await order("Abhi");
    const b = await order("Abhi", "upi_draft");
    await order("UX Soak");
    const result = await plan("approve Abhi's orders", { customer: "Abhi" });
    expect((result.pending_action?.args.order_ids as string[]).sort()).toEqual([a, b].sort());
    expect(result.pending_action?.summary).toMatch(/Approve 2 orders/);
  });

  it("says so, and plans nothing, when no pending order matches the name", async () => {
    await order("UX Soak");
    const result = await plan("approve Zoya's order", { customer: "Zoya" });
    expect(result.pending_action).toBeNull();
    expect(result.message).toMatch(/Zoya/);
    expect((await sql(`SELECT count(*)::int AS n FROM orders WHERE status = 'held_for_counter'`))[0]!.n).toBe(1);
  });
});
