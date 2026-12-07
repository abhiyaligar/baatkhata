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

import { isOwnerOnlyTool, OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import { runOwnerAssistant } from "../lib/owner-assistant";
import { unpreparedConfirmMessage } from "../lib/owner-assistant-language";
import { normalizeSessionMemory } from "../lib/owner-assistant-ops";
import { OWNER_ORDER_TOOLS } from "../lib/owner-assistant-orders";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const lastTool = (messages: Msg[]): Record<string, unknown> => {
  const tool = [...messages].reverse().find((m) => m.role === "tool");
  return JSON.parse(String(tool?.content ?? "{}")) as Record<string, unknown>;
};

async function makeOrders(count: number, status: string): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const cust = await sql(`INSERT INTO customers (shop_id, name, language) VALUES ($1, $2, 'en') RETURNING id`, [SHOP_ID, `Customer ${status} ${i + 1}`]);
    const row = await sql(
      `INSERT INTO orders (shop_id, customer_id, status, subtotal_paise, total_paise, input_format, raw_text)
       VALUES ($1, $2, $3, 10000, 10000, 'text', 'x') RETURNING id`,
      [SHOP_ID, cust[0]!.id, status],
    );
    ids.push(String(row[0]!.id));
  }
  return ids;
}

const statusCounts = async (): Promise<Record<string, number>> =>
  Object.fromEntries((await sql(`SELECT status, count(*)::int AS n FROM orders GROUP BY status`)).map((r) => [String(r.status), Number(r.n)]));

beforeEach(async () => {
  script = [];
  seen = [];
  await resetOrders();
});

