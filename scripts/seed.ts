/**
 * Apply schema + SQL seed when needed, then fill products.embedding via SIE.
 *
 * Requires DATABASE_URL and SIE_API_KEY.
 * Optional SIE_BASE_URL (defaults to https://api.superlinked.com).
 *
 * Usage:
 *   npx tsx scripts/seed.ts
 *   npx tsx scripts/seed.ts --force-embed
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { embed as embedModel } from "../lib/config/models";
import { poolConfig } from "../lib/db";
import { encode, sieBaseUrl } from "../lib/sie";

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
  const databaseUrl = requireEnv("DATABASE_URL");
  requireEnv("SIE_API_KEY");

  const pool = new Pool(poolConfig(databaseUrl));
  try {
    await ensureSchema(pool);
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

async function ensureSchema(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ exists: boolean }>(
    `SELECT to_regclass('public.products') IS NOT NULL AS exists`,
  );
  if (!rows[0]?.exists) {
    const sql = await readFile(path.join(ROOT, "db/migrations/001_init.sql"), "utf8");
    console.log("schema: applying db/migrations/001_init.sql");
    await pool.query(sql);
  } else {
    console.log("schema: products table already present");
  }
  const ops = await readFile(path.join(ROOT, "db/migrations/002_owner_ops.sql"), "utf8");
  console.log("schema: applying db/migrations/002_owner_ops.sql");
  await pool.query(ops);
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
}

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
    const phrases = uniquePhrases([product.name, ...(product.aliases ?? [])]);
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
