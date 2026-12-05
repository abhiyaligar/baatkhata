import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ModeToggle, ToolsPanel } from "../app/owner/ChatMode";
import { OWNER_AI_DEFAULT_FAVORITES, HERO_CHIP_LIMIT, THREAD_CHIP_LIMIT, visibleFavorites } from "../lib/owner-ai-favorites";
import { OWNER_TOOL_GROUPS } from "../lib/owner-ai-tools-catalogue";
import { modeSegmentState } from "../lib/owner-mode";

const ALL_IDS = OWNER_AI_DEFAULT_FAVORITES.map((fav) => fav.id);

describe("Normal | Chat toggle state", () => {
  it("marks exactly one segment selected and makes only it a tab stop", () => {
    expect(modeSegmentState("chat", "chat")).toEqual({ selected: true, tabIndex: 0, dataSelected: "true" });
    expect(modeSegmentState("chat", "normal")).toEqual({ selected: false, tabIndex: -1, dataSelected: "false" });
    expect(modeSegmentState("normal", "normal").dataSelected).toBe("true");
  });

  it("renders one selected radio and a roving tab stop", () => {
    const html = renderToStaticMarkup(createElement(ModeToggle, { mode: "chat", onChange: () => undefined }));
    expect(html).toContain('role="radiogroup"');
    expect(html.match(/data-selected="true"/g)).toHaveLength(1);
    expect(html.match(/data-selected="false"/g)).toHaveLength(1);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html).toMatch(/data-selected="true"[^>]*>Chat</);
  });

  it("has the compact variant for the collapsed rail", () => {
    const html = renderToStaticMarkup(createElement(ModeToggle, { mode: "normal", onChange: () => undefined, compact: true }));
    expect(html).toContain("is-compact");
  });
});

describe("empty-state chip limit", () => {
  it("shows the curated six when nothing is customised, with the rest behind More", () => {
    const { chips, hiddenCount } = visibleFavorites(OWNER_AI_DEFAULT_FAVORITES, ALL_IDS, false);
    expect(chips).toHaveLength(6);
    expect(hiddenCount).toBe(OWNER_AI_DEFAULT_FAVORITES.length - 6);
    expect(chips.map((fav) => fav.id)).toContain("whats-low");
  });

  it("shows the owner's pinned set when it is small", () => {
    const { chips, hiddenCount } = visibleFavorites(OWNER_AI_DEFAULT_FAVORITES, ["payables", "clearance"], false);
    expect(chips.map((fav) => fav.id)).toEqual(["payables", "clearance"]);
    expect(hiddenCount).toBe(OWNER_AI_DEFAULT_FAVORITES.length - 2);
  });

  it("caps a large customised set", () => {
    const ids = ALL_IDS.slice(0, ALL_IDS.length - 1);
    expect(visibleFavorites(OWNER_AI_DEFAULT_FAVORITES, ids, false).chips).toHaveLength(HERO_CHIP_LIMIT);
  });

  it("falls back to the defaults when nothing is pinned", () => {
    expect(visibleFavorites(OWNER_AI_DEFAULT_FAVORITES, [], false).chips).toHaveLength(6);
  });

  it("shows everything when expanded, and limits thread chips", () => {
    const open = visibleFavorites(OWNER_AI_DEFAULT_FAVORITES, ALL_IDS, true);
    expect(open.chips).toHaveLength(OWNER_AI_DEFAULT_FAVORITES.length);
    expect(open.hiddenCount).toBe(0);
    expect(visibleFavorites(OWNER_AI_DEFAULT_FAVORITES, ALL_IDS, false, THREAD_CHIP_LIMIT).chips).toHaveLength(THREAD_CHIP_LIMIT);
  });
});

function collectButtons(node: ReactNode, out: ReactElement<Record<string, unknown>>[] = []): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) node.forEach((child) => collectButtons(child, out));
  else if (isValidElement(node)) {
    const element = node as ReactElement<Record<string, unknown>>;
    if (element.type === "button") out.push(element);
    collectButtons(element.props.children as ReactNode, out);
  }
  return out;
}

describe("Tools panel", () => {
  it("each Try button starts a chat with its group's example prompt", () => {
    const onStart = vi.fn();
    const tree = ToolsPanel({ busy: false, onStart });
    const buttons = collectButtons(tree);
    expect(buttons).toHaveLength(OWNER_TOOL_GROUPS.length);
    buttons.forEach((button, index) => {
      expect(button.props.disabled).toBe(false);
      (button.props.onClick as () => void)();
      expect(onStart).toHaveBeenLastCalledWith(OWNER_TOOL_GROUPS[index]!.example);
    });
    expect(onStart).toHaveBeenCalledTimes(OWNER_TOOL_GROUPS.length);
  });

  it("disables the examples while Owner AI is busy", () => {
    const buttons = collectButtons(ToolsPanel({ busy: true, onStart: () => undefined }));
    expect(buttons.every((button) => button.props.disabled === true)).toBe(true);
  });
});

describe("icons are SVG, not text glyphs", () => {
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return name === "node_modules" ? [] : sources(full);
      return /\.tsx$/.test(name) ? [full] : [];
    });
  }

  it("no ★ ☆ ✦ ◈ ▤ ↗ ↑ ↻ ✕ glyphs in app components", () => {
    const bad: string[] = [];
    for (const file of sources(path.join(__dirname, "..", "app"))) {
      const text = readFileSync(file, "utf8").replace(/<kbd[^>]*>[^<]*<\/kbd>/g, "");
      if (/[★☆✦◈▤↗↑↻✕]/.test(text)) bad.push(path.relative(path.join(__dirname, ".."), file));
    }
    expect(bad).toEqual([]);
  });
});
