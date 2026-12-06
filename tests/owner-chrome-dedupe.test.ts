import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatSidebarNav } from "../app/owner/ChatMode";

const read = (file: string) => readFileSync(path.join(__dirname, "..", file), "utf8");

describe("owner chat mode chrome", () => {
  it("the sidebar search row is not caught by a broad solid-button rule", () => {
    const css = read("app/owner/owner.css");
    expect(css.split("\n").find((line) => line.includes("button:not([data-slot])") && line.includes(":not(.od-nav-search)"))).toBeUndefined();
    const system = css.slice(css.indexOf("/* Owner button system"), css.indexOf(".owner-desk .od-kpi-button {"));
    expect(system).not.toContain("od-nav-search-tab");
    expect(system).toContain("button.od-btn-primary");
    expect(system).toContain("button.od-btn-danger");
  });

  it("the expanded sidebar is at least 25vw on laptop and wider", () => {
    const css = read("app/owner/owner.css");
    expect(css).toMatch(/@media \(min-width: 1024px\) \{\s*\.owner-desk \.od-desk-layout:not\(\.od-nav-hidden\) \{\s*--od-nav-width: var\(--od-nav-user, min\(25vw, 480px\)\);/);
  });

  it("the search row is transparent with a quiet kbd hint", () => {
    const css = read("app/owner/owner.css");
    const block = css.slice(css.indexOf(".owner-desk .od-nav-search-tab {"));
    const rule = block.slice(0, block.indexOf("}"));
    expect(rule).toMatch(/background:\s*transparent/);
    expect(css).toMatch(/\.od-nav-search-tab \.bk-cmdk-kbd \{[^}]*background:\s*transparent/);
  });

  it("Chat mode drops the in-panel New chat and keeps the sidebar one; Normal keeps the panel one", () => {
    const page = read("app/owner/page.tsx");
    expect(page).toContain("<CatalogueAssistantPanel {...assistantPanelProps} onNewChat={undefined} />");
    expect(page).toContain("<CatalogueAssistantPanel {...assistantPanelProps} />");
    const panels = read("app/owner/panels.tsx");
    expect(panels).toMatch(/\{onNewChat \? \(\s*<div className="od-assistant-context">/);
    const html = renderToStaticMarkup(
      createElement(ChatSidebarNav, {
        view: "chat", busy: false, chats: [], chatsLoaded: true, activeChatId: null, canNewChat: true,
        onView: () => undefined, onNewChat: () => undefined, onOpenChat: () => undefined, onDeleteChat: () => undefined,
      } as never),
    );
    expect(html.match(/New chat/g)).toHaveLength(1);
  });
});
