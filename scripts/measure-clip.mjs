import { chromium } from "playwright";
const BASE = process.env.SMOKE_BASE_URL || "http://127.0.0.1:3000";
const paths = process.argv.slice(2);
const targets = paths.length ? paths : ["/", "/settings", "/counter"];
const browser = await chromium.launch({ channel: "chrome", headless: true });
for (const [w, h] of [[320, 568], [360, 640], [768, 1024], [1024, 768]]) {
  for (const path of targets) {
    const context = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await context.newPage();
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(400);
    const clipped = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const out = [];
      for (const el of document.querySelectorAll("body *")) {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        if (r.right > vw + 1.5) {
          out.push({
            cls: (el.className || "").toString().slice(0, 60),
            right: Math.round(r.right),
            vw,
            text: (el.innerText || el.textContent || "").trim().slice(0, 36),
          });
        }
      }
      return out.slice(0, 8);
    });
    console.log(`${path} @ ${w}x${h}: ${clipped.length ? JSON.stringify(clipped) : "clean"}`);
    await context.close();
  }
}
await browser.close();
