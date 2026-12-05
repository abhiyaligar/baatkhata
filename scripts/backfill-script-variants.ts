/**
 * Add Hindi/Kannada/Tamil/Telugu/Malayalam name variants to existing products and
 * re-embed them. Idempotent.
 *
 *   npm run backfill:variants -- --dry-run
 *   npm run backfill:variants -- --revalidate --dry-run   (review removals first)
 *   npm run backfill:variants -- --revalidate
 *   npm run backfill:variants -- --shop <shop-uuid> --concurrency 3
 *
 * Requires DATABASE_URL and SIE_API_KEY.
 */
import { Pool } from "pg";
import { poolConfig } from "../lib/db";
import { backfillScriptVariants } from "../lib/agent/script-variants-backfill";

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  if (!process.env.SIE_API_KEY && !process.argv.includes("--dry-run")) throw new Error("SIE_API_KEY is required");
  const pool = new Pool(poolConfig(databaseUrl));
  try {
    const result = await backfillScriptVariants(pool as never, {
      shopId: argValue("--shop"),
      dryRun: process.argv.includes("--dry-run"),
      revalidate: process.argv.includes("--revalidate"),
      concurrency: Number(argValue("--concurrency") ?? 3),
    });
    console.log(JSON.stringify(result));
    if (result.failed > 0) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
