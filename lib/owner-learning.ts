import { getPool } from "./db";
import { HttpError } from "./http-error";
import { cleanAliasPhrase, type UnmatchedPhrase } from "./match-corrections";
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

/**
 * One page of unmatched phrases grouped in SQL (case and spacing folded), with the exact group total.
 * Phrases that already match a product name or alias are excluded.
 */
export async function listUnmatchedPage(
  shopId: string,
  page: { limit: number; offset: number },
): Promise<{ items: UnmatchedPhrase[]; total: number }> {
  assertShop(shopId);
  const grouped = `
    WITH g AS (
      SELECT lower(btrim(regexp_replace(l.raw_phrase, '\\s+', ' ', 'g'))) AS phrase,
             COUNT(*)::int AS count,
             MAX(o.created_at) AS last_seen,
             bool_or(l.decision = 'no_match') AS has_no_match
      FROM order_lines l JOIN orders o ON o.id = l.order_id
      WHERE o.shop_id = $1 AND l.decision IN ('ask', 'no_match')
        AND o.created_at > now() - interval '30 days'
        AND btrim(coalesce(l.raw_phrase, '')) <> ''
      GROUP BY 1
    ), f AS (
      SELECT g.* FROM g
      WHERE NOT EXISTS (
        SELECT 1 FROM products p
        WHERE p.shop_id = $1 AND p.active = true
          AND (lower(p.name) = g.phrase OR EXISTS (SELECT 1 FROM unnest(p.aliases) a WHERE lower(a) = g.phrase))
      )
    )`;
  const pool = getPool();
  const rows = await pool.query(
    `${grouped}
     SELECT phrase, count, last_seen, has_no_match, (SELECT COUNT(*)::int FROM f) AS total
     FROM f ORDER BY count DESC, last_seen DESC, phrase ASC LIMIT $2 OFFSET $3`,
    [shopId, page.limit, page.offset],
  );
  let total = rows.rows[0] ? Number(rows.rows[0].total) : 0;
  if (!rows.rows[0] && page.offset > 0) {
    const counted = await pool.query(`${grouped} SELECT COUNT(*)::int AS total FROM f`, [shopId]);
    total = Number(counted.rows[0]?.total ?? 0);
  }
  const items: UnmatchedPhrase[] = rows.rows.map((row) => ({
    phrase: String(row.phrase),
    count: Number(row.count),
    last_seen: (row.last_seen instanceof Date ? row.last_seen : new Date(String(row.last_seen))).toISOString(),
    kind: row.has_no_match ? "no_match" : "ask",
  }));
  return { items, total };
}
