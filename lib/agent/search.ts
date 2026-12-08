/**
 * Owner AI product search. Finds catalogue SKUs from messy owner text in any of the 11 chat
 * languages. Cheapest stages first (alias, transliteration, lexical), then embeddings + rerank
 * only when those did not fill the page. SIE trouble never fails the search: it degrades to the
 * lexical stages and flags `degraded`.
 */
import { models } from "../config/models";
import { textModelTimeoutMs } from "../config/timeouts";
import { thresholds } from "../config/thresholds";
import { getPool } from "../db";
import { encode, isSieOutage, score } from "../sie";
import {
  aliasHitScore,
  contentTokens,
  rankAliasCandidates,
  rankPhoneticCandidates,
  softNorm,
} from "./alias-match";
import { ownerTokens, skuCodesNamedIn } from "../owner-product-ref";
import { DeadlineError, withDeadline } from "./deadline";
import { canonicalGenericPhrase } from "./generic-words";
import { MATCH_CALL, readProduct, type CatalogProduct, type QueryRows } from "./match";
import { hasIndicScript, transliterateIndic } from "./translit";

export type SearchMatchedBy = "alias" | "translit" | "vector" | "name" | "lexical";

export type SearchRow = {
  sku: string;
  name: string;
  price_display: string;
  price_paise: number;
  on_hand: number;
  unit: string;
  supplier_name: string | null;
  active: boolean;
  score: number;
  matched_by: SearchMatchedBy[];
  why: string;
};

export type SearchResult = {
  query: string;
  /** Exact number of matches found before `limit` was applied. */
  count: number;
  results: SearchRow[];
  /** 2+ close results or a generic category word: the caller must ask before any write. */
  ambiguous: boolean;
  /** The embedding or rerank model was unreachable; only alias and lexical stages ran. */
  degraded: boolean;
  /** The owner typed these exact SKU codes; `results` holds only them. */
  exactCodes?: string[];
};

export type SearchOptions = {
  limit?: number;
  includeInactive?: boolean;
  /** The owner's own message. A SKU code typed in it (any case, whole token) beats the category word the model searched. */
  ownerText?: string;
  run?: QueryRows;
};

export const DEFAULT_SEARCH_LIMIT = 5;
export const MAX_SEARCH_LIMIT = 10;
const LEXICAL_SCORE = 0.7;
const VECTOR_SHORTLIST = 8;

type SearchProduct = CatalogProduct & { active: boolean; supplierName: string | null };
type Hit = { product: SearchProduct; score: number; by: Set<SearchMatchedBy>; why: string };

/** Hinglish question and chatter words that say nothing about which product is meant. */
const QUERY_FILLER = new Set([
  "ka", "ki", "ke", "ko", "se", "me", "mein", "hai", "hain", "h", "kya", "kitna", "kitni", "kitne", "kaun", "kon", "koi",
  "wala", "wali", "wale", "vala", "vali", "dikhao", "batao", "bata", "do", "de", "mera", "meri", "mere", "stock", "price",
  "rate", "bhav", "dam", "kimat", "left", "available", "show", "tell", "me", "my", "is", "are", "what", "which", "how",
  "much", "many", "of", "for", "the", "a", "an", "and", "aur", "or", "all", "sab", "saare", "list", "find", "search",
  "item", "items", "product", "products", "sku", "skus",
]);

export function clampSearchLimit(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_SEARCH_LIMIT;
  return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.floor(n)));
}

/** Product-bearing words of a query: lower-case, punctuation and Hinglish filler removed. */
export function searchTokens(query: string): string[] {
  return softNorm(query)
    .split(" ")
    .filter((token) => token.length >= 2 && !QUERY_FILLER.has(token) && !/^\d+$/.test(token));
}

/**
 * Pure lexical pass: every query token must appear (case-insensitive substring, Latin or native
 * script) in the product name, sku or an alias. Works with no models at all.
 */
export function rankLexical<T extends { name: string; sku: string; aliases: string[] }>(
  query: string,
  products: T[],
): Array<{ product: T; score: number }> {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return [];
  return products
    .filter((product) => {
      const haystack = softNorm([product.name, product.sku, ...product.aliases].join(" "));
      return tokens.every((token) => haystack.includes(token));
    })
    .map((product) => ({ product, score: LEXICAL_SCORE }));
}

