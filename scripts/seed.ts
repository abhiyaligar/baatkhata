/**
 * Apply pending migrations + SQL seed when needed, then fill products.embedding via SIE.
 *
 * Requires DATABASE_URL. SIE_API_KEY is required unless --migrate-only is passed.
 * Optional SIE_BASE_URL (defaults to https://api.superlinked.com).
 *
 * Migrations also run on Render boot via scripts/migrate.mjs when DATABASE_URL is set.
 *
 * Usage:
 *   npx tsx scripts/seed.ts
 *   npx tsx scripts/seed.ts --force-embed
 *   npx tsx scripts/seed.ts --migrate-only
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { embed as embedModel } from "../lib/config/models";
import { poolConfig } from "../lib/db";
import { withScriptVariants } from "../lib/agent/script-variants";
import { encode, sieBaseUrl } from "../lib/sie";
import { applyMigrations } from "./migrate.mjs";

const SHOP_ID = "11111111-1111-4111-8111-111111111111";
const ROOT = path.join(process.cwd());

type ProductRow = {
  id: string;
  sku: string;
  name: string;
  aliases: string[];
  embedding: unknown;
};

async function main(): Promise<void> {
  const forceEmbed = process.argv.includes("--force-embed");
  const migrateOnly = process.argv.includes("--migrate-only");
  const databaseUrl = requireEnv("DATABASE_URL");
  if (!migrateOnly) {
    requireEnv("SIE_API_KEY");
  }

  const pool = new Pool(poolConfig(databaseUrl));
  try {
    const migration = await applyMigrations(pool);
    if (migrateOnly) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            migrate_only: true,
            newly_applied: migration.ran,
          },
          null,
          2,
        ),
      );
      return;
    }
    await ensureSqlSeed(pool);
    const embedded = await embedProducts(pool, forceEmbed);
    console.log(
      JSON.stringify(
        {
          ok: true,
          shop_id: SHOP_ID,
          sie_base_url: sieBaseUrl(),
          embed_model: embedModel,
          products_embedded: embedded,
          force_embed: forceEmbed,
          newly_applied: migration.ran,
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.end();
  }
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is missing. Set it before running scripts/seed.ts.`);
  }
  return value;
}

async function ensureSqlSeed(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM shops WHERE id = $1`,
    [SHOP_ID],
  );
  if (Number(rows[0]?.count ?? 0) > 0) {
    console.log("seed: shop already present");
    return;
  }
  const sql = await readFile(path.join(ROOT, "db/seed.sql"), "utf8");
  console.log("seed: applying db/seed.sql");
  await pool.query(sql);
  // Catalogue migrations insert into the seeded shop, so on a fresh database they ran as no-ops before
  // the seed existed. They are idempotent: apply them again now that the shop is there.
  for (const file of CATALOGUE_AFTER_SEED) {
    console.log(`seed: applying db/migrations/${file}`);
    await pool.query(await readFile(path.join(ROOT, "db/migrations", file), "utf8"));
  }
}

const CATALOGUE_AFTER_SEED = ["022_catalogue_expansion_150.sql", "027_placeholder_costs.sql"];

async function embedProducts(pool: Pool, force: boolean): Promise<number> {
  const { rows } = await pool.query<ProductRow>(
    `SELECT id, sku, name, aliases, embedding
     FROM products
     WHERE shop_id = $1 AND active = true
     ORDER BY sku`,
    [SHOP_ID],
  );
  if (rows.length === 0) {
    throw new Error("No products to embed. Apply db/seed.sql first.");
  }

  let updated = 0;
  for (const product of rows) {
    if (product.embedding != null && !force) {
      continue;
    }
    let aliases = product.aliases ?? [];
    const withVariants = await withScriptVariants(product.name, aliases);
    if (withVariants.added.length > 0) {
      aliases = withVariants.aliases;
      await pool.query(`UPDATE products SET aliases = $2::text[] WHERE id = $1`, [product.id, aliases]);
      console.log(`variants: ${product.sku} +${withVariants.added.length}`);
    }
    const phrases = uniquePhrases([product.name, ...aliases]);
    if (phrases.length === 0) {
      throw new Error(`Product ${product.sku} has no name or aliases to encode.`);
    }
    console.log(`embed: ${product.sku} (${phrases.length} phrases)`);
    const vectors = await encode(embedModel, phrases);
    if (vectors.length === 0 || vectors.some((v) => v.length === 0)) {
      throw new Error(`SIE encode returned an empty vector for ${product.sku}`);
    }
    const width = vectors[0].length;
    if (vectors.some((v) => v.length !== width)) {
      throw new Error(`SIE encode returned mixed widths for ${product.sku}`);
    }
    const mean = meanUnit(vectors);
    const literal = `[${mean.join(",")}]`;
    await pool.query(`UPDATE products SET embedding = $2::vector WHERE id = $1`, [
      product.id,
      literal,
    ]);
    updated += 1;
  }

  const check = await pool.query<{ products: number; embedded: number }>(
    `SELECT count(*)::int AS products, count(embedding)::int AS embedded
     FROM products WHERE shop_id = $1 AND active = true`,
    [SHOP_ID],
  );
  const products = Number(check.rows[0]?.products ?? 0);
  const embedded = Number(check.rows[0]?.embedded ?? 0);
  if (embedded !== products) {
    throw new Error(`Expected ${products} embeddings, found ${embedded}`);
  }
  return updated;
}

function uniquePhrases(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const trimmed = value?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function meanUnit(vectors: number[][]): number[] {
  const width = vectors[0].length;
  const sum = new Array<number>(width).fill(0);
  for (const vector of vectors) {
    for (let i = 0; i < width; i += 1) {
      sum[i] += vector[i];
    }
  }
  const count = vectors.length;
  for (let i = 0; i < width; i += 1) {
    sum[i] /= count;
  }
  const norm = Math.sqrt(sum.reduce((acc, value) => acc + value * value, 0)) || 1;
  return sum.map((value) => value / norm);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
