/**
 * Backfill script variants for existing products. Idempotent: products that
 * already have every variant script are skipped, so a re-run costs nothing.
 */
import { models } from "../config/models";
import { encode } from "../sie";
import seedAliasList from "./seed-aliases.generated.json";
import { conceptsOfName, gateExistingAlias } from "./script-variants-gate";
import { variantLangOf, withScriptVariants, type GenerateFn } from "./script-variants";

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> };

export type BackfillOptions = {
  shopId?: string;
  dryRun?: boolean;
  /** Re-check every Indic-script alias against the gate, drop failures, then regenerate what is missing. */
  revalidate?: boolean;
  concurrency?: number;
  /** Normalised seed aliases that are never removed. Defaults to the list generated from db/seed.sql and migrations. */
  seedAliases?: ReadonlySet<string>;
  generate?: GenerateFn;
  encodeFn?: typeof encode;
  log?: (message: string) => void;
};

export type BackfillResult = { scanned: number; updated: number; skipped: number; failed: number; rejected: number; removed: number; kept: number };

const norm = (alias: string) => alias.replace(/\s+/g, " ").trim().toLowerCase();
/** Same normalisation as scripts/gen-seed-aliases.mjs: no zero-width joiners or nukta, NFC. */
const normSeed = (alias: string) => alias.replace(/[\u200b-\u200d\u2060\ufeff\u093c]/g, "").normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const SEED_ALIASES: ReadonlySet<string> = new Set(seedAliasList as string[]);

/**
 * Aliases an owner added by hand. products.aliases is a plain text[] with no provenance column, but every
 * owner write (the "Save alias" panel, the product editor, the owner assistant) goes through updateProduct,
 * which logs a `sku_updated` action_log row holding the patch and the aliases before it. An alias present in
 * patch.aliases and absent from undo.before.aliases was added by an owner. Backfill writes are direct SQL and
 * are never logged, so generated variants are never in this set. Keyed by `shop_id:sku`.
 */
export async function loadOwnerAliases(db: Db, shopId?: string): Promise<Map<string, Set<string>>> {
  const params: unknown[] = [];
  let where = `action = 'sku_updated' AND detail->'patch' ? 'aliases'`;
  if (shopId) {
    params.push(shopId);
    where += ` AND shop_id = $1`;
  }
  const { rows } = await db.query(`SELECT shop_id, detail FROM action_log WHERE ${where}`, params);
  const owned = new Map<string, Set<string>>();
  for (const row of rows) {
    const detail = (typeof row.detail === "string" ? JSON.parse(row.detail) : row.detail) as {
      sku?: string;
      next_sku?: string;
      patch?: { aliases?: unknown };
      undo?: { before?: { aliases?: unknown } };
    } | null;
    const after = Array.isArray(detail?.patch?.aliases) ? detail!.patch!.aliases.map(String) : [];
    const before = new Set((Array.isArray(detail?.undo?.before?.aliases) ? detail!.undo!.before!.aliases : []).map((a) => norm(String(a))));
    for (const sku of new Set([detail?.sku, detail?.next_sku].filter((v): v is string => !!v))) {
      const key = `${row.shop_id}:${sku}`;
      const set = owned.get(key) ?? new Set<string>();
      for (const alias of after) if (!before.has(norm(alias))) set.add(norm(alias));
      owned.set(key, set);
    }
  }
  return owned;
}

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
  const { rows } = await db.query(`SELECT id, shop_id, sku, name, aliases, embedding IS NOT NULL AS has_embedding FROM products WHERE ${where} ORDER BY sku`, params);
  const result: BackfillResult = { scanned: rows.length, updated: 0, skipped: 0, failed: 0, rejected: 0, removed: 0, kept: 0 };

  const seed = options.seedAliases ?? SEED_ALIASES;
  // Active products per shop and category concept, for pure-category aliases ("ब्रश"): kept only if unique.
  const conceptCount = new Map<string, number>();
  for (const r of rows) {
    for (const concept of conceptsOfName(String(r.name ?? ""))) {
      const key = `${r.shop_id}:${concept}`;
      conceptCount.set(key, (conceptCount.get(key) ?? 0) + 1);
    }
  }

  const owned = options.revalidate ? await loadOwnerAliases(db, options.shopId) : new Map<string, Set<string>>();

  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < rows.length) {
      const row = rows[cursor++]!;
      const name = String(row.name ?? "");
      let aliases = Array.isArray(row.aliases) ? row.aliases.map(String) : [];
      try {
        let removed = 0;
        if (options.revalidate) {
          const mine = owned.get(`${row.shop_id}:${row.sku}`);
          const keep: string[] = [];
          for (const alias of aliases) {
            const lang = variantLangOf(alias);
            if (!lang) {
              keep.push(alias); // Latin and other text is never touched
              continue;
            }
            if (mine?.has(norm(alias))) {
              result.kept += 1;
              if (options.dryRun) log(`protected: ${row.sku} ${lang} "${alias}" (owner-added)`);
              keep.push(alias);
              continue;
            }
            if (seed.has(normSeed(alias))) {
              result.kept += 1;
              if (options.dryRun) log(`protected: ${row.sku} ${lang} "${alias}" (seed)`);
              keep.push(alias);
              continue;
            }
            const mineConcepts = conceptsOfName(name);
            const verdict = gateExistingAlias(alias, name, {
              isUniqueConcept: (concept) => mineConcepts.has(concept) && conceptCount.get(`${row.shop_id}:${concept}`) === 1,
            });
            if (verdict.ok) {
              result.kept += 1;
              if (options.dryRun) log(`keep: ${row.sku} ${lang} "${alias}" (similarity ${verdict.similarity.toFixed(2)})`);
              keep.push(alias);
            } else {
              removed += 1;
              result.removed += 1;
              log(`${options.dryRun ? "remove" : "removed"}: ${row.sku} ${lang} "${alias}" (similarity ${verdict.similarity.toFixed(2)}, ${verdict.reason})`);
            }
          }
          aliases = keep;
        }
        const next = await withScriptVariants(name, aliases, { generate: options.generate, log });
        for (const miss of next.rejected) {
          result.rejected += 1;
          if (options.dryRun) log(`rejected: ${row.sku} ${miss.lang} "${miss.text}" (similarity ${miss.similarity.toFixed(2)}, ${miss.reason})`);
        }
        // A new product (migration 022 inserts them with a null embedding) is encoded even when no
        // variant could be added, so the vector path can find it.
        const needsEmbedding = row.has_embedding === false;
        if (next.added.length === 0 && removed === 0 && !needsEmbedding) {
          result.skipped += 1;
          continue;
        }
        if (options.dryRun) {
          if (options.revalidate) {
            for (const added of next.added) log(`would add: ${row.sku} ${variantLangOf(added) ?? "?"} "${added}"`);
          } else {
            log(`dry-run: ${row.sku} would add ${next.added.join(", ") || "nothing"}${needsEmbedding ? " and encode its embedding" : ""}`);
          }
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
        log(`updated: ${row.sku} +${next.added.length}${removed ? ` -${removed}` : ""}${needsEmbedding ? " (embedding encoded)" : ""}`);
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