async function loadProducts(shopId: string, includeInactive: boolean, run: QueryRows): Promise<SearchProduct[]> {
  const rows = await run(
    `SELECT p.id, p.sku, p.name, p.aliases, p.unit, p.price_paise, p.on_hand, p.supplier_id, p.substitute_group,
            p.active, s.name AS supplier_name
     FROM products p
     LEFT JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.shop_id = $1 ${includeInactive ? "" : "AND p.active = true"}
     ORDER BY p.sku ASC`,
    [shopId],
  );
  return rows.map((row) => ({
    ...readProduct(row),
    active: row.active !== false && row.active !== "f",
    supplierName: row.supplier_name ? String(row.supplier_name) : null,
  }));
}

function addHit(hits: Map<string, Hit>, product: SearchProduct, scoreValue: number, by: SearchMatchedBy, why: string): void {
  const existing = hits.get(product.id);
  if (!existing) {
    hits.set(product.id, { product, score: scoreValue, by: new Set([by]), why });
    return;
  }
  existing.by.add(by);
  if (scoreValue > existing.score) {
    existing.score = scoreValue;
    existing.why = why;
  }
}

function aliasKind(query: string, product: CatalogProduct): { by: "alias" | "name"; why: string } {
  const nameScore = aliasHitScore(query, product.name);
  let best = { alias: "", score: 0 };
  for (const alias of product.aliases) {
    const value = aliasHitScore(query, alias);
    if (value > best.score) best = { alias, score: value };
  }
  if (nameScore >= best.score && nameScore > 0) return { by: "name", why: `name ${product.name}` };
  return { by: "alias", why: best.alias ? `alias ${best.alias}` : `name ${product.name}` };
}

/** Vector stage. Returns false when the models were unreachable (caller flags degraded). */
async function vectorStage(
  shopId: string,
  query: string,
  catalogue: Map<string, SearchProduct>,
  includeInactive: boolean,
  run: QueryRows,
  hits: Map<string, Hit>,
): Promise<boolean> {
  try {
    const [vector] = await withDeadline(encode(models.embed, [query], MATCH_CALL), textModelTimeoutMs, "embedding");
    if (!vector || vector.length === 0 || vector.some((value) => !Number.isFinite(value))) return true;
    const rows = await run(
      `SELECT id FROM products
       WHERE shop_id = $1 ${includeInactive ? "" : "AND active = true"} AND embedding IS NOT NULL
       ORDER BY embedding <=> $2::vector
       LIMIT ${VECTOR_SHORTLIST}`,
      [shopId, `[${vector.join(",")}]`],
    );
    const shortlist = rows.map((row) => catalogue.get(String(row.id))).filter((row): row is SearchProduct => Boolean(row));
    if (shortlist.length === 0) return true;
    const scored = await withDeadline(
      score(
        models.rerank,
        query,
        shortlist.map((product) => ({
          id: product.id,
          text: `${product.name}. Aliases: ${product.aliases.join(", ")}. Unit ${product.unit}. SKU ${product.sku}.`,
        })),
        MATCH_CALL,
      ),
      textModelTimeoutMs,
      "rerank",
    );
    const raw = scored.filter((row) => Number.isFinite(row.score));
    const outside = raw.some((row) => row.score < 0 || row.score > 1);
    for (const row of raw) {
      const product = row.itemId ? catalogue.get(row.itemId) : undefined;
      if (!product) continue;
      const value = outside ? 1 / (1 + Math.exp(-row.score)) : row.score;
      if (value + 1e-9 < thresholds.askScore) continue;
      addHit(hits, product, value, "vector", "semantic match");
    }
    return true;
  } catch (err) {
    if (isSieOutage(err) || err instanceof DeadlineError) return false;
    throw err;
  }
}

