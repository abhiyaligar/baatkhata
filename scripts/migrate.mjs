/**
 * Apply db/migrations/*.sql in lexical order, tracking rows in schema_migrations.
 *
 * Requires DATABASE_URL. Safe to run on every boot / seed / deploy.
 * Existing databases that already have the base schema but no tracking table
 * are bootstrapped: 001_init.sql is recorded without re-running when products exists.
 *
 * Usage:
 *   node scripts/migrate.mjs
 *   npm run migrate
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = path.join(ROOT, "db", "migrations");

/**
 * pg parses sslmode after Pool options and replaces ssl.
 * Strip sslmode=require so rejectUnauthorized: false sticks (external Render URL).
 */
function poolConfig(connectionString) {
  const externalTls = connectionString.includes("sslmode=require");
  let url = connectionString;
  if (externalTls) {
    const queryIndex = connectionString.indexOf("?");
    if (queryIndex !== -1) {
      const params = new URLSearchParams(connectionString.slice(queryIndex + 1));
      params.delete("sslmode");
      const query = params.toString();
      const base = connectionString.slice(0, queryIndex);
      url = query ? `${base}?${query}` : base;
    }
  }
  const config = { connectionString: url, max: 2 };
  if (externalTls) {
    config.ssl = { rejectUnauthorized: false };
  }
  return config;
}

export async function applyMigrations(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  await bootstrapLegacy(pool);

  const files = (await readdir(MIGRATIONS_DIR))
    .filter((name) => name.endsWith(".sql"))
    .sort();

  if (files.length === 0) {
    throw new Error(`No .sql files in ${MIGRATIONS_DIR}`);
  }

  const { rows: appliedRows } = await pool.query(
    `SELECT id FROM schema_migrations`,
  );
  const applied = new Set(appliedRows.map((row) => row.id));

  const ran = [];
  for (const file of files) {
    if (applied.has(file)) {
      console.log(`migrate: skip ${file} (already applied)`);
      continue;
    }
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
    console.log(`migrate: applying ${file}`);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(`INSERT INTO schema_migrations (id) VALUES ($1)`, [file]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    ran.push(file);
  }

  return { applied: files.length, ran };
}

/**
 * Databases created before schema_migrations existed already ran 001_init.sql.
 * Record it so we do not re-run CREATE TABLE. Later migrations (002+) stay pending
 * unless their objects already exist and we choose to mark them — 002 is idempotent,
 * so leaving it pending and re-applying once is fine.
 */
async function bootstrapLegacy(pool) {
  const { rows: tracked } = await pool.query(
    `SELECT count(*)::int AS count FROM schema_migrations`,
  );
  if (Number(tracked[0]?.count ?? 0) > 0) {
    return;
  }

  const { rows } = await pool.query(
    `SELECT to_regclass('public.products') IS NOT NULL AS exists`,
  );
  if (!rows[0]?.exists) {
    return;
  }

  console.log(
    "migrate: legacy schema detected; recording 001_init.sql without re-running",
  );
  await pool.query(`INSERT INTO schema_migrations (id) VALUES ($1)`, [
    "001_init.sql",
  ]);
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is missing. Set it before running migrate.");
  }

  const pool = new Pool(poolConfig(databaseUrl));
  try {
    const result = await applyMigrations(pool);
    console.log(
      JSON.stringify(
        {
          ok: true,
          migrations_dir: "db/migrations",
          files: result.applied,
          newly_applied: result.ran,
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.end();
  }
}

const isDirect =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirect) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
