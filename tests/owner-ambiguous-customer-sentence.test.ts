import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

import { tryRunActionTool } from "../lib/owner-assistant-actions";
import { tryRunReportTool } from "../lib/owner-assistant-reports";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

async function customer(name: string, phone: string): Promise<void> {
  await sql(`INSERT INTO customers (shop_id, name, phone, language) VALUES ($1, $2, $3, 'hinglish')`, [SHOP_ID, name, phone]);
}

async function run(name: string, args: Record<string, unknown>) {
  const call = { id: "t", type: "function" as const, function: { name, arguments: JSON.stringify(args) } };
  const out = (await tryRunReportTool(SHOP_ID, call)) ?? (await tryRunActionTool(SHOP_ID, call));
  if (!out) throw new Error(`not a tool: ${name}`);
  return JSON.parse(out.content) as Record<string, any>;
}

beforeEach(async () => {
  await resetOrders();
  await customer("Ramesh Kumar", "+919900007035");
  await customer("Ramesh Gupta", "+919900004604");
});

describe("ambiguous customer sentence cannot be misread as a number (QA rows 91, 93, 98, 102, 104)", () => {
  for (const [tool, args] of [
    ["add_udhaar", { name: "Ramesh", amount_rupees: 300 }],
    ["customer_udhaar", { name: "Ramesh" }],
    ["customer_history", { name_or_phone: "Ramesh" }],
  ] as const) {
    it(`${tool} says 'More than one customer' and keeps the count in candidate_count`, async () => {
      const json = await run(tool, args);
      expect(json.ambiguous).toBe(true);
      expect(json.summary_sentence).toBe('More than one customer matches "Ramesh". Ask which one.');
      expect(json.summary_sentence).not.toMatch(/\d/);
      expect(json.candidate_count).toBe(2);
    });
  }
});