export async function searchProducts(shopId: string, query: string, opts: SearchOptions = {}): Promise<SearchResult> {
  const limit = clampSearchLimit(opts.limit);
  const includeInactive = opts.includeInactive === true;
  const run: QueryRows = opts.run ?? (async (sql, params) => (await getPool().query(sql, params as unknown[])).rows);
  const text = query.trim();
  const empty: SearchResult = { query: text, count: 0, results: [], ambiguous: false, degraded: false };
  if (!text) return empty;

  const products = await loadProducts(shopId, includeInactive, run);
  const byId = new Map(products.map((product) => [product.id, product]));
  const hits = new Map<string, Hit>();

  // Stage 1: alias / name ranking over every product (all atta SKUs, not one decision).
  for (const row of rankAliasCandidates(text, products)) {
    const product = byId.get(row.product.id);
    if (!product) continue;
    const kind = aliasKind(text, product);
    addHit(hits, product, row.score, kind.by, kind.why);
  }

  // Stage 2: native script goes through the deterministic transliteration and sound-alike passes.
  let latin = "";
  if (hasIndicScript(text)) {
    // A generic word in any script ("பால்" -> "milk") ranks by its English word before any sound-alike guess.
    const generic = canonicalGenericPhrase(text);
    if (generic !== text && !hasIndicScript(generic)) {
      for (const row of rankAliasCandidates(generic, products)) {
        const product = byId.get(row.product.id);
        if (product) addHit(hits, product, row.score, "translit", `means ${generic}`);
      }
    }
    latin = transliterateIndic(text);
    if (latin && !hasIndicScript(latin)) {
      for (const row of rankAliasCandidates(latin, products)) {
        const product = byId.get(row.product.id);
        if (product) addHit(hits, product, row.score, "translit", `sounds like ${latin}`);
      }
      for (const row of rankPhoneticCandidates(latin, products)) {
        const product = byId.get(row.product.id);
        if (product) addHit(hits, product, row.score, "translit", `sounds like ${latin}`);
      }
    } else {
      latin = "";
    }
  }

  // Stage 3: lexical fallback, no models needed.
  for (const row of rankLexical(text, products)) addHit(hits, row.product as SearchProduct, row.score, "lexical", "all words found on the SKU");
  if (latin) {
    for (const row of rankLexical(latin, products)) addHit(hits, row.product as SearchProduct, row.score, "lexical", `all words of "${latin}" found on the SKU`);
  }

  // Stage 4: embeddings + rerank only when the cheap stages did not fill the page or are not sure.
  let degraded = false;
  const top = Math.max(0, ...[...hits.values()].map((hit) => hit.score));
  if (hits.size < limit || top + 1e-9 < thresholds.acceptScore) {
    const ok = await vectorStage(shopId, text, byId, includeInactive, run, hits);
    degraded = !ok;
  }

  const ranked = [...hits.values()].sort((a, b) => b.score - a.score || a.product.sku.localeCompare(b.product.sku));
  const typedProducts = typedSkuCodes(text, opts.ownerText ?? "", products, ranked);
  if (typedProducts.length > 0) {
    // The owner typed the exact code: those SKUs are the whole answer. Other rows that merely share a word with the
    // code (the BISC-* biscuits for "BISCUIT") must not reach the model, which would ask "which one?".
    const ids = new Set(typedProducts.map((product) => product.id));
    const only = ranked.filter((hit) => ids.has(hit.product.id)).sort((a, b) => a.product.sku.localeCompare(b.product.sku));
    return {
      query: text,
      count: only.length,
      results: only.slice(0, limit).map(toRow),
      ambiguous: false,
      degraded,
      exactCodes: only.map((hit) => hit.product.sku),
    };
  }
  const ambiguous = isAmbiguous(text, latin, ranked);
  const results = ranked.slice(0, limit).map(toRow);
  return { query: text, count: ranked.length, results, ambiguous, degraded };
}

/**
 * The SKU whose code the owner typed verbatim, in the query or in their own message, or null. The match is a whole
 * token; in the owner's message it ignores case ("BISCUIT ka stock 40 kar do" names the SKU BISCUIT even when the model searches "biscuit").
 * Only codes that also ranked for the query count; one or several may remain.
 */
