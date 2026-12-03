import type { Pool } from "pg";

export function applyMigrations(
  pool: Pool,
): Promise<{ applied: number; ran: string[] }>;
