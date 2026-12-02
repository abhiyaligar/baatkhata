import { Pool, type PoolConfig } from "pg";

/** One web instance. This Postgres plan allows 100 connections. */
const POOL_MAX = 5;

const globalForPool = globalThis as typeof globalThis & {
  __baatkhataPool?: Pool;
};

/**
 * pg parses `sslmode` after Pool options and replaces `ssl`.
 * `sslmode=require` becomes certificate verification, so the URL parameter
 * has to come off before `rejectUnauthorized: false` will stick.
 */
function withoutSslModeRequire(connectionString: string): string {
  const queryIndex = connectionString.indexOf("?");
  if (queryIndex === -1) {
    return connectionString;
  }

  const params = new URLSearchParams(connectionString.slice(queryIndex + 1));
  if (params.get("sslmode") !== "require") {
    return connectionString;
  }

  params.delete("sslmode");
  const query = params.toString();
  const base = connectionString.slice(0, queryIndex);
  return query ? `${base}?${query}` : base;
}

export function poolConfig(connectionString: string): PoolConfig {
  const externalTls = connectionString.includes("sslmode=require");
  const config: PoolConfig = {
    connectionString: externalTls ? withoutSslModeRequire(connectionString) : connectionString,
    max: POOL_MAX,
  };

  if (externalTls) {
    config.ssl = { rejectUnauthorized: false };
  }

  return config;
}

/**
 * Lazy pool. Importing this module does not open a connection.
 * The internal Render URL has no sslmode; external URLs set sslmode=require.
 */
export function getPool(): Pool {
  const existing = globalForPool.__baatkhataPool;
  if (existing) {
    return existing;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is missing");
  }

  const created = new Pool(poolConfig(connectionString));
  globalForPool.__baatkhataPool = created;
  return created;
}
