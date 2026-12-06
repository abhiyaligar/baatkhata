import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(process.cwd());

const BANNED_UI_COPY = [
  "Owner collapsed",
  "main 100% width",
  ">> only",
  "Main fills 100%",
  "leftover rail strip",
  "Settings stays in chats sidebar",
  "chrome-sidebar-fixture",
] as const;

function walkFiles(dir: string, out: string[] = []): string[] {
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const path = join(dir, name);
    let st;
    try {
      st = statSync(path);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (name === "node_modules" || name === ".next" || name === ".git") continue;
      walkFiles(path, out);
      continue;
    }
    if (/\.(tsx|ts|jsx|js|css|mjs|html|mdx)$/.test(name)) out.push(path);
  }
  return out;
}

describe("Shell routes + settings nav", () => {
  it("landing is home and Counter lives at /counter", () => {
    const home = readFileSync(join(root, "app/page.tsx"), "utf8");
    const landing = readFileSync(join(root, "app/landing/page.tsx"), "utf8");
    const counter = readFileSync(join(root, "app/counter/page.tsx"), "utf8");
    expect(home).toMatch(/bk-land/);
    expect(home).toMatch(/href="\/counter"/);
    expect(home).not.toMatch(/bk-chat-nav/);
    expect(landing).toMatch(/redirect\("\/"\)/);
    expect(counter).toMatch(/bk-chat-nav/);
    expect(counter).not.toMatch(/className="bk-mast"/);
  });

  it("Owner drops the mast, hides collapsed rail, and uses overlay search", () => {
    const owner = readFileSync(join(root, "app/owner/page.tsx"), "utf8");
    const css = readFileSync(join(root, "app/owner/owner.css"), "utf8");
    expect(owner).not.toMatch(/className="bk-mast"/);
    expect(owner).toMatch(/od-nav-hidden/);
    expect(owner).toMatch(/od-nav-search-tab/);
    expect(owner).toMatch(/variant="overlay"/);
    expect(owner).toMatch(/href="\/settings"/);
    expect(css).toMatch(/\.od-desk-layout\.od-nav-hidden/);
    expect(css).toMatch(/display:\s*none/);
    expect(css).toMatch(/od-sidenav-title[\s\S]*?font-size:\s*11px/);
  });

  it("Desk reopen uses icon toggle; Search and Settings live in the sidebar", () => {
    const owner = readFileSync(join(root, "app/owner/page.tsx"), "utf8");
    const panels = readFileSync(join(root, "app/owner/panels.tsx"), "utf8");
    const counter = readFileSync(join(root, "app/counter/page.tsx"), "utf8");
    const reopen = owner.slice(owner.indexOf("od-nav-reopen-row"), owner.indexOf("od-area-eyebrow"));
    expect(reopen).toMatch(/&gt;&gt;/);
    expect(reopen).not.toMatch(/>\s*Desk\s*</);
    expect(reopen).not.toMatch(/od-nav-search-inline|od-nav-search-tab/);
    expect(reopen).not.toMatch(/od-nav-settings/);
    expect(owner).toMatch(/od-nav-search-tab/);
    expect(owner).toMatch(/od-nav-settings-rail/);
    expect(panels).not.toMatch(/od-assistant-settings/);
    expect(panels).toMatch(/od-assistant-new-chat/);
    expect(counter).toMatch(/bk-chat-nav-open[\s\S]*?&gt;&gt;/);
    expect(counter).toMatch(/bk-chat-nav-settings/);
    expect(counter).not.toMatch(/CommandPalette/);
  });

  it("Closed sidebar gives main content full width without a reserved rail column", () => {
    const ownerCss = readFileSync(join(root, "app/owner/owner.css"), "utf8");
    const counterCss = readFileSync(join(root, "app/counter-chat.css"), "utf8");
    expect(ownerCss).toMatch(
      /\.od-desk-layout\.od-nav-hidden\s*>\s*\.od-main\s*\{[\s\S]*?max-width:\s*none/,
    );
    expect(ownerCss).toMatch(
      /\.od-desk-layout\.od-nav-hidden\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/,
    );
    expect(ownerCss).not.toMatch(/grid-template-columns:\s*3\.55rem/);
    expect(counterCss).toMatch(
      /\.bk-counter-workspace\.is-nav-closed\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/,
    );
    expect(counterCss).toMatch(
      /\.is-nav-closed\s*\.bk-chat-stage\s*\{[\s\S]*?width:\s*100%/,
    );
  });

  it("Owner desk has a Payables tab with a badge, paged panel and a paged Vendors tab", () => {
    const owner = readFileSync(join(root, "app/owner/page.tsx"), "utf8");
    const panel = readFileSync(join(root, "app/owner/VendorPayablesPanel.tsx"), "utf8");
    const panels = readFileSync(join(root, "app/owner/panels.tsx"), "utf8");
    expect(owner).toMatch(/<TabsContent value="payables"/);
    expect(owner).toMatch(/navBadgesFromCounts/);
    expect(panel).toMatch(/\/api\/owner\/vendor-payables/);
    expect(panel).toMatch(/Pager/);
    expect(panel).toMatch(/window\.confirm/);
    expect(panel).toMatch(/Add bill/);
    expect(panel).toMatch(/Record payment/);
    expect(panel).toMatch(/Reverse/);
    expect(panels).toMatch(/url: "\/api\/suppliers"/);
    expect(panels).toMatch(/label="Vendor pages"/);
  });

  it("Owner desk has an Udhaar tab with a badge, panel and customer-side setting", () => {
    const owner = readFileSync(join(root, "app/owner/page.tsx"), "utf8");
    const panel = readFileSync(join(root, "app/owner/UdhaarPanel.tsx"), "utf8");
    expect(owner).toMatch(/<TabsContent value="udhaar"/);
    expect(owner).toMatch(/navBadgesFromCounts/);
    expect(panel).toMatch(/\/api\/owner\/udhaar/);
    expect(panel).toMatch(/Pager/);
    expect(panel).toMatch(/window\.confirm/);
    expect(panel).toMatch(/Add credit/);
    expect(panel).toMatch(/Record payment/);
    expect(panel).toMatch(/Send reminder/);
    expect(panel).toMatch(/Reverse/);
    expect(panel).not.toMatch(/customer_enabled/);
  });

  it("Settings holds logout + theme + font prefs", () => {
    const settings = readFileSync(join(root, "app/settings/page.tsx"), "utf8");
    expect(settings).toMatch(/\/api\/auth\/logout/);
    expect(settings).toMatch(/\/api\/owner\/logout/);
    expect(settings).toMatch(/writeBkTheme/);
    expect(settings).toMatch(/bumpBkFontScale/);
  });

  it("app source has no chrome fixture/debug banner copy", () => {
    const files = [
      ...walkFiles(join(root, "app")),
      ...walkFiles(join(root, "components")),
      ...walkFiles(join(root, "lib")),
      ...walkFiles(join(root, "public")),
    ];
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const phrase of BANNED_UI_COPY) {
        expect(text.includes(phrase), `${file} must not contain "${phrase}"`).toBe(false);
      }
    }
  });
});
