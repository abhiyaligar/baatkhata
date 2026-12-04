/**
 * Static fixture for Desk >> / sidebar Search+Settings chrome.
 * Writes HTML under /tmp and screenshots into Project media/.
 */
import { chromium } from "playwright";
import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const media = "/cursor/stores/bc-1a4ac034-779f-45ef-92f0-d4e72a8fc1d7/media";
mkdirSync(media, { recursive: true });

const ownerCss = readFileSync(join(root, "app/owner/owner.css"), "utf8");
const tokensCss = readFileSync(join(root, "app/clean-desk-tokens.css"), "utf8");
const glassCss = readFileSync(join(root, "app/glass-theme.css"), "utf8");
const counterCss = readFileSync(join(root, "app/counter-chat.css"), "utf8");

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Chrome sidebar icons fixture</title>
  <style>
    ${tokensCss}
    ${glassCss}
    ${ownerCss}
    ${counterCss}
    body { margin: 0; background: #f4f6f8; font-family: system-ui, sans-serif; }
    .fixture-grid { display: grid; gap: 1.25rem; padding: 1.25rem; }
    .fixture-card { background: #fff; border: 1px solid #d8dee6; border-radius: 8px; padding: 1rem; }
    .fixture-card h2 { margin: 0 0 0.75rem; font-size: 0.85rem; color: #445; }
    .bk-app { --bk-line: #d5dbe4; --bk-ink: #15202b; --bk-quiet: #5a6a7a; --bk-surface-solid: #fff; --bk-radius-sm: 6px; --bk-blue: #0f6f75; --bk-ease: ease; }
    .owner-desk { --od-line: #d5dbe4; --od-ink: #15202b; --od-quiet: #5a6a7a; --od-surface-solid: #fff; --od-surface-container: #eef2f5; --od-radius: 6px; --od-rail-line: #d5dbe4; --od-rail-muted: #5a6a7a; --od-rail-ink: #15202b; --od-rail-hover: #eef2f5; --od-dur: 0.15s; --od-ease-state: ease; }
    .mock-sidenav { width: 200px; display: grid; gap: 0.55rem; padding: 0.75rem; border: 1px solid #d5dbe4; border-radius: 8px; background: #fafbfc; }
    .mock-chat { border: 1px solid #d5dbe4; border-radius: 0; padding: 0.75rem; min-height: 4rem; background: #fff; }
  </style>
</head>
<body class="bk-app owner-desk">
  <div class="fixture-grid">
    <section class="fixture-card" id="owner-collapsed" style="padding:0;overflow:hidden">
      <h2 style="padding:1rem 1rem 0.5rem">Owner collapsed — >> only, main 100% width</h2>
      <div class="od-tabs od-desk-layout od-nav-hidden" style="height:220px;background:#0f1419">
        <aside class="od-sidenav" data-hidden="true" aria-hidden="true">rail</aside>
        <main class="od-main" style="background:#1a222c;color:#d7dee7">
          <div class="od-nav-reopen-row" data-nav-collapsed="true">
            <button type="button" class="od-nav-reopen" aria-label="Show desk menu" title="Show desk">
              <span aria-hidden="true">&gt;&gt;</span>
            </button>
          </div>
          <div class="mock-chat od-assistant" style="border-color:#2a3440">
            <div class="od-assistant-context">
              <button type="button" class="od-assistant-new-chat"><span aria-hidden="true">+</span> New chat</button>
            </div>
            <p style="margin:0.5rem 0 0;color:#8a96a3;font-size:0.8rem">Main fills 100% — no leftover rail strip/gap.</p>
          </div>
        </main>
      </div>
    </section>

    <section class="fixture-card" id="owner-sidebar">
      <h2>Owner sidebar — Search + Settings only here</h2>
      <aside class="mock-sidenav od-sidenav" aria-label="Owner desk areas">
        <p class="od-sidenav-title" style="margin:0;font-size:11px;font-weight:700">Desk</p>
        <button type="button" class="od-nav-search-tab" aria-label="Search desk">
          <span class="od-nav-search-label">Search</span>
          <kbd class="bk-cmdk-kbd">⌘K</kbd>
        </button>
        <a href="/settings" class="od-nav-settings od-nav-settings-rail" aria-label="Settings" title="Settings">
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
            <path d="M6.4 1.6h3.2l.3 1.2a4.8 4.8 0 0 1 1.1.6l1.2-.4 1.6 1.6-.4 1.2c.2.3.4.7.6 1.1l1.2.3v3.2l-1.2.3a4.8 4.8 0 0 1-.6 1.1l.4 1.2-1.6 1.6-1.2-.4a4.8 4.8 0 0 1-1.1.6l-.3 1.2H6.4l-.3-1.2a4.8 4.8 0 0 1-1.1-.6l-1.2.4L2.2 11l.4-1.2a4.8 4.8 0 0 1-.6-1.1L.8 8.4V5.2l1.2-.3c.2-.4.4-.8.6-1.1L2.2 2.6 3.8 1l1.2.4c.3-.2.7-.4 1.1-.6l.3-1.2Z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
            <circle cx="8" cy="8" r="2.1" fill="none" stroke="currentColor" strokeWidth="1.2"/>
          </svg>
          <span class="od-nav-label">Settings</span>
        </a>
      </aside>
    </section>

    <section class="fixture-card" id="counter-open">
      <h2>Counter stage — >> opens chats rail</h2>
      <div class="bk-chat-stage-bar" style="border:1px solid #d5dbe4;border-radius:6px">
        <button type="button" class="bk-chat-nav-toggle bk-chat-nav-open" aria-label="Show chats" title="Show chats">
          <span aria-hidden="true">&gt;&gt;</span>
        </button>
        <p class="bk-chat-stage-label">Pick or start a chat</p>
      </div>
      <div class="bk-chat-nav-actions" style="margin-top:0.75rem">
        <a href="/settings" class="bk-chat-nav-settings" aria-label="Settings" title="Settings">
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
            <path d="M6.4 1.6h3.2l.3 1.2a4.8 4.8 0 0 1 1.1.6l1.2-.4 1.6 1.6-.4 1.2c.2.3.4.7.6 1.1l1.2.3v3.2l-1.2.3a4.8 4.8 0 0 1-.6 1.1l.4 1.2-1.6 1.6-1.2-.4a4.8 4.8 0 0 1-1.1.6l-.3 1.2H6.4l-.3-1.2a4.8 4.8 0 0 1-1.1-.6l-1.2.4L2.2 11l.4-1.2a4.8 4.8 0 0 1-.6-1.1L.8 8.4V5.2l1.2-.3c.2-.4.4-.8.6-1.1L2.2 2.6 3.8 1l1.2.4c.3-.2.7-.4 1.1-.6l.3-1.2Z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
            <circle cx="8" cy="8" r="2.1" fill="none" stroke="currentColor" strokeWidth="1.2"/>
          </svg>
        </a>
        <span style="font-size:0.75rem;color:#5a6a7a">Settings stays in chats sidebar</span>
      </div>
    </section>
  </div>
</body>
</html>`;

const outHtml = "/tmp/chrome-sidebar-fixture.html";
writeFileSync(outHtml, html);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
await page.goto(`file://${outHtml}`);

const shots = [
  ["chrome-owner-reopen-gtgt.png", "#owner-collapsed"],
  ["chrome-owner-sidebar-search-settings.png", "#owner-sidebar"],
  ["chrome-counter-rail-gtgt.png", "#counter-open"],
];

for (const [name, sel] of shots) {
  const el = page.locator(sel);
  await el.screenshot({ path: join(media, name) });
}

await page.screenshot({ path: join(media, "chrome-sidebar-icons-all.png"), fullPage: true });
await browser.close();
console.log("Wrote screenshots to", media);
for (const [name] of shots) console.log(" -", name);
console.log(" - chrome-sidebar-icons-all.png");