describe("owner AI bulk order approve: the transcript", () => {
  it("lists 21 held orders, plans 'Approve all', and changes nothing before Confirm", async () => {
    await makeOrders(21, "held_for_counter");
    script = [
      () => ({ content: "", tool: { name: "list_orders", args: { status: "held at counter", period: "30d" } } }),
      () => ({ content: "21 orders are Held at counter." }),
    ];
    const listed = await runOwnerAssistant(SHOP_ID, [], "Which orders are held at the counter?", null, { preferred_language: "en" });
    expect(listed.session.order_ids).toHaveLength(21);

    script = [
      () => ({ content: "", tool: { name: "approve_orders", args: { from_listing: true } } }),
      (messages) => ({ content: String(lastTool(messages).summary_sentence) }),
    ];
    const history = [
      { role: "user" as const, content: "Which orders are held at the counter?" },
      { role: "assistant" as const, content: listed.message },
    ];
    const planned = await runOwnerAssistant(SHOP_ID, history, "Approve all", null, { preferred_language: "en", session: listed.session });

    expect(planned.pending_action?.tool).toBe("approve_orders");
    expect((planned.pending_action?.args.order_ids as string[]).length).toBe(21);
    expect(planned.pending_action?.summary).toMatch(/Approve 21 orders \(.*2100\.00\)/);
    expect(planned.pending_action?.summary).toContain("Customer held_for_counter");
    expect(planned.message).toContain("Confirm");
    expect(planned.message).not.toMatch(/could not prepare|product and the new number/i);
    expect(await statusCounts()).toEqual({ held_for_counter: 21 });
  });

  it("'Approve all the order which are pending in the counter' resolves the status on the server", async () => {
    await makeOrders(3, "held_for_counter");
    await makeOrders(2, "paid");
    script = [
      () => ({ content: "", tool: { name: "approve_orders", args: { status: "held at counter" } } }),
      (messages) => ({ content: String(lastTool(messages).summary_sentence) }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "Approve all the order which are pending in the counter", null, { preferred_language: "en" });
    expect((planned.pending_action?.args.order_ids as string[]).length).toBe(3);
    expect(await statusCounts()).toEqual({ held_for_counter: 3, paid: 2 });
  });

  it("Confirm approves through the Incoming Confirm action, skips orders that changed, and reports them", async () => {
    const ids = await makeOrders(4, "held_for_counter");
    script = [
      () => ({ content: "", tool: { name: "approve_orders", args: { order_ids: ids } } }),
      (messages) => ({ content: String(lastTool(messages).summary_sentence) }),
    ];
    const planned = await runOwnerAssistant(SHOP_ID, [], "approve these", null, { preferred_language: "en" });
    // Between the plan and the Confirm, one order is paid and one is cancelled.
    await sql(`UPDATE orders SET status = 'paid' WHERE id = $1`, [ids[0]]);
    await sql(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [ids[1]]);

    const done = await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    expect(done.tool_trace[0]!.ok).toBe(true);
    expect(done.message).toMatch(/Approved 2 orders/);
    expect(done.message).toMatch(/Skipped 2 that changed/);
    expect(done.message).toMatch(/now Paid/);
    expect(await statusCounts()).toEqual({ confirmed: 2, paid: 1, cancelled: 1 });
    const log = await sql(`SELECT count(*)::int AS n FROM action_log WHERE action = 'order_confirmed'`);
    expect(log[0]!.n).toBe(2);

    // A second Confirm of the same plan finds nothing left to approve and says so.
    const again = await runOwnerAssistant(SHOP_ID, [], "", null, { preferred_language: "en", confirm_action: planned.pending_action });
    expect(again.message).toMatch(/No order was approved/);
    expect(await statusCounts()).toEqual({ confirmed: 2, paid: 1, cancelled: 1 });
  });

  it("never touches another shop's order id", async () => {
    const [mine] = await makeOrders(1, "held_for_counter");
    const other = "22222222-2222-4222-8222-222222222222";
    await sql(`INSERT INTO shops (id, name, slug) VALUES ($1, 'Other', 'other-shop') ON CONFLICT DO NOTHING`, [other]).catch(() => undefined);
    script = [
      () => ({ content: "", tool: { name: "approve_orders", args: { order_ids: ["33333333-3333-4333-8333-333333333333"] } } }),
      (messages) => ({ content: String(lastTool(messages).error) }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "approve it", null, { preferred_language: "en" });
    expect(result.pending_action).toBeNull();
    expect(mine).toBeTruthy();
    expect(await statusCounts()).toEqual({ held_for_counter: 1 });
  });
});

describe("owner AI bulk order approve: guard and fallback", () => {
  it("falls back honestly, without product or price wording, when no tool matches", async () => {
    script = [
      () => ({ content: "Please confirm and I will reject all the orders." }),
      () => ({ content: "Please confirm and I will reject all the orders." }),
    ];
    const result = await runOwnerAssistant(SHOP_ID, [], "Reject all orders", null, { preferred_language: "en" });
    expect(result.pending_action).toBeNull();
    expect(result.message).toBe(unpreparedConfirmMessage("en"));
    expect(result.message).toMatch(/can't do that yet/);
    expect(result.message).not.toMatch(/product|price|number/i);
  });

  it("is localized and never mentions product or price in any language", () => {
    for (const language of ["en", "hi", "kn", "kanglish"] as const) {
      const text = unpreparedConfirmMessage(language);
      expect(text.length).toBeGreaterThan(10);
      expect(text).not.toMatch(/product|price|प्रोडक्ट|दाम|ಪ್ರಾಡಕ್ಟ್|ಬೆಲೆ|bele|sankhye/i);
    }
    expect(unpreparedConfirmMessage("hi")).not.toBe(unpreparedConfirmMessage("en"));
    expect(unpreparedConfirmMessage("kn")).not.toBe(unpreparedConfirmMessage("en"));
  });
});

describe("owner AI bulk order approve: access and memory", () => {
  it("is an owner-only tool, so the customer path cannot reach it", () => {
    for (const tool of OWNER_ORDER_TOOLS) {
      expect(OWNER_ONLY_TOOL_NAMES).toContain(tool.function.name);
      expect(isOwnerOnlyTool(tool.function.name)).toBe(true);
    }
  });

  it("keeps only valid listed order ids in the session", () => {
    const id = "11111111-1111-4111-8111-aaaaaaaaaaaa";
    expect(normalizeSessionMemory({ order_ids: [id, "nope", 5] }).order_ids).toEqual([id]);
    expect(normalizeSessionMemory({ order_ids: [] }).order_ids).toBeUndefined();
  });
});
