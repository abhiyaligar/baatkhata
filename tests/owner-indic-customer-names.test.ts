import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

import { matchByName, tryRunReportTool } from "../lib/owner-assistant-reports";
import { addCredit } from "../lib/udhaar";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

async function customer(name: string): Promise<string> {
  const rows = await sql(
    `INSERT INTO customers (shop_id, name, language) VALUES ($1, $2, 'hinglish') RETURNING id`,
    [SHOP_ID, name],
  );
  return String(rows[0]!.id);
}

async function run(name: string, args: Record<string, unknown>) {
  const call = { id: "t", type: "function" as const, function: { name, arguments: JSON.stringify(args) } };
  const out = await tryRunReportTool(SHOP_ID, call);
  if (!out) throw new Error(`not a tool: ${name}`);
  return JSON.parse(out.content) as Record<string, any>;
}

beforeEach(async () => {
  await resetOrders();
});

describe("customer names typed in Indian scripts match the Latin name (QA rows 85, 116)", () => {
  const names = [{ name: "Harish Gowda" }, { name: "Harish Sharma" }, { name: "Ramesh Patil" }, { name: "Abhi" }];

  it("Devanagari full name picks Harish Gowda over Harish Sharma", () => {
    const match = matchByName("हरीश गौड़ा", names);
    expect(match.kind).toBe("one");
    if (match.kind === "one") expect(match.item.name).toBe("Harish Gowda");
  });

  it("Kannada full name and a Devanagari first name behave the same way", () => {
    const kn = matchByName("ಹರೀಶ್ ಗೌಡ", names);
    expect(kn.kind === "one" && kn.item.name).toBe("Harish Gowda");
    const first = matchByName("हरीश", names);
    expect(first.kind).toBe("ambiguous");
    expect(matchByName("रमेश", names)).toMatchObject({ kind: "one", item: { name: "Ramesh Patil" } });
    expect(matchByName("अभि", names)).toMatchObject({ kind: "one", item: { name: "Abhi" } });
  });

  it("a name stored in script matches a Latin query", () => {
    expect(matchByName("Harish Gowda", [{ name: "हरीश गौड़ा" }, { name: "Ramesh Patil" }])).toMatchObject({ kind: "one", item: { name: "हरीश गौड़ा" } });
  });

  it("an unrelated script name still finds nothing", () => {
    expect(matchByName("सुरेश", names).kind).toBe("none");
  });

  it("customer_udhaar answers 'हरीश गौड़ा का उधार कितना है?' for Harish Gowda", async () => {
    const id = await customer("Harish Gowda");
    await customer("Harish Sharma");
    await addCredit(SHOP_ID, id, 242_700);
    const json = await run("customer_udhaar", { name: "हरीश गौड़ा" });
    expect(json.ambiguous).toBeUndefined();
    expect(json.balance_paise).toBe(242_700);
  });

  it("customer_history finds the same customer by Kannada name", async () => {
    await customer("Harish Gowda");
    await customer("Harish Sharma");
    const json = await run("customer_history", { name_or_phone: "ಹರೀಶ್ ಗೌಡ" });
    expect(json.found).not.toBe(false);
    expect(json.customer.name).toBe("Harish Gowda");
  });
});
