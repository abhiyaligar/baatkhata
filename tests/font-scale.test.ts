import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BK_FONT_SCALE_DEFAULT,
  BK_FONT_SCALE_KEY,
  BK_FONT_SCALE_MAX,
  BK_FONT_SCALE_MIN,
  clampBkFontScale,
} from "../lib/font-scale";

const root = join(process.cwd());

describe("bk-font-scale (client-only)", () => {
  it("clamps to the browser-only scale range", () => {
    expect(clampBkFontScale(BK_FONT_SCALE_DEFAULT)).toBe(1);
    expect(clampBkFontScale(0.5)).toBe(BK_FONT_SCALE_MIN);
    expect(clampBkFontScale(2)).toBe(BK_FONT_SCALE_MAX);
    expect(clampBkFontScale(1.07)).toBe(1.05);
  });

  it("Settings wires A− / A+ to localStorage helper with no server font API", () => {
    const settings = readFileSync(join(root, "app/settings/page.tsx"), "utf8");
    const counter = readFileSync(join(root, "app/counter/page.tsx"), "utf8");
    const scale = readFileSync(join(root, "lib/font-scale.ts"), "utf8");
    expect(settings).toMatch(/A−/);
    expect(settings).toMatch(/A\+/);
    expect(settings).toMatch(/bk-font-scale/);
    expect(settings).toMatch(/bumpBkFontScale/);
    expect(settings).toMatch(/applyBkFontScale/);
    expect(counter).toMatch(/applyBkFontScale/);
    expect(counter).toMatch(/href="\/settings"/);
    expect(scale).toContain(`BK_FONT_SCALE_KEY = "${BK_FONT_SCALE_KEY}"`);
    expect(scale).toMatch(/localStorage/);
    expect(scale).not.toMatch(/fetch\(/);
    expect(scale).not.toMatch(/process\.env/);
    expect(scale).not.toMatch(/getPool|DATABASE/);
  });

  it("Counter three-column empty order pane exposes Hold bill / Pay UPI", () => {
    const page = readFileSync(join(root, "app/counter/page.tsx"), "utf8");
    expect(page).toMatch(/bk-chat-nav-email/);
    expect(page).toMatch(/Quick staples/);
    expect(page).toMatch(/No items added yet/);
    expect(page).toMatch(/Hold bill/);
    expect(page).toMatch(/Pay \/ UPI/);
    expect(page).not.toMatch(/CommandPalette/);
  });
});
