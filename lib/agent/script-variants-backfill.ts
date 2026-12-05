/**
 * Backfill script variants for existing products. Idempotent: products that
 * already have every variant script are skipped, so a re-run costs nothing.
 */
import { models } from "../config/models";
import { encode } from "../sie";
import { withScriptVariants, type GenerateFn } from "./script-variants";

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> };

export type BackfillOptions = {
  shopId?: string;
  dryRun?: boolean;
  concurrency?: number;
  generate?: GenerateFn;
  encodeFn?: typeof encode;
  log?: (message: string) => void;
};

export type BackfillResult = { scanned: number; updated: number; skipped: number; failed: number; rejected: number };

function meanUnit(vectors: number[][]): number[] {
  const sum = new Array<number>(vectors[0]!.length).fill(0);
  for (const vector of vectors) vector.forEach((value, i) => (sum[i]! += value));
  const norm = Math.sqrt(sum.reduce((acc, value) => acc + (value / vectors.length) ** 2, 0)) || 1;
  return sum.map((value) => value / vectors.length / norm);
}

export async function backfillScriptVariants(db: Db, options: BackfillOptions = {}): Promise<BackfillResult> {
  const log = options.log ?? ((message: string) => console.log(message));
  const encodeFn = options.encodeFn ?? encode;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 3, 10));
  const params: unknown[] = [];
  let where = "active = true";
  if (options.shopId) {
    params.push(options.shopId);
    where += ` AND shop_id = $${params.length}`;
  }
  const { rows } = await db.query(`SELECT id, sku, name, aliases FROM products WHERE ${where} ORDER BY sku`, params);
  const result: BackfillResult = { scanned: rows.length, updated: 0, skipped: 0, failed: 0, rejected: 0 };

  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < rows.length) {
      const row = rows[cursor++]!;
      const name = String(row.name ?? "");
      const aliases = Array.isArray(row.aliases) ? row.aliases.map(String) : [];
      try {
        const next = await withScriptVariants(name, aliases, { generate: options.generate, log });
        for (const miss of next.rejected) {
          result.rejected += 1;
          if (options.dryRun) log(`rejected: ${row.sku} ${miss.lang} "${miss.text}" (similarity ${miss.similarity.toFixed(2)}, ${miss.reason})`);
        }
        if (next.added.length === 0) {
          result.skipped += 1;
          continue;
        }
        if (options.dryRun) {
          log(`dry-run: ${row.sku} would add ${next.added.join(", ")}`);
          result.updated += 1;
          continue;
        }
        const phrases = [name, ...next.aliases];
        const vectors = await encodeFn(models.embed, phrases);
        if (vectors.length === 0 || vectors.some((v) => v.length === 0)) throw new Error("empty embedding");
        await db.query(`UPDATE products SET aliases = $2::text[], embedding = $3::vector WHERE id = $1`, [
          row.id,
          next.aliases,
          `[${meanUnit(vectors).join(",")}]`,
        ]);
        log(`updated: ${row.sku} +${next.added.length}`);
        result.updated += 1;
      } catch (err) {
        result.failed += 1;
        log(`failed: ${row.sku}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return result;
}
