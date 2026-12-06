import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

type Msg = { role: string; content: unknown; tool_calls?: unknown };
type Script = Array<{ tool?: { name: string; args: Record<string, unknown> }; text?: string }>;
let script: Script = [];
let chatCalls: Msg[][] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    async chat(body: { messages: Msg[] }) {
      chatCalls.push(body.messages.map((m) => ({ ...m })));
      const step = script.shift() ?? { text: "done" };
      if (step.tool) {
        const call = { id: `c${chatCalls.length}`, type: "function", function: { name: step.tool.name, arguments: JSON.stringify(step.tool.args) } };
        return { content: "", finishReason: "tool_calls", toolCalls: [call], message: { role: "assistant", content: null, tool_calls: [call] }, raw: {} };
      }
      return { content: step.text ?? "done", finishReason: "stop", toolCalls: [], message: { role: "assistant", content: step.text ?? "done" }, raw: {} };
    },
  };
});

import { detectCalendarPeriod, hasOtherPeriod, routeOwnerQuestion } from "../lib/owner-ai-router";
import { runOwnerAssistant } from "../lib/owner-assistant";
import { correctPeriodCall, mentionsRange } from "../lib/owner-period-check";
import { calendarFromDay, calendarPromptBlock, shopCalendar } from "../lib/shop-calendar";
import { SHOP_ID, resetOrders } from "./helpers/transcript";

