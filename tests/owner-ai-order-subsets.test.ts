import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Step = (messages: Msg[]) => { content: string; tool?: { name: string; args: Record<string, unknown> } };
let script: Step[] = [];
let seen: Msg[][] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    async chat(body: { messages: Msg[] }) {
      seen.push(body.messages.map((m) => ({ ...m })));
      const step = script.shift();
      if (!step) throw new Error("unscripted chat call");
      const out = step(body.messages);
      const toolCalls = out.tool
        ? [{ id: `call_${seen.length}`, type: "function", function: { name: out.tool.name, arguments: JSON.stringify(out.tool.args) } }]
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
import { parseOrderPicks } from "../lib/owner-assistant-orders";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const lastTool = (messages: Msg[]): Record<string, unknown> => {
  const tool = [...messages].reverse().find((m) => m.role === "tool");
  return JSON.parse(String(tool?.content ?? "{}")) as Record<string, unknown>;
};

const NAMES = ["Abhi", "UX Soak", "Meena", "Ravi"];

/** Four held orders, newest first in list_orders: Abhi, UX Soak, Meena, Ravi. */
async function makeFour(): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < NAMES.length; i += 1) {
    const cust = await sql(`INSERT INTO customers (shop_id, name, language) VALUES ($1, $2, 'en') RETURNING id`, [SHOP_ID, NAMES[i]]);
    const row = await sql(
      `INSERT INTO orders (id, shop_id, customer_id, status, subtotal_paise, total_paise, input_format, raw_text, created_at)
       VALUES ($5, $1, $2, 'held_for_counter', $3, $3, 'text', 'x', now() - ($4 || ' minutes')::interval) RETURNING id`,
      [SHOP_ID, cust[0]!.id, 10000 * (i + 1), String(i * 10), `a1b2c3d${i}-0000-4000-8000-00000000000${i}`],
    );
    ids.push(String(row[0]!.id));
  }
  return ids;
}

async function listFirst() {
  script = [
    () => ({ content: "", tool: { name: "list_orders", args: { status: "held at counter", period: "30d" } } }),
    () => ({ content: "4 orders are Held at counter." }),
  ];
  const listed = await runOwnerAssistant(SHOP_ID, [], "show pending orders", null, { preferred_language: "en" });
  return {
    session: listed.session,
    history: [
      { role: "user" as const, content: "show pending orders" },
      { role: "assistant" as const, content: listed.message },
    ],
  };
}

async function approve(text: string, args: Record<string, unknown>, withListing: boolean) {
  const ctx = withListing ? await listFirst() : { session: undefined, history: [] };
  script = [
    () => ({ content: "", tool: { name: "approve_orders", args } }),
    (messages) => ({ content: String(lastTool(messages).summary_sentence ?? lastTool(messages).error) }),
  ];
  return runOwnerAssistant(SHOP_ID, ctx.history, text, null, { preferred_language: "en", ...(ctx.session ? { session: ctx.session } : {}) });
}

beforeEach(async () => {
  script = [];
  seen = [];
  await resetOrders();
});

describe("owner AI approves only the orders the owner picked", () => {
  it.each([
    ["approve order 1 and 3", [0, 2]],
    ["approve orders 2", [1]],
    ["order 1 and 2", [0, 1]],
    ["approve #2", [1]],
    ["approve 1,3", [0, 2]],
    ["approve the first and third", [0, 2]],
    ["approve the first and fourth order", [0, 3]],
    ["ऑर्डर १ और ३ approve karo", [0, 2]],
    ["order 2 aur 4 approve karo", [1, 3]],
    ["ऑर्डर 1 और 3 को मंज़ूर करो", [0, 2]],
    ["ಆರ್ಡರ್ 1 ಮತ್ತು 3 approve ಮಾಡಿ", [0, 2]],
    ["ಮೊದಲ ಮತ್ತು ಮೂರನೇ ಆರ್ಡರ್ approve ಮಾಡಿ", [0, 2]],
  ])("%s plans exactly the chosen orders, even when the model asks for the whole listing", async (text, picked) => {
    const ids = await makeFour();
    const out = await approve(text, { from_listing: true }, true);
    expect(out.pending_action?.tool).toBe("approve_orders");
    expect(out.pending_action?.args.order_ids).toEqual(picked.map((i) => ids[i]));
    expect(out.pending_action?.summary).toMatch(new RegExp(`^Approve ${picked.length} order${picked.length === 1 ? "" : "s"} `));
    for (const i of picked) expect(out.pending_action?.summary).toContain(NAMES[i]);
    expect((await sql(`SELECT count(*)::int AS n FROM orders WHERE status = 'held_for_counter'`))[0]!.n).toBe(4);
  });

  it("the exact failing input with no model arguments does not fall back to all four", async () => {
    await makeFour();
    const out = await approve("approve order 1 and 3", {}, true);
    expect((out.pending_action?.args.order_ids as string[]).length).toBe(2);
  });

  it("with no listing in the session it asks to list first and plans nothing", async () => {
    await makeFour();
    for (const text of ["approve order 1 and 3", "approve orders 2", "order 1 and 2"]) {
      const out = await approve(text, {}, false);
      expect(out.pending_action).toBeNull();
      expect(out.message).toMatch(/list the orders first/i);
    }
  });

  it("a position past the end of the listing plans nothing", async () => {
    await makeFour();
    const out = await approve("approve order 7", {}, true);
    expect(out.pending_action).toBeNull();
    expect(out.message).toMatch(/only 4 orders/);
  });

  it("an order id prefix picks that order", async () => {
    const ids = await makeFour();
    const out = await approve("approve order a1b2c3d2", {}, false);
    expect(out.pending_action?.args.order_ids).toEqual([ids[2]]);
  });

  it("a customer name approves only that customer's order", async () => {
    const ids = await makeFour();
    const out = await approve("approve Meena's order", { customer: "Meena" }, false);
    expect(out.pending_action?.args.order_ids).toEqual([ids[2]]);
  });

  it("'approve all' still plans every pending order", async () => {
    await makeFour();
    const out = await approve("approve all", { from_listing: true }, true);
    expect((out.pending_action?.args.order_ids as string[]).length).toBe(4);
  });

  it("Confirm approves only the picked orders", async () => {
    const ids = await makeFour();
    const planned = await approve("approve order 1 and 3", {}, true);
    await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    const rows = await sql(`SELECT id, status FROM orders`);
    const status = Object.fromEntries(rows.map((r) => [String(r.id), String(r.status)]));
    expect(status[ids[0]!]).not.toBe("held_for_counter");
    expect(status[ids[2]!]).not.toBe("held_for_counter");
    expect(status[ids[1]!]).toBe("held_for_counter");
    expect(status[ids[3]!]).toBe("held_for_counter");
  });
});

describe("parseOrderPicks", () => {
  it("reads positions and ignores counts, amounts and 'all'", () => {
    expect(parseOrderPicks("approve order 1 and 3").positions).toEqual([1, 3]);
    expect(parseOrderPicks("approve all 4 orders").positions).toEqual([]);
    expect(parseOrderPicks("approve 3 orders").positions).toEqual([]);
    expect(parseOrderPicks("approve Abhi's order").positions).toEqual([]);
    expect(parseOrderPicks("approve order for ₹300").positions).toEqual([]);
    expect(parseOrderPicks("सभी ऑर्डर approve करो").positions).toEqual([]);
  });
});
