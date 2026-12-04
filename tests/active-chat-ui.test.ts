import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(process.cwd());

describe("Active Catalogue / Counter message interface", () => {
  it("Owner Catalogue AI exposes New chat + active column + thread chips", () => {
    const panels = readFileSync(join(root, "app/owner/panels.tsx"), "utf8");
    expect(panels).toMatch(/od-assistant-new-chat/);
    expect(panels).toMatch(/onNewChat/);
    expect(panels).toMatch(/od-assistant-column/);
    expect(panels).toMatch(/od-assistant-composer-dock/);
    expect(panels).toMatch(/od-assistant-avatar/);
    expect(panels).toMatch(/suggestionChips\("thread"\)/);
    expect(panels).toMatch(/Reply to Owner AI/);
  });

  it("Owner page wires New chat to clear assistant state", () => {
    const page = readFileSync(join(root, "app/owner/page.tsx"), "utf8");
    expect(page).toMatch(/onNewChat=/);
    expect(page).toMatch(/setAssistantTurns\(\[\]\)/);
  });

  it("Counter active chat has New chat, centered column, floating composer dock", () => {
    const page = readFileSync(join(root, "app/page.tsx"), "utf8");
    expect(page).toMatch(/bk-chat-new-chat/);
    expect(page).toMatch(/bk-catalogue-column/);
    expect(page).toMatch(/bk-composer-dock/);
    expect(page).toMatch(/Quick staples/);
    expect(page).toMatch(/Hold bill/);
    expect(page).toMatch(/Pay \/ UPI/);
    expect(page).toMatch(/bk-font-scale/);
    expect(page).not.toMatch(/CommandPalette/);
  });

  it("shared chat type scale tokens exist for responsive typography", () => {
    const tokens = readFileSync(join(root, "app/clean-desk-tokens.css"), "utf8");
    expect(tokens).toMatch(/--bk-chat-body:\s*clamp\(/);
    expect(tokens).toMatch(/--bk-chat-composer:\s*clamp\(/);
    expect(tokens).toMatch(/--bk-chat-chip:\s*clamp\(/);
    expect(tokens).toMatch(/--bk-chat-title:\s*clamp\(0\.98rem/);
    expect(tokens).toMatch(/--bk-chat-column/);
    expect(tokens).toMatch(/--bk-font-scale/);
  });

  it("Counter Thread places suggestion chips under assistant replies", () => {
    const thread = readFileSync(join(root, "app/components/Thread.tsx"), "utf8");
    expect(thread).toMatch(/bk-assistant-row/);
    expect(thread).toMatch(/bk-assistant-avatar/);
    expect(thread).toMatch(/bk-sku-picks-inline/);
  });
});