function typedSkuCodes(query: string, ownerText: string, products: SearchProduct[], ranked: Hit[]): SearchProduct[] {
  // The model's own query may be a lowercase category word ("biscuit"), so only the owner's text matches ignoring case.
  const exact = new Set(ownerTokens(query));
  const folded = new Set(skuCodesNamedIn(ownerText, products.map((product) => product.sku)).map((sku) => sku.toUpperCase()));
  const named = products.filter((product) => exact.has(product.sku) || folded.has(product.sku.toUpperCase()));
  // Only codes that also ranked for the query count: a code in the owner's text says nothing about an unrelated search.
  return named.filter((product) => ranked.some((hit) => hit.product.id === product.id));
}

/** How many ranked SKUs have a name or SKU code that equals the query (case and punctuation ignored). */
function exactMatches(query: string, latin: string, ranked: Hit[]): number {
  const forms = new Set<string>();
  for (const source of [query, latin]) {
    if (!source) continue;
    const full = softNorm(source);
    if (full) forms.add(full);
    const trimmed = full.split(" ").filter((token) => !QUERY_FILLER.has(token)).join(" ");
    if (trimmed) forms.add(trimmed);
  }
  if (forms.size === 0) return 0;
  return ranked.filter((hit) =>
    [hit.product.name, hit.product.sku].some((value) => forms.has(softNorm(value))),
  ).length;
}

function isAmbiguous(query: string, latin: string, ranked: Hit[]): boolean {
  if (ranked.length < 2) return false;
  // An exact name or SKU code is a decision (aliases are not: "atta" is an alias of one SKU and a word of many), not a guess: "Parle-G" is Parle-G even though
  // "Parle Monaco 100g" also carries the words "parle" and "g".
  if (exactMatches(query, latin, ranked) === 1) return false;
  // SKUs that carry every product word the owner said. Two or more of them (a generic word like
  // "atta" or "dal", or a brand with several packs) means the words alone cannot pick one.
  // One SKU carrying all the words beats partial hits ("fortune atta" is not also "atta").
  for (const source of [query, latin]) {
    const tokens = source ? contentTokens(source).filter((token) => !QUERY_FILLER.has(token)) : [];
    if (tokens.length === 0) continue;
    const covering = ranked.filter((hit) => {
      const pool = softNorm([hit.product.name, hit.product.sku, ...hit.product.aliases].join(" "));
      return tokens.every((token) => pool.includes(token));
    });
    if (covering.length >= 2) return true;
    if (covering.length === 1) return false;
  }
  // No SKU carries all the words (fuzzy, sound-alike or semantic hits): close scores are a coin toss.
  return ranked[0]!.score - ranked[1]!.score + 1e-9 < thresholds.acceptGap;
}

/**
 * The rows worth asking about when a search is ambiguous (same rule as isAmbiguous): the SKUs whose name or SKU code
 * carries every product word (whole words, so "tata" never matches inside another word), or, when none does,
 * the rows scoring within acceptGap of the best. Weak tail hits (other brands, other products) are left out.
 */
export function nearTieRows(query: string, rows: SearchRow[]): SearchRow[] {
  if (rows.length < 2) return rows;
  const tokens = contentTokens(query).filter((token) => !QUERY_FILLER.has(token));
  if (tokens.length > 0) {
    const covering = rows.filter((row) => {
      const words = softNorm(`${row.name} ${row.sku}`).split(/\s+/);
      return tokens.every((token) => words.some((word) => word === token || (token.length >= 3 && word.startsWith(token))));
    });
    if (covering.length > 0) return covering;
  }
  const best = rows[0]!.score;
  return rows.filter((row) => best - row.score + 1e-9 < thresholds.acceptGap);
}

function toRow(hit: Hit): SearchRow {
  const product = hit.product;
  return {
    sku: product.sku,
    name: product.name,
    price_display: `₹${(product.pricePaise / 100).toFixed(2)}`,
    price_paise: product.pricePaise,
    on_hand: product.onHand,
    unit: product.unit,
    supplier_name: product.supplierName,
    active: product.active,
    score: Math.round(hit.score * 100) / 100,
    matched_by: [...hit.by],
    why: hit.why,
  };
}
