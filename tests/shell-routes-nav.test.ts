import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(process.cwd());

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

  it("Settings holds logout + theme + font prefs", () => {
    const settings = readFileSync(join(root, "app/settings/page.tsx"), "utf8");
    expect(settings).toMatch(/\/api\/auth\/logout/);
    expect(settings).toMatch(/\/api\/owner\/logout/);
    expect(settings).toMatch(/writeBkTheme/);
    expect(settings).toMatch(/bumpBkFontScale/);
  });
});
