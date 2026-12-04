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
    expect(panels).not.toMatch(/od-assistant-context-pill/);
    expect(panels).not.toMatch(/Hinglish \/ Kannada \+ Photo/);
    expect(panels).toMatch(/aria-label="Voice note"/);
    expect(panels).toMatch(/aria-label="Photo"/);
    expect(panels).toMatch(/aria-label="Refresh"/);
    expect(panels).toMatch(/od-composer-icon/);
    expect(panels).toMatch(/od-composer-shelf/);
    expect(panels).toMatch(/onRefresh/);
    expect(panels).toMatch(/onCheckShelf/);
  });

  it("Owner page hides catalogue hero and wires composer desk actions", () => {
    const page = readFileSync(join(root, "app/owner/page.tsx"), "utf8");
    expect(page).toMatch(/onNewChat=/);
    expect(page).toMatch(/setAssistantTurns\(\[\]\)/);
    expect(page).toMatch(/tab !== "catalogue"/);
    expect(page).toMatch(/onRefresh=\{\(\) => void load\(\)\}/);
    expect(page).toMatch(/onCheckShelf=\{\(\) => void checkShelf\(\)\}/);
    expect(page).toMatch(/od-catalogue-focus/);
    expect(page).toMatch(/data-catalogue-open/);
  });

  it("Counter active chat has New chat, centered column, floating composer dock", () => {
    const page = readFileSync(join(root, "app/counter/page.tsx"), "utf8");
    const settings = readFileSync(join(root, "app/settings/page.tsx"), "utf8");
    expect(page).toMatch(/bk-chat-new-chat/);
    expect(page).toMatch(/bk-catalogue-column/);
    expect(page).toMatch(/bk-composer-dock/);
    expect(page).toMatch(/is-empty-dock/);
    expect(page).toMatch(/Quick staples/);
    expect(page).toMatch(/Hold bill/);
    expect(page).toMatch(/Pay \/ UPI/);
    expect(page).toMatch(/data-pay-state/);
    expect(page).toMatch(/bk-chat-nav-settings/);
    expect(page).toMatch(/href="\/settings"/);
    expect(settings).toMatch(/bk-font-scale/);
    expect(page).not.toMatch(/CommandPalette/);
  });

  it("Owner Catalogue keeps composer docked for empty and active", () => {
    const panels = readFileSync(join(root, "app/owner/panels.tsx"), "utf8");
    expect(panels).toMatch(/od-assistant-composer-dock\$\{empty \? " is-empty-dock" : ""\}/);
    const emptyBlock = panels.slice(
      panels.indexOf('className={`od-assistant-stage'),
      panels.indexOf("od-assistant-composer-dock"),
    );
    expect(emptyBlock).not.toMatch(/\{composer\}/);
  });

  it("Order pane uses dense lines and Hold/UPI status banner", () => {
    const card = readFileSync(join(root, "app/components/OrderCard.tsx"), "utf8");
    expect(card).toMatch(/bk-order-status/);
    expect(card).toMatch(/bk-line-meta/);
    expect(card).toMatch(/order-card-held/);
    expect(card).toMatch(/order-card-upi/);
    const css = readFileSync(join(root, "app/counter-chat.css"), "utf8");
    expect(css).toMatch(/\.bk-app \.bk-order-footer\[data-pay-state="held"\]/);
    expect(css).toMatch(/\.bk-app \.bk-line-meta/);
    expect(css).toMatch(/position:\s*sticky/);
  });

  it("A11y polish: larger A± targets and focus rings", () => {
    const glass = readFileSync(join(root, "app/glass-theme.css"), "utf8");
    expect(glass).toMatch(/\.bk-app \.bk-font-scale-btn[\s\S]*?min-width:\s*2\.75rem/);
    expect(glass).toMatch(/\.bk-app \.bk-font-scale-btn:focus-visible/);
    expect(glass).toMatch(/outline:\s*2px solid var\(--cd-primary\)/);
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
