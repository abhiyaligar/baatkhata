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
  return groupedUnmatched(shopId, limit);
}

/** One page of the grouped unmatched phrases, with the total number of groups. */
export async function listUnmatchedPage(
  shopId: string,
  page: { limit: number; offset: number },
): Promise<{ items: UnmatchedPhrase[]; total: number }> {
  const all = await groupedUnmatched(shopId, Number.POSITIVE_INFINITY);
  return { items: all.slice(page.offset, page.offset + page.limit), total: all.length };
}

async function groupedUnmatched(shopId: string, limit: number): Promise<UnmatchedPhrase[]> {
  assertShop(shopId);
  const pool = getPool();
  const rows = await pool.query(
    `SELECT l.raw_phrase AS phrase, o.created_at AS at, l.decision
     FROM order_lines l JOIN orders o ON o.id = l.order_id
     WHERE o.shop_id = $1 AND l.decision IN ('ask', 'no_match')
       AND o.created_at > now() - interval '30 days'
     ORDER BY o.created_at DESC LIMIT 2000`,
    [shopId],
  );
  const products = await pool.query(`SELECT name, aliases FROM products WHERE shop_id = $1 AND active = true`, [shopId]);
  const known = products.rows.flatMap((row) => [String(row.name), ...(Array.isArray(row.aliases) ? row.aliases.map(String) : [])]);
  return groupUnmatchedPhrases(
    rows.rows.map((row) => ({ phrase: String(row.phrase ?? ""), at: row.at as Date, decision: String(row.decision) })),
    known,
    limit,
  );
}
