#!/usr/bin/env node
/**
 * Viewport overflow smoke: landing, settings, counter, owner.
 * Prints JSON rows; exit 1 if any page has documentElement.scrollWidth > clientWidth + 1.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const BASE = process.env.SMOKE_BASE_URL || "http://127.0.0.1:3000";
const OUT = process.env.SMOKE_OUT_DIR || "/cursor/stores/bc-1a4ac034-779f-45ef-92f0-d4e72a8fc1d7/media";
const OWNER_PIN = process.env.OWNER_PIN || "2468";

const VIEWPORTS = [
  { name: "phone-320", width: 320, height: 568 },
  { name: "phone-360", width: 360, height: 640 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "tablet-1024", width: 1024, height: 768 },
  { name: "laptop-1920", width: 1920, height: 1080 },
  { name: "desktop-2560", width: 2560, height: 1440 },
];

const ROUTES = [
  { id: "landing", path: "/" },
  { id: "settings", path: "/settings" },
  { id: "counter", path: "/counter" },
  { id: "owner", path: "/owner", unlock: true },
];

function measure() {
  const root = document.documentElement;
  const body = document.body;
  const scrollW = Math.max(root.scrollWidth, body?.scrollWidth || 0);
  const clientW = root.clientWidth;
  const scrollH = Math.max(root.scrollHeight, body?.scrollHeight || 0);
  const clientH = root.clientHeight;
  return {
    scrollWidth: scrollW,
    clientWidth: clientW,
    overflowX: scrollW - clientW,
    scrollHeight: scrollH,
    clientHeight: clientH,
    overflowY: scrollH - clientH,
  };
}

async function unlockOwner(page) {
  const pin = page.locator('input[type="password"], input[name="pin"], input[inputmode="numeric"]').first();
  if (await pin.count()) {
    await pin.fill(OWNER_PIN);
    const submit = page.getByRole("button", { name: /unlock|open|enter|continue/i }).first();
    if (await submit.count()) {
      await submit.click();
    } else {
      await pin.press("Enter");
    }
    await page.waitForTimeout(800);
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
  });
  const results = [];

  for (const vp of VIEWPORTS) {
    for (const route of ROUTES) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      const url = `${BASE}${route.path}`;
      let status = "ok";
      let error = null;
      let metrics = null;
      try {
        const res = await page.goto(url, { waitUntil: "networkidle", timeout: 45000 });
        if (!res || !res.ok()) {
          status = "nav-fail";
          error = `HTTP ${res?.status()}`;
        }
        if (route.unlock) {
          await unlockOwner(page);
          // Prefer Overview if tabs exist
          const overview = page.getByRole("tab", { name: /overview/i }).first();
          if (await overview.count()) {
            await overview.click().catch(() => {});
            await page.waitForTimeout(400);
          }
        }
        await page.waitForTimeout(250);
        metrics = await page.evaluate(measure);
        const file = join(OUT, `overflow-smoke-${route.id}-${vp.name}.png`);
        await page.screenshot({ path: file, fullPage: false });
        if (metrics && metrics.overflowX > 1) {
          status = "overflow-x";
        }
      } catch (err) {
        status = "error";
        error = err instanceof Error ? err.message : String(err);
      }
      results.push({
        route: route.id,
        path: route.path,
        viewport: vp.name,
        width: vp.width,
        height: vp.height,
        status,
        error,
        ...metrics,
      });
      await context.close();
    }
  }

  await browser.close();
  const bad = results.filter((r) => r.status === "overflow-x" || r.status === "error");
  console.log(JSON.stringify({ base: BASE, results, failed: bad.length }, null, 2));
  process.exit(bad.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
