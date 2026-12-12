import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_OWNER_MODE,
  OWNER_MODE_STORAGE_KEY,
  modeForKey,
  parseOwnerMode,
  readStoredMode,
  resolveOwnerMode,
  searchWithMode,
  storeMode,
} from "../lib/owner-mode";
import { INTERNAL_TOOL_GROUPING, OWNER_TOOL_GROUPS, toolGroupFor } from "../lib/owner-ai-tools-catalogue";
import {
  MAX_STORED_CHATS,
  chatStorageKey,
  clearAllOwnerChats,
  parseChats,
  removeChat,
  stripCardActions,
  titleFromTurns,
  upsertChat,
  type StoredTurn,
} from "../lib/owner-ai-chats";
import { OWNER_SKU_TOOLS } from "../lib/owner-assistant";
import { OWNER_SALES_TOOLS } from "../lib/owner-assistant-sales";
import { OWNER_REPORT_TOOLS } from "../lib/owner-assistant-reports";
import { OWNER_ACTION_TOOLS } from "../lib/owner-assistant-actions";
import { OWNER_EXPORT_TOOLS } from "../lib/owner-assistant-exports";
import { OWNER_VENDOR_PAYABLES_TOOLS } from "../lib/owner-assistant-vendor-payables";
import { OWNER_EXPENSE_TOOLS } from "../lib/owner-assistant-expenses";
import { OWNER_COUNTER_PURCHASE_TOOLS } from "../lib/owner-assistant-counter-purchase";
import { OWNER_COUNTER_ORDER_TOOLS } from "../lib/owner-assistant-counter-order";
import { OWNER_PRICING_TOOLS } from "../lib/owner-assistant-pricing";
import { OWNER_BRIEF_TOOLS } from "../lib/owner-assistant-brief";

function fakeStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

describe("owner mode toggle logic", () => {
  it("defaults to Normal and accepts only the two modes", () => {
    expect(DEFAULT_OWNER_MODE).toBe("normal");
    expect(parseOwnerMode("chat")).toBe("chat");
    expect(parseOwnerMode("normal")).toBe("normal");
    expect(parseOwnerMode("dark")).toBeNull();
    expect(resolveOwnerMode({})).toBe("normal");
  });

  it("lets the URL param win over the stored choice", () => {
    expect(resolveOwnerMode({ param: "chat", stored: "normal" })).toBe("chat");
    expect(resolveOwnerMode({ param: "normal", stored: "chat" })).toBe("normal");
    expect(resolveOwnerMode({ param: "bogus", stored: "chat" })).toBe("chat");
    expect(resolveOwnerMode({ param: null, stored: "junk" })).toBe("normal");
  });

  it("switches with arrow keys, wraps, and ignores other keys", () => {
    expect(modeForKey("normal", "ArrowRight")).toBe("chat");
    expect(modeForKey("chat", "ArrowRight")).toBe("normal");
    expect(modeForKey("normal", "ArrowLeft")).toBe("chat");
    expect(modeForKey("chat", "ArrowLeft")).toBe("normal");
    expect(modeForKey("chat", "Home")).toBe("normal");
    expect(modeForKey("normal", "End")).toBe("chat");
    expect(modeForKey("normal", "Tab")).toBeNull();
    expect(modeForKey("normal", "Enter")).toBeNull();
  });

  it("keeps other URL params and drops mode for the default", () => {
    expect(searchWithMode("", "chat")).toBe("?mode=chat");
    expect(searchWithMode("?a=1", "chat")).toBe("?a=1&mode=chat");
    expect(searchWithMode("?a=1&mode=chat", "normal")).toBe("?a=1");
    expect(searchWithMode("?mode=chat", "normal")).toBe("");
  });

  it("persists to storage and survives broken storage", () => {
    const storage = fakeStorage();
    storeMode(storage, "chat");
    expect(storage.data[OWNER_MODE_STORAGE_KEY]).toBe("chat");
    expect(readStoredMode(storage)).toBe("chat");
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readStoredMode(broken)).toBeNull();
    expect(() => storeMode(broken, "chat")).not.toThrow();
    expect(readStoredMode(null)).toBeNull();
  });
});

