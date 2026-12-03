import type { Pool, PoolConfig } from "pg";

export const CONNECT_TIMEOUT_MS: number;

export function poolConfig(connectionString: string): PoolConfig;

export function applyMigrations(
  pool: Pool,
): Promise<{ applied: number; ran: string[] }>;
