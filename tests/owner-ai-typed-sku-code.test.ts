/**
 * Live failures: "Mehta ko 30 BISCUIT ka PO banao", "got delivery: 30 BISCUIT", "set Mehta as the vendor for BISCUIT with cost 8".
 * A SKU code the owner typed names that SKU in every tool, even when the model passes the category word or another
 * biscuit, and the seed is ambiguous on purpose (Parle-G BISCUIT plus BISC-* SKUs that also answer to "biscuit").
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Call = { name: string; args: Record<string, unknown> };
type Step = (messages: Msg[]) => { content: string; tool?: Call };
let script: Step[] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  const base = (await import("./helpers/transcript")).sieMock(actual);
  return {
    ...base,
    async chat() {
      const step = script.shift();
      if (!step) throw new Error("unscripted chat call");
      const out = step([]);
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

const say = (content: string) => () => ({ content });
const call = (name: string, args: Record<string, unknown>) => () => ({ content: "", tool: { name, args } });

async function run(text: string, steps: Step[]) {
  script = [...steps, say("Please Confirm.")];
  return runOwnerAssistant(SHOP_ID, [], text, null, { preferred_language: "en" });
}

let mehta = "";

beforeEach(async () => {
  script = [];
  await resetOrders();
  // Ambiguous on purpose: a second biscuit SKU answers to "biscuit" and shares the biscuit group with BISCUIT.
  await sql(`UPDATE products SET aliases = aliases || ARRAY['biscuit'], substitute_group = 'biscuit' WHERE sku IN ('BISC-5050', 'BISC-MONACO')`);
  const vendor = await sql(`SELECT id FROM suppliers WHERE shop_id = $1 AND name <> 'Sharma Wholesale' ORDER BY name LIMIT 1`, [SHOP_ID]);
  mehta = String(vendor[0]!.id);
});

// What the model might pass for the product when the owner typed BISCUIT.
const WRONG_REFS = ["biscuit", "Biscuit", "BISC-5050", "BISC-MONACO", "Parle-G biscuit"];

const CASES: Array<{ tool: string; text: string; args: () => Record<string, unknown>; check: (pending: { tool: string; args: Record<string, unknown>; summary: string }) => void }> = [
  {
    tool: "create_purchase_order",
    text: "Mehta ko 30 BISCUIT ka PO banao",
    args: () => ({ qty: 30 }),
    check: (p) => {
      expect(p.args.sku).toBe("BISCUIT");
      expect(p.args.qty).toBe(30);
    },
  },
  {
    tool: "link_vendor_sku",
    text: "set Mehta as the vendor for BISCUIT with cost 8",
    args: () => ({ supplier_id: mehta, cost_rupees: 8 }),
    check: (p) => {
      expect(p.args.sku).toBe("BISCUIT");
      expect(p.summary).toContain("BISCUIT (Parle-G)");
    },
  },
  {
    tool: "adjust_stock",
    text: "got delivery: 30 BISCUIT",
    args: () => ({ delta: 30 }),
    check: (p) => {
      expect(p.args.sku).toBe("BISCUIT");
      expect(p.summary).toContain("Parle-G");
    },
  },
  {
    tool: "restock_sku",
    text: "BISCUIT ka 30 restock karo",
    args: () => ({ qty: 30 }),
    check: (p) => expect(p.args.sku).toBe("BISCUIT"),
  },
  {
    tool: "update_sku",
    text: "BISCUIT ka naam Parle-G Glucose rakh do",
    args: () => ({ name: "Parle-G Glucose" }),
    check: (p) => {
      expect(p.args.sku).toBe("BISCUIT");
      expect(p.summary).toMatch(/^Update BISCUIT /);
    },
  },
];

describe("a SKU code in the owner's text names that SKU in every product tool", () => {
  for (const c of CASES) {
    for (const ref of WRONG_REFS) {
      it(`${c.tool}: "${c.text}" with the model passing sku "${ref}" plans BISCUIT`, async () => {
        const out = await run(c.text, [call(c.tool, { sku: ref, ...c.args() })]);
        expect(out.pending_action, out.message).toBeTruthy();
        c.check(out.pending_action!);
      });
    }

    it(`${c.tool}: after the model's ambiguous category search it still plans BISCUIT`, async () => {
      const out = await run(c.text, [call("search_products", { query: "biscuit" }), call(c.tool, { sku: "BISC-5050", ...c.args() })]);
      expect(out.pending_action, out.message).toBeTruthy();
      c.check(out.pending_action!);
    });

    it(`${c.tool}: the model leaving sku out still plans BISCUIT`, async () => {
      const out = await run(c.text, [call(c.tool, c.args())]);
      expect(out.pending_action, out.message).toBeTruthy();
      c.check(out.pending_action!);
    });
  }

  it("a message with no SKU code leaves the model's own choice alone", async () => {
    const out = await run("Mehta ko 30 Marie ka PO banao", [call("create_purchase_order", { sku: "BISC-5050", qty: 30 })]);
    expect(out.pending_action?.args.sku).toBe("BISC-5050");
  });

  it("a retired SKU code is not treated as typed", async () => {
    await sql(`UPDATE products SET active = false WHERE sku = 'BISCUIT'`);
    const out = await run("Mehta ko 30 BISCUIT ka PO banao", [call("create_purchase_order", { sku: "BISC-5050", qty: 30 })]);
    expect(out.pending_action?.args.sku).toBe("BISC-5050");
  });

  it("two codes in one message keep the one the model chose", async () => {
    const out = await run("BISCUIT aur MILK-1L ka 10 restock karo", [call("restock_sku", { sku: "MILK-1L", qty: 10 })]);
    expect(out.pending_action?.args.sku).toBe("MILK-1L");
  });
});
