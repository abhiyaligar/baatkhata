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

import { readFileSync } from "node:fs";
import path from "node:path";
import { nearTieRows, type SearchRow } from "../lib/agent/search";
import { runOwnerAssistant } from "../lib/owner-assistant";
import { suggestPriceTool } from "../lib/owner-assistant-pricing";
import { updateProduct } from "../lib/products";
import { SHOP_ID, database, resetOrders, sql } from "./helpers/transcript";

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

beforeEach(async () => {
  script = [];
  await resetOrders();
});

describe("bug 2: ambiguity reply is not duplicated", () => {
  async function twoRameshes(): Promise<void> {
    await sql(`INSERT INTO customers (shop_id, name, phone, language) VALUES ($1, 'Ramesh Kumar', '9876504604', 'hinglish'), ($1, 'Ramesh Gupta', '9876507035', 'hinglish')`, [SHOP_ID]);
  }

  for (const [label, body] of [
    ["curly quotes", "Do kaunse Ramesh hain: Ramesh (phone ending 4604) ya Ramesh (phone ending 7035)?\n2 customers match \u201CRamesh\u201D."],
    ["straight quotes", 'Do kaunse Ramesh hain: Ramesh (phone ending 4604) ya Ramesh (phone ending 7035)?\n2 customers match "Ramesh".'],
    ["no sentence", "Do kaunse Ramesh hain: Ramesh (phone ending 4604) ya Ramesh (phone ending 7035)?"],
  ] as const) {
    it(`shows the summary sentence once through the real loop (${label})`, async () => {
      await twoRameshes();
      script = [
        () => ({ content: "", tool: { name: "record_udhaar_payment", args: { name: "Ramesh", amount_rupees: 100, method: "cash" } } }),
        () => ({ content: body }),
      ];
      const result = await runOwnerAssistant(SHOP_ID, [], "Ramesh ne 100 rupaye udhaar chukaye cash mein", null, { preferred_language: "hinglish" });
      const flat = result.message.replace(/[\u201C\u201D"]/g, "");
      expect(occurrences(flat, "2 customers match Ramesh")).toBeLessThanOrEqual(1);
      expect(result.message).toContain("phone ending 4604");
      expect(result.pending_action ?? null).toBeNull();
    });
  }
});

describe("ambiguity result never reaches the reply text or the activity list", () => {
  const paraphrase = 'Do customers match "Ramesh". Aap kiski baat kar rahe hain: Ramesh (phone ending 4604) ya Ramesh (phone ending 7035)?';
  for (const tool of ["record_udhaar_payment", "add_udhaar", "send_udhaar_reminder"] as const) {
    it(`${tool}: paraphrased question keeps the sentence out of the reply and activity`, async () => {
      await sql(`INSERT INTO customers (shop_id, name, phone, language) VALUES ($1, 'Ramesh Kumar', '9876504604', 'hinglish'), ($1, 'Ramesh Gupta', '9876507035', 'hinglish')`, [SHOP_ID]);
      script = [
        () => ({ content: "", tool: { name: tool, args: { name: "Ramesh", amount_rupees: 100, method: "cash" } } }),
        () => ({ content: paraphrase }),
      ];
      const result = await runOwnerAssistant(SHOP_ID, [], "Ramesh ne 100 rupaye udhaar chukaye cash mein", null, { preferred_language: "hinglish" });
      expect(occurrences(result.message, "2 customers match")).toBe(0);
      expect(result.activity_lines).toEqual([]);
      expect(result.message).toContain("phone ending 4604");
      expect(result.tool_trace[0]?.name).toBe(tool);
    });
  }

  it("isAmbiguousToolContent reads the structured flag only", async () => {
    const { isAmbiguousToolContent } = await import("../lib/owner-assistant-ops");
    expect(isAmbiguousToolContent(JSON.stringify({ ambiguous: true, summary_sentence: "x" }))).toBe(true);
    expect(isAmbiguousToolContent(JSON.stringify({ ambiguous: false }))).toBe(false);
    expect(isAmbiguousToolContent("not json ambiguous")).toBe(false);
    expect(isAmbiguousToolContent(JSON.stringify({ note: "ambiguous" }))).toBe(false);
  });
});

describe("migration 027 placeholder costs", () => {
  const sqlText = readFileSync(path.join(__dirname, "..", "db", "migrations", "027_placeholder_costs.sql"), "utf8");

  it("fills only NULL costs at 85% of price, flags them, logs once, and is idempotent", async () => {
    await sql(`UPDATE products SET cost_paise = NULL, cost_is_placeholder = false WHERE shop_id = $1`, [SHOP_ID]);
    const [owned] = (await sql(`SELECT id, price_paise FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 1`, [SHOP_ID])) as Array<{ id: string; price_paise: number }>;
    await sql(`UPDATE products SET cost_paise = 1234 WHERE id = $1`, [owned!.id]);
    await sql(`DELETE FROM action_log WHERE action = 'placeholder_costs_set'`);
    const total = Number((await sql(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1`, [SHOP_ID]))[0]!.n);

    const db = await database();
    await db.exec(sqlText);

    const kept = (await sql(`SELECT cost_paise, cost_is_placeholder FROM products WHERE id = $1`, [owned!.id]))[0]!;
    expect(Number(kept.cost_paise)).toBe(1234);
    expect(kept.cost_is_placeholder).toBe(false);
    const filled = (await sql(`SELECT price_paise, cost_paise FROM products WHERE shop_id = $1 AND cost_is_placeholder`, [SHOP_ID])) as Array<{ price_paise: number; cost_paise: number }>;
    expect(filled).toHaveLength(total - 1);
    for (const row of filled) expect(Number(row.cost_paise)).toBe(Math.round(Number(row.price_paise) * 0.85));
    const logs = (await sql(`SELECT detail FROM action_log WHERE shop_id = $1 AND action = 'placeholder_costs_set'`, [SHOP_ID])) as Array<{ detail: { note: string; count: number } }>;
    expect(logs).toHaveLength(1);
    expect(logs[0]!.detail.note).toBe("placeholder cost (85% of price)");
    expect(logs[0]!.detail.count).toBe(total - 1);

    // Second run: nothing changes, nothing is logged, and an owner edit made in between stays.
    await sql(`UPDATE products SET cost_paise = 777, cost_is_placeholder = false WHERE id = $1`, [filled.length ? (await sql(`SELECT id FROM products WHERE shop_id = $1 AND cost_is_placeholder LIMIT 1`, [SHOP_ID]))[0]!.id : owned!.id]);
    const before = JSON.stringify(await sql(`SELECT id, cost_paise, cost_is_placeholder FROM products WHERE shop_id = $1 ORDER BY id`, [SHOP_ID]));
    await db.exec(sqlText);
    expect(JSON.stringify(await sql(`SELECT id, cost_paise, cost_is_placeholder FROM products WHERE shop_id = $1 ORDER BY id`, [SHOP_ID]))).toBe(before);
    expect((await sql(`SELECT count(*)::int AS n FROM action_log WHERE action = 'placeholder_costs_set'`))[0]!.n).toBe(1);
  });

  it("clears the placeholder flag when the owner saves a cost", async () => {
    const [p] = (await sql(`SELECT id, sku FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 1`, [SHOP_ID])) as Array<{ id: string; sku: string }>;
    await sql(`UPDATE products SET cost_paise = 500, cost_is_placeholder = true WHERE id = $1`, [p!.id]);
    await updateProduct(SHOP_ID, p!.sku, { cost_paise: 640 }, { source: "manual" });
    const row = (await sql(`SELECT cost_paise, cost_is_placeholder FROM products WHERE id = $1`, [p!.id]))[0]!;
    expect(Number(row.cost_paise)).toBe(640);
    expect(row.cost_is_placeholder).toBe(false);
  });
});

describe("bug 3: suggest_price lists only near-tie products", () => {
  const row = (sku: string, name: string, score: number): SearchRow =>
    ({ sku, name, price_display: "", price_paise: 1000, on_hand: 1, unit: "pc", supplier_name: "", active: true, score, matched_by: [], why: "" }) as SearchRow;

  it("keeps SKUs that carry every word and drops weak tail hits", () => {
    const rows = [
      row("S1", "Tata Salt 1kg", 0.95),
      row("S2", "Tata Salt Lite 1kg", 0.9),
      row("A1", "Aashirvaad Atta 5kg", 0.5),
      row("A2", "Fortune Chakki Fresh Atta 5kg", 0.45),
    ];
    expect(nearTieRows("Tata Salt", rows).map((r) => r.sku)).toEqual(["S1", "S2"]);
  });

  it("uses whole words: salt matches Tata Salt only", () => {
    const rows = [row("A1", "Aashirvaad Atta 5kg", 0.8), row("T1", "Tata Salt 1kg", 0.79)];
    expect(nearTieRows("salt", rows).map((r) => r.sku)).toEqual(["T1"]);
    expect(nearTieRows("ata", rows).map((r) => r.sku)).toEqual(["A1", "T1"]);
  });

  it("falls back to scores within 0.12 when no SKU carries all words", () => {
    const rows = [row("X1", "Alpha", 0.9), row("X2", "Beta", 0.85), row("X3", "Gamma", 0.5)];
    expect(nearTieRows("zzz", rows).map((r) => r.sku)).toEqual(["X1", "X2"]);
  });

  it("the real tool through the real search lists only the Tata Salt pair", async () => {
    const sup = await sql(`SELECT id FROM suppliers WHERE shop_id = $1 LIMIT 1`, [SHOP_ID]);
    for (const [sku, name] of [["TS-1", "Tata Salt 1kg"], ["TS-2", "Tata Salt Lite 1kg"], ["TS-3", "Aashirvaad Atta 5kg Test"], ["TS-4", "Fortune Chakki Fresh Atta 5kg Test"]] as const) {
      await sql(
        `INSERT INTO products (shop_id, supplier_id, sku, name, aliases, unit, price_paise, on_hand, safety_days) VALUES ($1, $2, $3, $4, ARRAY[$4], 'pc', 5000, 10, 3)`,
        [SHOP_ID, sup[0]!.id, sku, name],
      );
    }
    const out = await suggestPriceTool(SHOP_ID, { name: "Tata Salt" });
    const json = JSON.parse(out.content) as { ambiguous?: boolean; candidates?: Array<{ name: string }> };
    expect(json.ambiguous).toBe(true);
    const names = (json.candidates ?? []).map((c) => c.name);
    expect(names).toContain("Tata Salt 1kg");
    expect(names.some((n) => /atta/i.test(n))).toBe(false);
  });
});

describe("bug 4: margin tools use the sales_daily source", () => {
  it("best_margin_items, margin_report and Analytics all see demo-history SKUs", async () => {
    const { bestMarginItemsTool } = await import("../lib/owner-assistant-pricing");
    const { marginReportTool } = await import("../lib/owner-assistant-reports");
    const { getOwnerAnalytics } = await import("../lib/owner-ops");
    // No real orders exist after resetOrders; the seeded/demo sales_daily history is the only sales data.
    const best = JSON.parse((await bestMarginItemsTool(SHOP_ID, { period: "7d" })).content) as { ranked_count: number; summary_sentence: string };
    expect(best.ranked_count).toBeGreaterThan(0);
    const report = JSON.parse((await marginReportTool(SHOP_ID, { period: "7d" })).content) as { revenue_paise: number; margin_percent: number | null };
    expect(report.revenue_paise).toBeGreaterThan(0);
    expect(report.margin_percent).not.toBeNull();
    const analytics = (await getOwnerAnalytics(SHOP_ID)) as { margin: { margin_percent: number | null } };
    expect(analytics.margin.margin_percent).toBe(report.margin_percent);
  });
});
