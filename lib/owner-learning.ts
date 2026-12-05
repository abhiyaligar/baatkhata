import { getPool } from "./db";
import { HttpError } from "./http-error";
import { cleanAliasPhrase, groupUnmatchedPhrases, type UnmatchedPhrase } from "./match-corrections";
import { getProductBySku, updateProduct } from "./products";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertShop(shopId: string): void {
  if (!UUID_RE.test(shopId)) throw new HttpError(400, "shop_id must be a uuid");
}

/**
 * Save an owner's match correction as an alias on the SKU they picked.
 * Matching still runs in code: the alias is just another phrase the matcher knows.
 */
export async function saveMatchCorrection(
  shopId: string,
  sku: string,
  phrase: unknown,
): Promise<{ sku: string; alias: string; aliases: string[] }> {
  assertShop(shopId);
  if (typeof sku !== "string" || !sku.trim()) throw new HttpError(400, "sku is required");
  const product = await getProductBySku(shopId, sku.trim());
  const current = Array.isArray(product.aliases) ? product.aliases.map(String) : [];
  const owner = await ownerOfAlias(shopId, phrase, String(product.sku));
  if (owner) throw new HttpError(409, `"${String(phrase).trim()}" already points to ${owner}.`);
  const alias = cleanAliasPhrase(phrase, [...current, String(product.name)]);
  if (!alias) throw new HttpError(400, "That phrase is empty, too long, only numbers, or already an alias.");
  const updated = await updateProduct(shopId, String(product.sku), { aliases: [...current, alias] }, { source: "manual" });
  return {
    sku: String(updated.sku),
    alias,
    aliases: Array.isArray(updated.aliases) ? updated.aliases.map(String) : [...current, alias],
  };
}

async function ownerOfAlias(shopId: string, phrase: unknown, exceptSku: string): Promise<string | null> {
  if (typeof phrase !== "string" || !phrase.trim()) return null;
  const needle = phrase.replace(/\s+/g, " ").trim().toLowerCase();
  const result = await getPool().query(
    `SELECT sku FROM products
     WHERE shop_id = $1 AND active = true AND sku <> $2
       AND EXISTS (SELECT 1 FROM unnest(aliases) a WHERE lower(a) = $3)
     LIMIT 1`,
    [shopId, exceptSku, needle],
  );
  return result.rows[0] ? String(result.rows[0].sku) : null;
}

/** Phrases customers used in the last 30 days that did not resolve to a SKU, most repeated first. */
export async function listUnmatchedPhrases(shopId: string, limit = 30): Promise<UnmatchedPhrase[]> {
  return (await listUnmatchedPage(shopId, { limit, offset: 0 })).items;
}

/** Upper bound on distinct folded phrases pulled from SQL before JS normalization. */
const UNMATCHED_PHRASE_FETCH_CAP = 20000;

/**
 * One page of unmatched phrases with the exact group total.
 * SQL pre-aggregates by folded text (case and spacing) so the fetch is one row per distinct phrase,
 * not one per order line. Grouping and known-alias exclusion then use `normalizeMatchPhrase`
 * in JS, so "Parle -G" and "parle-g" merge and alias-equivalent phrases are excluded.
 */
export async function listUnmatchedPage(
  shopId: string,
  page: { limit: number; offset: number },
): Promise<{ items: UnmatchedPhrase[]; total: number }> {
  assertShop(shopId);
  const pool = getPool();
  const rows = await pool.query(
    `SELECT lower(btrim(regexp_replace(l.raw_phrase, '\\s+', ' ', 'g'))) AS phrase,
            COUNT(*)::int AS count,
            MAX(o.created_at) AS last_seen,
            bool_or(l.decision = 'no_match') AS has_no_match
     FROM order_lines l JOIN orders o ON o.id = l.order_id
     WHERE o.shop_id = $1 AND l.decision IN ('ask', 'no_match')
       AND o.created_at > now() - interval '30 days'
       AND btrim(coalesce(l.raw_phrase, '')) <> ''
     GROUP BY 1
     ORDER BY count DESC, last_seen DESC
     LIMIT $2`,
    [shopId, UNMATCHED_PHRASE_FETCH_CAP],
  );
  const products = await pool.query(`SELECT name, aliases FROM products WHERE shop_id = $1 AND active = true`, [shopId]);
  const known = products.rows.flatMap((row) => [
    String(row.name),
    ...(Array.isArray(row.aliases) ? row.aliases.map(String) : []),
  ]);
  const all = groupUnmatchedPhrases(
    rows.rows.map((row) => ({
      phrase: String(row.phrase ?? ""),
      at: row.last_seen as Date,
      decision: row.has_no_match ? "no_match" : "ask",
      count: Number(row.count),
    })),
    known,
    Number.POSITIVE_INFINITY,
  );
  return { items: all.slice(page.offset, page.offset + page.limit), total: all.length };
}
