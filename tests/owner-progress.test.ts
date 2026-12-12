import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());

let ownerSession = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  hasValidOwnerSession: () => ownerSession,
}));

type Reply = { toolCalls: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>; content: string };
let script: Array<Reply | Error> = [];
let modelsUsed: string[] = [];

vi.mock("../lib/sie", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    async chat(body: { model: string }) {
      modelsUsed.push(body.model);
      const next = script.shift();
      if (!next) throw new Error("no scripted reply");
      if (next instanceof Error) throw next;
      return {
        content: next.content,
        finishReason: "stop",
        toolCalls: next.toolCalls,
        message: { role: "assistant", content: next.content || null, ...(next.toolCalls.length ? { tool_calls: next.toolCalls } : {}) },
        raw: {},
      };
    },
  };
});

import { chatFallbacks, models } from "../lib/config/models";
import { takeSseEvents } from "../lib/inbound-stream";
import { OWNER_ACTION_TOOLS } from "../lib/owner-assistant-actions";
import { OWNER_ORDER_TOOLS } from "../lib/owner-assistant-orders";
import { OWNER_BRIEF_TOOLS } from "../lib/owner-assistant-brief";
import { OWNER_EXPORT_TOOLS } from "../lib/owner-assistant-exports";
import { OWNER_PRICING_TOOLS } from "../lib/owner-assistant-pricing";
import { OWNER_REPORT_TOOLS } from "../lib/owner-assistant-reports";
import { OWNER_SALES_TOOLS } from "../lib/owner-assistant-sales";
import { OWNER_VENDOR_PAYABLES_TOOLS } from "../lib/owner-assistant-vendor-payables";
import { OWNER_EXPENSE_TOOLS } from "../lib/owner-assistant-expenses";
import { OWNER_COUNTER_PURCHASE_TOOLS } from "../lib/owner-assistant-counter-purchase";
import { OWNER_COUNTER_ORDER_TOOLS } from "../lib/owner-assistant-counter-order";
import { OWNER_SKU_TOOLS } from "../lib/owner-assistant";
import { composerState, SLOW_AFTER_MS } from "../lib/owner-ai-composer";
import {
  GENERIC_TOOL_PHRASE,
  OWNER_TOOL_PHRASES,
  ownerFallbackStatus,
  ownerThinkingStatus,
  ownerToolPhrase,
  ownerToolStatus,
} from "../lib/owner-progress";
import { SieRequestError } from "../lib/sie";
import { SHOP_ID, resetOrders } from "./helpers/transcript";

const ROOT = path.join(__dirname, "..");
const allTools = [
  ...OWNER_SKU_TOOLS, ...OWNER_SALES_TOOLS, ...OWNER_REPORT_TOOLS, ...OWNER_ACTION_TOOLS, ...OWNER_ORDER_TOOLS,
  ...OWNER_VENDOR_PAYABLES_TOOLS, ...OWNER_EXPENSE_TOOLS, ...OWNER_COUNTER_PURCHASE_TOOLS, ...OWNER_COUNTER_ORDER_TOOLS, ...OWNER_PRICING_TOOLS, ...OWNER_BRIEF_TOOLS, ...OWNER_EXPORT_TOOLS,
].map((tool) => tool.function.name);

const toolCall = (name: string, args = "{}") => ({
  toolCalls: [{ id: `call-${name}`, type: "function" as const, function: { name, arguments: args } }],
  content: "",
});
const answer = (content: string): Reply => ({ toolCalls: [], content });

