import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OWNER_CHAT_VIEWS } from "../lib/owner-mode";
import { sectionsForView } from "../lib/owner-lazy-sections";

const page = readFileSync("app/owner/page.tsx", "utf8");
const chat = readFileSync("app/owner/ChatMode.tsx", "utf8");
const panel = readFileSync("app/owner/ConnectorsPanel.tsx", "utf8");
const css = readFileSync("app/owner/owner.css", "utf8");

describe("Chat mode view selection", () => {
  const menuViews = [...chat.matchAll(/\{ view: "(\w+)", label:/g)].map((m) => m[1]);

  it("the sidebar offers Tools, Context, Scheduled and Connectors, all known views", () => {
    expect(menuViews).toEqual(["tools", "context", "scheduled", "connectors"]);
    for (const view of menuViews) expect(OWNER_CHAT_VIEWS).toContain(view);
  });

  it("each sidebar view has its own render branch in the desk", () => {
    for (const view of menuViews) expect(page).toContain(`chatView === "${view}"`);
  });

  it("picking a view sets chatView directly and new/open chat and the catalogue jump reset it to chat", () => {
    expect(page).toMatch(/onView=\{\(view\) => \{\s*setChatView\(view\);/);
    expect(page.match(/setChatView\("chat"\)/g)).toHaveLength(3);
    expect(page).toMatch(/function newOwnerChat\(\)[\s\S]*?setChatView\("chat"\)/);
    expect(page).toMatch(/function openOwnerChat\([\s\S]*?setChatView\("chat"\)/);
  });

  it("the sidebar buttons call onView with their own view", () => {
    expect(chat).toMatch(/onClick=\{\(\) => onView\(item\.view\)\}/);
  });

  it("lazy loading never blocks a view: Tools, Scheduled and Connectors need no section, Context loads its three", () => {
    const at = (chatView: string) => sectionsForView({ mode: "chat", tab: "overview", chatView: chatView as never, searchOpen: false });
    expect(at("tools")).toEqual([]);
    expect(at("scheduled")).toEqual([]);
    expect(at("connectors")).toEqual([]);
    expect([...at("context")].sort()).toEqual(["analytics", "channels", "vendors"]);
  });
});

describe("Tools and Connectors render as lists", () => {
  it("uses list rows, not card grids", () => {
    expect(page + chat + panel).not.toMatch(/od-conn-grid|od-conn-card|od-chat-tool-card/);
    expect(css).not.toMatch(/od-conn-grid|od-conn-card|od-chat-tool-card/);
    expect(chat).toContain("od-chat-tool-row");
    expect(panel).toContain("od-conn-row-item");
    const rules = css.slice(css.indexOf(".od-chat-tool-list,"));
    const listRule = rules.slice(0, rules.indexOf("}"));
    expect(listRule).not.toMatch(/grid/);
  });

  it("shows each connector summary once", () => {
    expect(panel).not.toMatch(/\{card\.note && !soon \?/);
    expect(panel).toContain('["excel", "tally", "khatabook"].includes(card.action)');
  });
});
