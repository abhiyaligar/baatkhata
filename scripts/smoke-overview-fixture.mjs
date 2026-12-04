#!/usr/bin/env node
/** Render Overview markup + owner.css in isolation; assert no horizontal overflow. */
import { chromium } from "playwright";
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const OUT = process.env.SMOKE_OUT_DIR || "/cursor/stores/bc-1a4ac034-779f-45ef-92f0-d4e72a8fc1d7/media";
const VIEWPORTS = [
  [320, 568, "phone-320"],
  [360, 640, "phone-360"],
  [768, 1024, "tablet-768"],
  [1024, 768, "tablet-1024"],
  [1920, 1080, "laptop-1920"],
  [2560, 1440, "desktop-2560"],
];

const ownerCss = readFileSync(new URL("../app/owner/owner.css", import.meta.url), "utf8");
const tokens = readFileSync(new URL("../app/clean-desk-tokens.css", import.meta.url), "utf8");

const html = `<!doctype html>
<html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<style>
${tokens}
${ownerCss}
html,body{margin:0;max-width:100%;overflow-x:clip}
.owner-desk{height:auto;max-height:none;overflow:visible}
.owner-desk .od-shell{height:auto;max-height:none;overflow:visible}
.owner-desk .od-main{height:auto;max-height:none;overflow:visible;max-width:100%}
.owner-desk .od-desk-layout{display:block;height:auto;overflow:visible}
</style></head>
<body class="owner-desk">
  <div class="od-shell">
    <main class="od-main stack">
      <div class="bk-hero od-hero">
        <div>
          <p class="od-area-eyebrow">Overview</p>
          <h1>Overview</h1>
          <p>Pulse for sales, shelf, and channel health — jump to the job that needs you.</p>
        </div>
        <div class="bk-hero-actions od-hero-actions">
          <button type="button" class="bk-btn od-pill">Refresh</button>
          <button type="button" class="bk-btn od-pill od-pill-primary">Check shelf</button>
        </div>
      </div>
      <div class="od-grid" aria-label="Owner overview">
        <article class="od-card">
          <header class="od-card-head">
            <div class="od-card-head-copy">
              <h2 style="margin:0;font-size:1.15rem">Daily sales snapshot</h2>
              <p class="hint" style="margin:0.25rem 0 0">Shop day 2026-05-04 · held + UPI that day</p>
            </div>
            <button type="button" class="bk-btn od-pill">Full analytics</button>
          </header>
          <div class="od-kpi-row" style="margin-top:0.85rem">
            <article class="od-card od-kpi"><p class="label">Today's value</p><p class="value">₹80.00<span class="od-trend up">held + UPI</span></p></article>
            <article class="od-card od-kpi"><p class="label">Units today</p><p class="value">3<span class="od-trend up">sales_daily</span></p></article>
            <article class="od-card od-kpi"><p class="label">Orders today</p><p class="value">2<span class="od-trend up">counter</span></p></article>
          </div>
        </article>
        <div class="od-kpi-row">
          <article class="od-card od-kpi"><p class="label">Order value (7d)</p><p class="value">₹2592.00<span class="od-trend up">held + UPI</span></p></article>
          <article class="od-card od-kpi"><p class="label">Units sold</p><p class="value">93<span class="od-trend up">7d</span></p></article>
          <button type="button" class="od-card od-kpi od-kpi-button"><p class="label">Stock alerts</p><p class="value">4<span class="od-trend down">needs eye</span></p></button>
        </div>
        <div class="od-overview">
          <article class="od-card">
            <header class="od-card-head">
              <div class="od-card-head-copy">
                <h2 style="margin:0;font-size:1.15rem">Order funnel</h2>
                <p class="hint" style="margin:0.25rem 0 0">Live counter pipeline for Demo Kirana.</p>
              </div>
              <button type="button" class="bk-btn od-pill">Open orders</button>
            </header>
            <div class="od-funnel">
              <div class="od-funnel-row"><span>Needs name</span><div class="od-bar"><i style="width:40%"></i></div><span class="od-bar-meta">0</span></div>
              <div class="od-funnel-row"><span>Needs answer</span><div class="od-bar"><i style="width:40%"></i></div><span class="od-bar-meta">0</span></div>
              <div class="od-funnel-row"><span>Anything else?</span><div class="od-bar"><i style="width:40%"></i></div><span class="od-bar-meta">0</span></div>
              <div class="od-funnel-row"><span>Choose payment</span><div class="od-bar"><i class="solid" style="width:55%"></i></div><span class="od-bar-meta">0</span></div>
              <div class="od-funnel-row"><span>Held / UPI</span><div class="od-bar"><i style="width:70%"></i></div><span class="od-bar-meta">2</span></div>
              <div class="od-funnel-row"><span>All orders</span><div class="od-bar"><i style="width:100%"></i></div><span class="od-bar-meta">2</span></div>
            </div>
          </article>
          <div class="od-grid">
            <article class="od-card">
              <h2 style="margin:0;font-size:1.05rem">Shelf pulse</h2>
              <p class="hint" style="margin:0.25rem 0 0">Pending drafts 3 · active vendors 2</p>
              <div class="od-progress">
                <div class="od-progress-row"><header><span>Pending owner</span><span>3</span></header><div class="od-progress-track"><i class="pink" style="width:60%"></i></div></div>
                <div class="od-progress-row"><header><span>Stock alerts</span><span>4</span></header><div class="od-progress-track"><i class="blue" style="width:48%"></i></div></div>
              </div>
            </article>
          </div>
        </div>
      </div>
    </main>
  </div>
</body></html>`;

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const results = [];
for (const [width, height, name] of VIEWPORTS) {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  await page.setContent(html, { waitUntil: "load" });
  const metrics = await page.evaluate(() => {
    const root = document.documentElement;
    const vw = root.clientWidth;
    const clipped = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (r.right > vw + 1.5) clipped.push((el.className || el.tagName).toString().slice(0, 40));
    }
    return {
      scrollWidth: root.scrollWidth,
      clientWidth: vw,
      overflowX: root.scrollWidth - vw,
      clipped: clipped.slice(0, 6),
    };
  });
  const file = join(OUT, `overflow-overview-fixture-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  const status = metrics.overflowX > 1 || metrics.clipped.length ? "fail" : "ok";
  results.push({ name, width, height, status, ...metrics });
  await page.context().close();
}
await browser.close();
console.log(JSON.stringify({ results, failed: results.filter((r) => r.status !== "ok").length }, null, 2));
process.exit(results.some((r) => r.status !== "ok") ? 1 : 0);