describe("Owner AI tools panel catalogue", () => {
  const registry = [
    ...OWNER_SKU_TOOLS,
    ...OWNER_SALES_TOOLS,
    ...OWNER_REPORT_TOOLS,
    ...OWNER_ACTION_TOOLS,
    ...OWNER_VENDOR_PAYABLES_TOOLS,
    ...OWNER_EXPENSE_TOOLS,
    ...OWNER_COUNTER_PURCHASE_TOOLS,
    ...OWNER_COUNTER_ORDER_TOOLS,
    ...OWNER_PRICING_TOOLS,
    ...OWNER_BRIEF_TOOLS,
    ...OWNER_EXPORT_TOOLS,
  ].map((tool) => tool.function.name);

  it("lists every registry tool in a group or deliberately groups it", () => {
    const missing = registry.filter((name) => !toolGroupFor(name) && !(name in INTERNAL_TOOL_GROUPING));
    expect(missing).toEqual([]);
  });

  it("names no tool that does not exist and no tool twice", () => {
    const listed = OWNER_TOOL_GROUPS.flatMap((group) => group.tools);
    expect(listed.filter((name) => !registry.includes(name))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it("has the seven groups, each with a description and an example prompt", () => {
    expect(OWNER_TOOL_GROUPS.map((group) => group.label)).toEqual([
      "Reports", "Stock", "Udhaar", "Payables", "Expenses", "Pricing", "Daily brief",
    ]);
    for (const group of OWNER_TOOL_GROUPS) {
      expect(group.description.length).toBeGreaterThan(10);
      expect(group.example.trim().length).toBeGreaterThan(5);
    }
  });
});

describe("saved chats privacy and stale cards", () => {
  it("clears every owner chat key on sign-out and leaves other keys", () => {
    const data = new Map<string, string>([
      [chatStorageKey("shop-a"), "[]"],
      [chatStorageKey("shop-b"), "[]"],
      ["baatkhata.owner-mode", "chat"],
    ]);
    const storage = {
      get length() { return data.size; },
      key: (i: number) => [...data.keys()][i] ?? null,
      removeItem: (k: string) => void data.delete(k),
    };
    clearAllOwnerChats(storage);
    expect([...data.keys()]).toEqual(["baatkhata.owner-mode"]);
  });

  it("saves cards without their action buttons", () => {
    const card = { kind: "reorder_priorities", title: "T", rows: [{ sku: "A", name: "A", actions: [{ label: "Restock", action: { id: "x" } }] }] };
    const saved = upsertChat([], "c", [{ id: "a", role: "assistant", content: "hi", cards: [card] }], 1);
    const rows = (saved[0]!.turns[0]!.cards![0] as { rows: Array<{ sku: string; actions: unknown[] }> }).rows;
    expect(rows[0]!.sku).toBe("A");
    expect(rows[0]!.actions).toEqual([]);
    expect(stripCardActions(undefined)).toBeUndefined();
  });
});

describe("recent Owner AI chats (browser storage)", () => {
  const turn = (id: string, role: "user" | "assistant", content: string): StoredTurn => ({ id, role, content });

  it("titles a chat from the first user message, truncated", () => {
    expect(titleFromTurns([turn("a", "assistant", "hi"), turn("u", "user", "what's low?")])).toBe("what's low?");
    expect(titleFromTurns([])).toBe("New chat");
    const long = titleFromTurns([turn("u", "user", "x".repeat(200))]);
    expect(long.length).toBeLessThanOrEqual(48);
    expect(long.endsWith("…")).toBe(true);
  });

  it("upserts newest first, replaces by id, skips empty chats, and caps the list", () => {
    let chats = upsertChat([], "c1", [turn("u1", "user", "first")], 1);
    chats = upsertChat(chats, "c2", [turn("u2", "user", "second")], 2);
    expect(chats.map((chat) => chat.id)).toEqual(["c2", "c1"]);
    chats = upsertChat(chats, "c1", [turn("u1", "user", "first"), turn("a1", "assistant", "ok")], 3);
    expect(chats.map((chat) => chat.id)).toEqual(["c1", "c2"]);
    expect(chats[0].turns).toHaveLength(2);
    expect(upsertChat(chats, "c3", [], 4)).toHaveLength(2);
    let many = chats;
    for (let i = 0; i < MAX_STORED_CHATS + 5; i += 1) many = upsertChat(many, `n${i}`, [turn("u", "user", `q${i}`)], 10 + i);
    expect(many).toHaveLength(MAX_STORED_CHATS);
  });

  it("deletes, and round-trips through JSON while dropping bad rows", () => {
    const chats = upsertChat(upsertChat([], "c1", [turn("u", "user", "a")], 1), "c2", [turn("u", "user", "b")], 2);
    expect(removeChat(chats, "c1").map((chat) => chat.id)).toEqual(["c2"]);
    expect(parseChats(JSON.stringify(chats))).toEqual(chats);
    expect(parseChats("not json")).toEqual([]);
    expect(parseChats(null)).toEqual([]);
    expect(parseChats(JSON.stringify([{ id: "x", turns: [{ nope: 1 }] }, 5, { id: "y" }]))).toEqual([]);
    expect(chatStorageKey("shop-1")).toBe("baatkhata.owner-ai.chats.shop-1");
  });
});

describe("owner desk wiring for Normal | Chat", () => {
  const page = readFileSync("app/owner/page.tsx", "utf8");
  const chat = readFileSync("app/owner/ChatMode.tsx", "utf8");
  const css = readFileSync("app/owner/owner.css", "utf8");

  it("reads the URL param and stored mode on load and writes both on change", () => {
    expect(page).toMatch(/resolveOwnerMode\(\{[\s\S]*?OWNER_MODE_PARAM[\s\S]*?readStoredMode/);
    expect(page).toMatch(/storeMode\(window\.localStorage, next\)/);
    expect(page).toMatch(/history\.replaceState/);
  });

  it("renders the assistant panel only in Chat mode", () => {
    expect(page.match(/<CatalogueAssistantPanel/g)?.length).toBe(1);
    expect(page).toMatch(/\{\.\.\.assistantPanelProps\}/);
  });

  it("renders a radiogroup toggle with roving tabindex and the chat sidebar items", () => {
    expect(chat).toMatch(/role="radiogroup"/);
    expect(chat).toMatch(/tabIndex=\{state\.tabIndex\}/);
    for (const label of ["New chat", "Tools", "Context", "Scheduled", "Recent chats"]) expect(chat).toContain(label);
    expect(chat).toMatch(/od-chat-skeleton/);
  });

  it("styles a raised selected segment with visible focus", () => {
    expect(css).toMatch(/\.od-mode-segment\[data-selected="true"\][\s\S]*?box-shadow/);
    expect(css).toMatch(/\.od-mode-segment:focus-visible/);
    expect(css).toMatch(/var\(--od-rail-bg\)|var\(--od-surface-container\)/);
  });
});
