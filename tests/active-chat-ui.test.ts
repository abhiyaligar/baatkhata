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
    expect(panels).toMatch(/aria-label="Record voice note"/);
    expect(panels).toMatch(/aria-label="Photo"/);
    expect(panels).toMatch(/aria-label="Refresh"/);
    expect(panels).toMatch(/od-composer-more/);
    expect(panels).toMatch(/od-composer-more-trigger/);
    expect(panels).toMatch(/od-composer-icon/);
    expect(panels).toMatch(/od-composer-shelf/);
    expect(panels).toMatch(/aria-label=\{busy \? "Sending" : "Send"\}/);
    expect(panels).toMatch(/onKeyDown=\{onComposerKeyDown\}/);
    expect(panels).toMatch(/Enter.*!event\.shiftKey/);
    expect(panels).toMatch(/onRefresh/);
    expect(panels).toMatch(/onCheckShelf/);
  });

  it("Owner page hides catalogue hero and wires composer desk actions", () => {
    const page = readFileSync(join(root, "app/owner/page.tsx"), "utf8");
    const ownerCss = readFileSync(join(root, "app/owner/owner.css"), "utf8");
    const counter = readFileSync(join(root, "app/counter/page.tsx"), "utf8");
    expect(page).toMatch(/onNewChat: newOwnerChat/);
    expect(page).toMatch(/setAssistantTurns\(\[\]\)/);
    expect(page).toMatch(/const chatFocus = chatMode && chatView === "chat"/);
    expect(page).toMatch(/onRefresh: \(\) => void load\(\)/);
    expect(page).toMatch(/onCheckShelf: \(\) => void checkShelf\(\)/);
    expect(page).toMatch(/od-catalogue-focus/);
    expect(page).toMatch(/data-catalogue-open/);
    // The floating bottom-right button is gone. Search and Chat mode still open the assistant.
    expect(page).not.toMatch(/od-ai-fab/);
    expect(ownerCss).not.toMatch(/od-ai-fab/);
    expect(page).toMatch(/Open Chat/);
    expect(page).toMatch(/jumpTab\("catalogue"\)/);
    expect(counter).not.toMatch(/od-ai-fab/);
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

  it("Counter can delete a chat and no longer shows the make-it-50 helper hint", () => {
    const page = readFileSync(join(root, "app/counter/page.tsx"), "utf8");
    const css = readFileSync(join(root, "app/counter-chat.css"), "utf8");
    const panels = readFileSync(join(root, "app/owner/panels.tsx"), "utf8");
    expect(page).toMatch(/bk-chat-nav-item-delete/);
    expect(page).toMatch(/bk-chat-stage-delete/);
    expect(page).toMatch(/Delete chat/);
    expect(page).toMatch(/method:\s*"DELETE"/);
    expect(page).toMatch(/\/api\/chats\/\$\{encodeURIComponent\(chatId\)\}/);
    expect(page).toMatch(/window\.confirm/);
    expect(page).not.toMatch(/Short follow-ups like/);
    expect(page).not.toMatch(/make it 50/);
    expect(panels).not.toMatch(/Short follow-ups like/);
    expect(css).toMatch(/\.bk-app \.bk-chat-nav-item-delete/);
    expect(css).toMatch(/\.bk-app \.bk-chat-stage-delete/);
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

  it("Owner/Counter chat canvas uses Clean Desk 8px near-rect radius", () => {
    const counterCss = readFileSync(join(root, "app/counter-chat.css"), "utf8");
    const ownerCss = readFileSync(join(root, "app/owner/owner.css"), "utf8");
    const tokens = readFileSync(join(root, "app/clean-desk-tokens.css"), "utf8");
    const workspaceBlock = counterCss.slice(
      counterCss.indexOf(".bk-app .bk-counter-workspace {"),
      counterCss.indexOf(".bk-app .bk-counter-workspace.is-nav-closed"),
    );
    expect(tokens).toMatch(/--bk-radius:\s*8px/);
    expect(tokens).toMatch(/--od-radius:\s*var\(--bk-radius\)/);
    expect(workspaceBlock).toMatch(/border-radius:\s*var\(--bk-radius\)/);
    expect(workspaceBlock).not.toMatch(/border-radius:\s*0/);
    expect(workspaceBlock).not.toMatch(/border-radius:\s*9999px/);
    expect(counterCss).toMatch(
      /\.bk-app \.bk-counter-workspace \{[\s\S]*?border-radius:\s*var\(--bk-radius\)\s*!important/,
    );
    expect(ownerCss).toMatch(/\.panel\.od-assistant[\s\S]*?border-radius:\s*var\(--od-radius\)\s*!important/);
    expect(ownerCss).toMatch(
      /\.od-desk-layout\.od-catalogue-focus \.od-assistant \{[\s\S]*?border-radius:\s*var\(--od-radius\)\s*!important/,
    );
  });

  it("Owner/Counter composers: compact input, Enter send, icon Send, + tools menu", () => {
    const composer = readFileSync(join(root, "app/components/Composer.tsx"), "utf8");
    const panels = readFileSync(join(root, "app/owner/panels.tsx"), "utf8");
    const counterCss = readFileSync(join(root, "app/counter-chat.css"), "utf8");
    const ownerCss = readFileSync(join(root, "app/owner/owner.css"), "utf8");

    expect(composer).toMatch(/rows=\{1\}/);
    expect(composer).toMatch(/Enter.*!event\.shiftKey/);
    expect(composer).toMatch(/bk-composer-more/);
    expect(composer).toMatch(/bk-composer-more-trigger/);
    expect(composer).toMatch(/aria-label=\{inFlight \? "Sending" : "Send"\}/);
    expect(composer).not.toMatch(/>\s*\{inFlight \? "Sending…" : "Send"\}/);

    expect(panels).toMatch(/rows=\{1\}/);
    expect(panels).toMatch(/od-composer-more-menu/);
    expect(panels).toMatch(/\{busy \? "…" : <ArrowUpIcon/);
    expect(panels).not.toMatch(/>\s*\{busy \? "Sending…" : "Send"\}/);

    expect(counterCss).toMatch(/\.bk-app \.bk-composer-bar textarea[\s\S]*?min-height:\s*2\.1rem/);
    expect(counterCss).toMatch(/\.bk-app \.bk-composer-more-menu/);
    expect(ownerCss).toMatch(/\.owner-desk \.od-assistant-composer textarea[\s\S]*?min-height:\s*2\.1rem/);
    expect(ownerCss).toMatch(/\.owner-desk \.od-composer-more-menu/);
  });

  it("Counter/Owner chat desks fill the viewport without nested page scroll", () => {
    const glass = readFileSync(join(root, "app/glass-theme.css"), "utf8");
    const counterCss = readFileSync(join(root, "app/counter-chat.css"), "utf8");
    const ownerCss = readFileSync(join(root, "app/owner/owner.css"), "utf8");
    expect(glass).toMatch(/\.bk-app\.is-counter-desk \{[\s\S]*?height:\s*100dvh/);
    expect(glass).toMatch(/\.bk-app\.is-counter-desk \.bk-shell \{[\s\S]*?padding:\s*0/);
    expect(counterCss).toMatch(/\.bk-app \.bk-counter-workspace \{[\s\S]*?flex:\s*1 1 auto/);
    expect(counterCss).not.toMatch(/height:\s*min\(78dvh/);
    expect(ownerCss).toMatch(/\.owner-desk \{[\s\S]*?height:\s*100dvh/);
    expect(ownerCss).toMatch(/\.od-desk-layout\.od-catalogue-focus \.od-main \{[\s\S]*?padding:\s*8px/);
  });

  it("Counter mobile minimizes Order rail so chat can fill the viewport", () => {
    const page = readFileSync(join(root, "app/counter/page.tsx"), "utf8");
    const css = readFileSync(join(root, "app/counter-chat.css"), "utf8");
    expect(page).toMatch(/is-order-min/);
    expect(page).toMatch(/bk-order-rail-toggle/);
    expect(page).toMatch(/bk-order-rail-summary/);
    expect(page).toMatch(/confirming_done/);
    expect(css).toMatch(/\.bk-app \.bk-chat-layout\.is-order-min \.bk-order-panel/);
    expect(css).toMatch(/\.bk-app \.bk-order-rail-summary/);
  });
});