type Sse = { event: string; data: Record<string, unknown> };
async function callRoute(init: { json?: Record<string, unknown>; headers?: Record<string, string>; url?: string }) {
  const { POST } = await import("../app/api/owner/assistant/route");
  const request = new Request(init.url ?? "http://localhost/api/owner/assistant", {
    method: "POST",
    body: JSON.stringify(init.json ?? { shop_id: SHOP_ID, text: "hello there" }),
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
  return POST(request);
}
async function events(response: Response): Promise<Sse[]> {
  return takeSseEvents(await response.text()).events.map((e) => ({ event: e.event, data: JSON.parse(e.data) }));
}
const statuses = (list: Sse[]) => list.filter((e) => e.event === "status").map((e) => e.data as { text: string; model: string; stage: string });

beforeEach(async () => {
  await resetOrders();
  ownerSession = true;
  script = [];
  modelsUsed = [];
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

describe("licence", () => {
  it("has an MIT LICENSE file and package.json license", () => {
    expect(existsSync(path.join(ROOT, "LICENSE"))).toBe(true);
    const text = readFileSync(path.join(ROOT, "LICENSE"), "utf8");
    expect(text.startsWith("MIT License")).toBe(true);
    expect(text).toContain("Copyright (c) 2026");
    expect(JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).license).toBe("MIT");
  });
});

describe("owner tool phrase table", () => {
  it("gives every owner tool a phrase, and the generic phrase for unknown tools", () => {
    for (const name of allTools) {
      expect(ownerToolPhrase(name).endsWith("…")).toBe(true);
      expect(ownerToolStatus(name).text.startsWith("SIE · Google Gemma is ")).toBe(true);
    }
    expect(ownerToolPhrase("not_a_tool")).toBe(GENERIC_TOOL_PHRASE);
    expect(ownerToolStatus("not_a_tool").text).toBe("SIE · Google Gemma is using tools…");
  });
  it("has no entry for a tool that does not exist", () => {
    for (const name of Object.keys(OWNER_TOOL_PHRASES)) {
      expect([...allTools, "confirm_pending_action"]).toContain(name);
    }
  });
  it("uses plain phrases for the main tool families", () => {
    expect(ownerToolStatus("daily_sales").text).toBe("SIE · Google Gemma is checking sales…");
    expect(ownerToolStatus("search_products").text).toBe("SIE · Google Gemma is looking up products…");
    expect(ownerToolStatus("udhaar_balances").text).toBe("SIE · Google Gemma is checking udhaar…");
    expect(ownerToolStatus("vendor_dues").text).toBe("SIE · Google Gemma is reading vendor dues…");
    expect(ownerToolStatus("export_data").text).toBe("SIE · Google Gemma is preparing an export…");
    expect(ownerFallbackStatus().text).toBe("SIE · Alibaba Qwen is thinking…");
    expect(ownerThinkingStatus().stage).toBe("thinking");
  });
});

describe("owner assistant stream", () => {
  it("emits thinking, tool labels, thinking, then the result", async () => {
    script = [toolCall("daily_sales", '{"secret":"customer 9876543210"}'), answer("Sales were fine.")];
    const response = await callRoute({ json: { shop_id: SHOP_ID, text: "write a sales summary for me please", stream: 1 } });
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const list = await events(response);
    expect(list.map((e) => e.event)).toEqual(["status", "status", "status", "result"]);
    expect(statuses(list).map((s) => s.stage)).toEqual(["thinking", "tools", "thinking"]);
    expect(statuses(list)[1]!.text).toBe("SIE · Google Gemma is checking sales…");
    expect(JSON.stringify(list.filter((e) => e.event === "status"))).not.toContain("9876543210");
    expect(list.at(-1)!.data.message).toBe("Sales were fine.");
    expect(list.at(-1)!.data.model).toBe(models.chat);
  });

  it("switches label when the fallback model serves", async () => {
    script = [new SieRequestError("down", 503), answer("Fallback answer.")];
    const list = await events(await callRoute({ headers: { accept: "text/event-stream" }, json: { shop_id: SHOP_ID, text: "hello there my friend" } }));
    expect(statuses(list).map((s) => s.stage)).toEqual(["thinking", "fallback"]);
    expect(statuses(list)[1]!.text).toBe("SIE · Alibaba Qwen is thinking…");
    expect(modelsUsed).toEqual([models.chat, chatFallbacks[0]]);
    expect(list.at(-1)!.data.model).toBe(chatFallbacks[0]);
  });

  it("answers the instant tier-1 path with no thinking status", async () => {
    const list = await events(await callRoute({ json: { shop_id: SHOP_ID, text: "sales", stream: 1 } }));
    expect(statuses(list)).toEqual([]);
    expect(list.map((e) => e.event)).toEqual(["result"]);
    expect(list[0]!.data.instant).toBe(true);
    expect(modelsUsed).toEqual([]);
  });

  it("keeps the plain JSON response without the stream flag", async () => {
    script = [answer("Plain answer.")];
    const response = await callRoute({});
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.message).toBe("Plain answer.");
  });

  it("streams on ?stream=1", async () => {
    script = [answer("ok")];
    const response = await callRoute({ url: "http://localhost/api/owner/assistant?stream=1" });
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    await response.text();
  });

  it("refuses without an owner session, stream or not", async () => {
    ownerSession = false;
    expect((await callRoute({ json: { shop_id: SHOP_ID, text: "hi", stream: 1 } })).status).toBe(401);
    expect((await callRoute({ headers: { accept: "text/event-stream" } })).status).toBe(401);
  });

  it("sends a bad request as JSON before any stream starts", async () => {
    const response = await callRoute({ json: { text: "hi", stream: 1 } });
    expect(response.status).toBe(400);
  });
});

describe("owner composer live label", () => {
  const live = { text: "SIE · Google Gemma is checking sales…", model: models.chat, stage: "tools" };
  it("shows the live label while busy", () => {
    expect(composerState({ busy: true, busyForMs: 2000, hasContent: true, live }).status).toBe(live.text);
    expect(composerState({ busy: true, busyForMs: 2000, hasContent: true, live }).canSend).toBe(false);
  });
  it("keeps a running tool label past 15 seconds, and names the model in the cold-start hint", () => {
    expect(composerState({ busy: true, busyForMs: SLOW_AFTER_MS + 1, hasContent: true, live }).status).toBe(live.text);
    const thinking = { text: "SIE · Alibaba Qwen is thinking…", model: chatFallbacks[0]!, stage: "fallback" };
    expect(composerState({ busy: true, busyForMs: SLOW_AFTER_MS, hasContent: true, live: thinking }).status).toContain("SIE · Alibaba Qwen is waking up");
  });
  it("is idle with no status when not busy", () => {
    expect(composerState({ busy: false, busyForMs: 0, hasContent: true, live })).toEqual({ canSend: true, status: null });
  });
});