describe("calendarFromDay", () => {
  it("handles a Sunday (2026-12-06): last week is Mon Nov 23 to Sun Nov 29, last month is November", () => {
    const cal = calendarFromDay("2026-12-06");
    expect(cal.weekday).toBe("Sunday");
    expect(cal.yesterday).toEqual({ from: "2026-12-05", to: "2026-12-05" });
    expect(cal.day_before_yesterday).toEqual({ from: "2026-12-04", to: "2026-12-04" });
    expect(cal.this_week).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(cal.last_week).toEqual({ from: "2026-11-23", to: "2026-11-29" });
    expect(cal.this_month).toEqual({ from: "2026-12-01", to: "2026-12-06" });
    expect(cal.last_month).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("handles a Monday: this week is one day, last week ended yesterday", () => {
    const cal = calendarFromDay("2026-12-07");
    expect(cal.weekday).toBe("Monday");
    expect(cal.this_week).toEqual({ from: "2026-12-07", to: "2026-12-07" });
    expect(cal.last_week).toEqual({ from: "2026-11-30", to: "2026-12-06" });
  });

  it("handles the 1st of a month and a short February", () => {
    expect(calendarFromDay("2026-03-01").last_month).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(calendarFromDay("2028-03-01").last_month).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(calendarFromDay("2026-03-01").this_month).toEqual({ from: "2026-03-01", to: "2026-03-01" });
  });

  it("rolls over the year: January looks back to December, and last week can span New Year", () => {
    const cal = calendarFromDay("2027-01-05");
    expect(cal.weekday).toBe("Tuesday");
    expect(cal.last_month).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(cal.this_week).toEqual({ from: "2027-01-04", to: "2027-01-05" });
    expect(cal.last_week).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    expect(cal.yesterday.from).toBe("2027-01-04");
    expect(calendarFromDay("2027-01-01").day_before_yesterday.from).toBe("2026-12-30");
  });

  it("uses the shop day in Asia/Kolkata around midnight", () => {
    // 18:29 UTC is 23:59 IST on Dec 6. 18:30 UTC is 00:00 IST on Dec 7.
    expect(shopCalendar(new Date("2026-12-06T18:29:00Z")).today).toBe("2026-12-06");
    expect(shopCalendar(new Date("2026-12-06T18:30:00Z")).today).toBe("2026-12-07");
    expect(shopCalendar(new Date("2026-12-06T18:30:00Z")).weekday).toBe("Monday");
  });

  it("prompt block lists every range and the rule", () => {
    const block = calendarPromptBlock(calendarFromDay("2026-12-06"));
    expect(block).toContain("Today is Sunday 2026-12-06");
    expect(block).toContain("Weeks start on Monday");
    expect(block).toContain("Last week (previous Monday to Sunday): from 2026-11-23 to 2026-11-29 (Nov 23 - Nov 29)");
    expect(block).toContain("Last month (full previous calendar month): from 2026-11-01 to 2026-11-30");
    expect(block).toContain("This week (Monday to today): from 2026-11-30 to 2026-12-06");
    expect(block).toContain("This month (1st to today): from 2026-12-01 to 2026-12-06");
    expect(block).toContain("Yesterday: from 2026-12-05");
    expect(block).toContain("Day before yesterday: from 2026-12-04");
    expect(block).toContain("Never use 7d or 30d");
  });
});

describe("detectCalendarPeriod", () => {
  const cases: Array<[string, string | null]> = [
    ["sales last week", "last_week"],
    ["pichle hafte ki bikri", "last_week"],
    ["ಕಳೆದ ವಾರ ಮಾರಾಟ", "last_week"],
    ["pichle mahine ki bikri", "last_month"],
    ["கடந்த மாதம் விற்பனை", "last_month"],
    ["గత నెల అమ్మకాలు", "last_month"],
    ["profit this month", "this_month"],
    ["parso ki bikri", "day_before_yesterday"],
    ["sales last week 7 din", null],
    ["sales today", null],
    ["sales 7 din", null],
    ["sales november", null],
  ];
  for (const [text, expected] of cases) {
    it(`${JSON.stringify(text)} -> ${expected}`, () => {
      expect(detectCalendarPeriod(text)).toBe(expected);
    });
  }

  it("reuses the router's OTHERPERIOD detection", () => {
    expect(hasOtherPeriod("sales november")).toBe(true);
    expect(hasOtherPeriod("sales today")).toBe(false);
    expect(routeOwnerQuestion("sales last week").tier).toBe("gemma");
    expect(routeOwnerQuestion("pichle mahine ki bikri").tier).toBe("gemma");
  });
});

describe("correctPeriodCall", () => {
  const cal = calendarFromDay("2026-12-06");
  const call = (name: string, args: Record<string, unknown>) => ({ id: "x", type: "function" as const, function: { name, arguments: JSON.stringify(args) } });

  it("rewrites 7d for last week to the previous Monday to Sunday", () => {
    const fix = correctPeriodCall("sales last week", call("sales_period", { period: "7d" }), cal)!;
    expect(JSON.parse(fix.call.function.arguments)).toMatchObject({ period: "custom", from: "2026-11-23", to: "2026-11-29" });
    expect(fix.label).toBe("Last week (Nov 23 - Nov 29)");
  });

  it("rewrites 30d and a missing period for last month, keeping other args", () => {
    const a = correctPeriodCall("pichle mahine ki bikri", call("margin_report", { period: "30d" }), cal)!;
    expect(JSON.parse(a.call.function.arguments)).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    const b = correctPeriodCall("top customers last month", call("top_customers", { limit: 3 }), cal)!;
    expect(JSON.parse(b.call.function.arguments)).toMatchObject({ limit: 3, from: "2026-11-01", to: "2026-11-30" });
  });

  it("passes through explicit from/to, non-period tools, plain questions and explicit 7 days", () => {
    expect(correctPeriodCall("sales last week", call("sales_period", { period: "custom", from: "2026-11-23", to: "2026-11-29" }), cal)).toBeNull();
    expect(correctPeriodCall("sales last week", call("get_sku", { sku: "A" }), cal)).toBeNull();
    expect(correctPeriodCall("sales today", call("sales_period", { period: "7d" }), cal)).toBeNull();
    expect(correctPeriodCall("last week vs last 7 days", call("sales_period", { period: "7d" }), cal)).toBeNull();
  });

  it("mentionsRange accepts ISO and short-day forms", () => {
    const r = { from: "2026-11-23", to: "2026-11-29" };
    expect(mentionsRange("2026-11-23 to 2026-11-29", r)).toBe(true);
    expect(mentionsRange("Nov 23 - Nov 29: 10 units", r)).toBe(true);
    expect(mentionsRange("23 Nov se 29 Nov", r)).toBe(true);
    expect(mentionsRange("10 units last week", r)).toBe(false);
  });
});

describe("owner assistant loop with a scripted model", () => {
  const ask = (text: string) => runOwnerAssistant(SHOP_ID, [], text, null, { preferred_language: "en" });

  beforeEach(async () => {
    await resetOrders();
    chatCalls = [];
    script = [];
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  it("sends the calendar block in the system prompt on every request", async () => {
    script = [{ text: "hi there" }];
    await ask("sales last week");
    const system = String(chatCalls[0]![0]!.content);
    expect(system).toContain("Shop calendar (Asia/Kolkata)");
    expect(system).toContain("Weeks start on Monday");
    expect(system).toContain(shopCalendar().last_week.from);
  });

  it("corrects a model that uses 7d for last week, and the reply names the range", async () => {
    const cal = shopCalendar();
    script = [{ tool: { name: "sales_period", args: { period: "7d" } } }, { text: "Sales were low." }];
    const out = await ask("sales last week");
    const toolMsg = chatCalls[1]!.find((m) => m.role === "tool")!;
    const content = JSON.parse(String(toolMsg.content)) as { period: { from: string; to: string } };
    expect(content.period.from).toBe(cal.last_week.from);
    expect(content.period.to).toBe(cal.last_week.to);
    expect(out.message).toContain("Last week (");
    expect(out.message).toContain("Sales were low.");
  });

  it("corrects 30d for pichle mahine to the full previous month", async () => {
    const cal = shopCalendar();
    script = [{ tool: { name: "margin_report", args: { period: "30d" } } }, { text: "Munafa kam." }];
    const out = await ask("pichle mahine ka profit");
    const content = JSON.parse(String(chatCalls[1]!.find((m) => m.role === "tool")!.content)) as { period: { from: string; to: string } };
    expect(content.period).toMatchObject({ from: cal.last_month.from, to: cal.last_month.to });
    expect(out.message).toContain("Last month (");
  });

  it("passes a correct from/to through and does not add a second range line when the reply has it", async () => {
    const cal = shopCalendar();
    const { from, to } = cal.last_week;
    script = [{ tool: { name: "sales_period", args: { period: "custom", from, to } } }, { text: `Last week (${from} to ${to}): sales as above.` }];
    const out = await ask("sales last week");
    const content = JSON.parse(String(chatCalls[1]!.find((m) => m.role === "tool")!.content)) as { period: { from: string; to: string } };
    expect(content.period).toMatchObject({ from, to });
    expect(out.message).toBe(`Last week (${from} to ${to}): sales as above.`);
  });

  it("does not touch a plain 7 day question", async () => {
    script = [{ tool: { name: "sales_period", args: { period: "7d" } } }, { text: "ok" }];
    const out = await ask("sales 7 din aur kal");
    expect(out.message).toBe("ok");
  });
});
