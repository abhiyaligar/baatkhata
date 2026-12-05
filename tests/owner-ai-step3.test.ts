import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
const sendTelegramText = vi.fn(async (_chat: string, _text: string) => undefined);
vi.mock("../lib/webhooks/telegram", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sendTelegramText: (chat: string, text: string) => sendTelegramText(chat, text),
}));

import { OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import { OWNER_AI_DEFAULT_FAVORITES } from "../lib/owner-ai-favorites";
import {
  OWNER_ACTION_TOOLS,
  buildReorderCostEstimate,
  tryRunActionTool,
} from "../lib/owner-assistant-actions";
import { executeConfirmedAction } from "../lib/owner-assistant-ops";
import { ownerLanguageSystemAddon } from "../lib/owner-assistant-language";
import { CHAT_LANGUAGE_PREFERENCE_IDS } from "../lib/chat-language-preference";
import { checkReplyNumbers } from "../lib/owner-money-check";
import { SHOP_ID, sql } from "./helpers/transcript";

async function run(name: string, args: Record<string, unknown> = {}) {
  const out = await tryRunActionTool(SHOP_ID, { id: "t", type: "function", function: { name, arguments: JSON.stringify(args) } });
  if (!out) throw new Error("not an action tool");
  return { out, json: JSON.parse(out.content) as Record<string, any> };
}

beforeEach(async () => {
  sendTelegramText.mockClear();
  process.env.TELEGRAM_BOT_TOKEN = "test-token";
  await sql(`DELETE FROM shop_channels WHERE shop_id = $1`, [SHOP_ID]);
  await sql(`DELETE FROM reorder_drafts WHERE shop_id = $1`, [SHOP_ID]);
});

describe("action tool registry", () => {
  it("is owner-only", () => {
    for (const tool of OWNER_ACTION_TOOLS) expect(OWNER_ONLY_TOOL_NAMES).toContain(tool.function.name);
    expect(OWNER_ACTION_TOOLS.map((t) => t.function.name).sort()).toEqual([
      "add_udhaar",
      "estimate_reorder_cost",
      "record_udhaar_payment",
      "send_owner_summary",
      "send_udhaar_reminder",
    ]);
  });
});

describe("estimate_reorder_cost", () => {
  it("totals in code, groups by vendor and flags the price fallback", () => {
    const est = buildReorderCostEstimate([
      { sku: "A", name: "A", qty: 10, vendor: "V1", cost_paise: 600, price_paise: 700 },
      { sku: "B", name: "B", qty: 5, vendor: "V1", cost_paise: null, price_paise: 5000 },
      { sku: "C", name: "C", qty: 2, vendor: "V2", cost_paise: 1000, price_paise: 1200 },
    ]);
    expect(est.total_paise).toBe(6000 + 25000 + 2000);
    expect(est.vendors).toEqual([
      { vendor: "V1", sku_count: 2, total_paise: 31000, total_display: "₹310.00" },
      { vendor: "V2", sku_count: 1, total_paise: 2000, total_display: "₹20.00" },
    ]);
    expect(est.priced_at_selling_price).toEqual(["B"]);
    expect(est.summary_sentence).toContain("₹330.00");
    expect(est.summary_sentence).toContain("no cost set");
  });

  it("prices explicit skus from cost_paise and falls back to price", async () => {
    const skus = await sql(`SELECT sku, price_paise FROM products WHERE shop_id = $1 AND active ORDER BY sku LIMIT 2`, [SHOP_ID]);
    const [a, b] = skus as Array<{ sku: string; price_paise: number }>;
    await sql(`UPDATE products SET cost_paise = 600 WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, a!.sku]);
    await sql(`UPDATE products SET cost_paise = NULL WHERE shop_id = $1 AND sku = $2`, [SHOP_ID, b!.sku]);
    const { json } = await run("estimate_reorder_cost", { skus: [{ sku: a!.sku, qty: 3 }, { sku: b!.sku, qty: 2 }] });
    expect(json.total_paise).toBe(600 * 3 + Number(b!.price_paise) * 2);
    expect(json.priced_at_selling_price).toEqual([b!.sku]);
  });

  it("prices open drafts", async () => {
    const [p] = (await sql(
      `SELECT id, sku, supplier_id, cost_paise, price_paise FROM products WHERE shop_id = $1 AND active LIMIT 1`,
      [SHOP_ID],
    )) as Array<Record<string, any>>;
    await sql(`UPDATE products SET cost_paise = 700 WHERE id = $1`, [p!.id]);
    await sql(
      `INSERT INTO reorder_drafts (shop_id, product_id, supplier_id, suggested_qty, confidence, explanation, status)
       VALUES ($1, $2, $3, 4, 0.8, 'test', 'pending_owner')`,
      [SHOP_ID, p!.id, p!.supplier_id],
    );
    const { json } = await run("estimate_reorder_cost", { scope: "open drafts" });
    expect(json.total_paise).toBe(2800);
    expect(json.lines).toHaveLength(1);
  });

  it("asks for a scope when nothing is given", async () => {
    const { out } = await run("estimate_reorder_cost", {});
    expect(out.ok).toBe(false);
  });
});

describe("send_owner_summary", () => {
  it("reports clearly when no Telegram chat is configured and sends nothing", async () => {
    const { out, json } = await run("send_owner_summary");
    expect(out.ok).toBe(false);
    expect(out.pending ?? null).toBeNull();
    expect(json.summary_sentence).toMatch(/not sent.*Telegram/i);
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id) VALUES ($1, 'telegram', NULL)`, [SHOP_ID]);
    const again = await run("send_owner_summary");
    expect(again.out.ok).toBe(false);
    expect(again.json.error).toMatch(/No Telegram chat/);
    expect(sendTelegramText).not.toHaveBeenCalled();
  });

  it("proposes a pending plan and only sends after confirm", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id) VALUES ($1, 'telegram', '12345')`, [SHOP_ID]);
    const { out } = await run("send_owner_summary");
    expect(out.ok).toBe(true);
    expect(out.pending?.steps[0]?.tool).toBe("send_owner_summary");
    expect(sendTelegramText).not.toHaveBeenCalled();
    const done = await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(done.ok).toBe(true);
    expect(sendTelegramText).toHaveBeenCalledTimes(1);
    expect(sendTelegramText.mock.calls[0]![0]).toBe("12345");
    expect(sendTelegramText.mock.calls[0]![1]).toContain("summary for");
  });

  it("surfaces a Telegram failure on confirm", async () => {
    await sql(`INSERT INTO shop_channels (shop_id, channel, telegram_chat_id) VALUES ($1, 'telegram', '12345')`, [SHOP_ID]);
    const { out } = await run("send_owner_summary");
    sendTelegramText.mockRejectedValueOnce(new Error("telegram down"));
    const done = await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(done.ok).toBe(false);
    expect(done.recovery?.can_retry).toBe(true);
  });
});

describe("reply number post-check", () => {
  const estimate = {
    name: "estimate_reorder_cost",
    content: JSON.stringify({
      total_paise: 33000,
      vendors: [{ vendor: "V1", total_paise: 31000 }],
      summary_sentence: "Estimated reorder cost is ₹330.00 for 3 SKUs across 2 vendors.",
    }),
  };

  it("replaces a hand-summed total with the tool total (live bug: 60+50+180+192=482)", () => {
    const out = checkReplyNumbers("Total reorder cost is ₹482.", [estimate]);
    expect(out).toContain("₹330.00");
    expect(out).not.toContain("482");
  });

  it("leaves a reply that quotes the tool untouched", () => {
    const body = "Estimated reorder cost is ₹330.00 for 3 SKUs. V1 is ₹310.";
    expect(checkReplyNumbers(body, [estimate])).toBe(body);
  });

  it("appends the tool sentence when a wrong amount cannot be mapped to one total", () => {
    const sales = {
      name: "sales_period",
      content: JSON.stringify({ revenue_paise: 100000, summary_sentence: "Revenue was ₹1000.00 in 7 days." }),
    };
    const out = checkReplyNumbers("Revenue was ₹1,200 and you took 4 orders.", [sales]);
    expect(out).toContain("Revenue was ₹1000.00 in 7 days.");
  });

  it("flags a wrong count but keeps counts the tool returned", () => {
    const orders = {
      name: "list_orders",
      content: JSON.stringify({ orders: [{}, {}, {}], matching: 3, summary_sentence: "3 paid orders in 7 days." }),
    };
    expect(checkReplyNumbers("You had 3 orders.", [orders])).toBe("You had 3 orders.");
    expect(checkReplyNumbers("You had 9 orders.", [orders])).toContain("3 paid orders in 7 days.");
  });

  it("never appends a summary sentence already in the reply or the same sentence twice", () => {
    const sentence = '2 customers match "Ramesh".';
    const find = { name: "customer_udhaar", content: JSON.stringify({ matches: [{}, {}], summary_sentence: sentence }) };
    const body = "Do kaunse Ramesh hain: Ramesh (phone ending 4604) ya Ramesh (phone ending 7035)?\n2 customers match \u201CRamesh\u201D. Total 9 customers.";
    const out = checkReplyNumbers(body, [find, find]);
    expect(out).toBe(body);
    const bare = checkReplyNumbers("Ramesh ke 9 customers hain.", [find, find]);
    expect(bare.split(sentence).length - 1).toBe(1);
  });

  it("accepts amounts the owner typed and ignores replies without tool results", () => {
    expect(checkReplyNumbers("Set to ₹55.", [])).toBe("Set to ₹55.");
    expect(checkReplyNumbers("Set to ₹55.", [estimate], "make it ₹55")).toBe("Set to ₹55.");
  });
});

describe("chips and language triggers", () => {
  it("pins the new chips", () => {
    const labels = OWNER_AI_DEFAULT_FAVORITES.map((fav) => fav.label);
    for (const label of ["Profit", "Top customers", "Sales by hour", "Slow movers", "Send summary"]) {
      expect(labels).toContain(label);
    }
    expect(new Set(OWNER_AI_DEFAULT_FAVORITES.map((fav) => fav.id)).size).toBe(OWNER_AI_DEFAULT_FAVORITES.length);
  });

  it("every reply language carries the tool triggers", () => {
    expect(CHAT_LANGUAGE_PREFERENCE_IDS.length).toBe(11);
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) {
      const addon = ownerLanguageSystemAddon(id);
      expect(addon).toContain("margin_report");
      expect(addon).toContain("send_owner_summary");
      expect(addon).toContain("slow_movers");
      expect(addon).toContain("estimate_reorder_cost");
    }
    expect(ownerLanguageSystemAddon("hinglish")).toMatch(/kamaai.*munafa/);
  });
});
