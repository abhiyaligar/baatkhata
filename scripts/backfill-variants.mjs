/**
 * Entry point for `npm run backfill:variants`.
 *
 * Production image: runs the self-contained bundle built by `npm run build:backfill` (no tsx there).
 * Local checkout without a bundle: falls back to tsx from devDependencies.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const bundle = fileURLToPath(new URL("../dist/backfill-script-variants.mjs", import.meta.url));
const args = process.argv.slice(2);
const cmd = existsSync(bundle)
  ? [process.execPath, [bundle, ...args]]
  : ["npx", ["--no-install", "tsx", fileURLToPath(new URL("./backfill-script-variants.ts", import.meta.url)), ...args]];
const result = spawnSync(cmd[0], cmd[1], { stdio: "inherit" });
process.exit(result.status ?? 1);
