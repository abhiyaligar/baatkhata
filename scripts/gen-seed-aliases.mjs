/**
 * Writes lib/agent/seed-aliases.generated.json: every Indic-script string literal in db/seed.sql and
 * db/migrations/*.sql. These are hand-written catalogue aliases, so the revalidate backfill never removes
 * them. Run by `npm run build:backfill` so the bundle embeds a fresh list (the runtime image has no seed.sql).
 * `--check` exits 1 if the committed file is stale.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const INDIC = /[\u0900-\u097F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F]/;
const files = ["db/seed.sql", ...readdirSync(`${root}db/migrations`).filter((f) => f.endsWith(".sql")).sort().map((f) => `db/migrations/${f}`)];
const found = new Set();
for (const file of files) {
  for (const match of readFileSync(`${root}${file}`, "utf8").matchAll(/'((?:[^']|'')*)'/g)) {
    const value = match[1].replace(/''/g, "'").replace(/[\u200b-\u200d\u2060\ufeff\u093c]/g, "").normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
    if (INDIC.test(value)) found.add(value);
  }
}
const out = `${JSON.stringify([...found].sort(), null, 1)}\n`;
const target = `${root}lib/agent/seed-aliases.generated.json`;
if (process.argv.includes("--check")) {
  let current = "";
  try { current = readFileSync(target, "utf8"); } catch {}
  if (current !== out) { console.error("seed-aliases.generated.json is stale: run node scripts/gen-seed-aliases.mjs"); process.exit(1); }
} else {
  writeFileSync(target, out);
  console.log(`seed aliases: ${found.size}`);
}
