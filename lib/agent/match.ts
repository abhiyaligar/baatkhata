import { models } from "../config/models";
import { textModelCall, textModelTimeoutMs } from "../config/timeouts";
import { thresholds } from "../config/thresholds";
import { encode, isSieOutage, score } from "../sie";
import { hasIndicScript, phoneticKey, transliterateIndic } from "./translit";
import { DeadlineError, withDeadline } from "./deadline";
import { canonicalGenericPhrase, genericCategory } from "./generic-words";
import {
  aliasHitScore,
  categoryConflict,
  contentTokens,
  coversPhrase,
  poolTokens,
  rankAliasCandidates,
  rankPhoneticCandidates,
  sharesContentToken,
  softNorm,
} from "./alias-match";

export type CatalogProduct = {
  id: string;
  sku: string;
  name: string;
  aliases: string[];
  unit: string;
  pricePaise: number;
  onHand: number;
  supplierId: string;
  /** products.substitute_group, lower-case trimmed. Same group = same kind of product (atta, milk, brush). */
  substituteGroup?: string | null;
};

export type MatchCandidate = {
  product: CatalogProduct;
  score: number;
};

export type PhraseMatch = {
  kind: "matched" | "ask" | "no_match";
  product: CatalogProduct | null;
  confidence: number | null;
  reason: string;
  candidates: MatchCandidate[];
};

export type QueryRows = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

/** Matching calls should fail fast instead of sitting on the 150s default. */
export const MATCH_CALL = textModelCall;

export class CatalogueError extends Error {
  status = 503;
  constructor(message: string) {
    super(message);
    this.name = "CatalogueError";
  }
}

/**
 * Embed the phrase, take the top 8 by pgvector cosine distance, rerank those 8.
 * Strong lexical alias / fuzzy brand hits win first so rice/biscuit/brush resolve
 * even when embeddings are stale. The chat model is not asked to pick a SKU.
 */
export async function matchPhrase(shopId: string, phrase: string, query: QueryRows): Promise<PhraseMatch> {
  const [result] = await matchPhrases(shopId, [phrase], query);
  return result ?? {
    kind: "no_match",
    product: null,
    confidence: null,
    reason: `no match for "${phrase}"`,
    candidates: [],
  };
}

export type PhraseInput = { phrase: string; normalized?: string | null };

const KIND_RANK = { matched: 2, ask: 1, no_match: 0 } as const;

/**
 * Match each customer phrase and, when the extractor gave one, its normalised Latin
 * form (ಪಾರ್ಲೆ-ಜಿ -> Parle-G). Both go through the same alias + embed + rerank pipeline in one
 * batch and the better result wins (matched over ask over no_match, then confidence); a raw match is never replaced.
 */
export async function matchPhraseInputs(
  shopId: string,
  inputs: PhraseInput[],
  query: QueryRows,
): Promise<PhraseMatch[]> {
  const flat: string[] = [];
  const slots = inputs.map((input) => {
    const raw = flat.push(input.phrase) - 1;
    const alt = input.normalized?.trim();
    const same = !alt || alt.toLowerCase() === input.phrase.trim().toLowerCase();
    return { raw, alt: same ? null : flat.push(alt!) - 1 };
  });
  // Sound-alike transliteration is applied last, so the model's Latin form outranks it.
  const matched = await matchPhrases(shopId, flat, query, { transliterate: false });
  const chosen = slots.map((slot) => {
    const first = matched[slot.raw]!;
    const second = slot.alt == null ? null : matched[slot.alt]!;
    if (!second) return first;
    // The model's Latin form is not grounded in the customer's text, so it never overrides a clean raw match.
    if (first.kind === "matched") return first;
    const a = KIND_RANK[first.kind];
    const b = KIND_RANK[second.kind];
    if (a !== b) return a > b ? first : second;
    return (second.confidence ?? 0) > (first.confidence ?? 0) ? second : first;
  });
  if (!chosen.some((row, index) => row.kind !== "matched" && hasIndicScript(inputs[index]!.phrase))) return chosen;
  const catalogue = await loadCatalogue(shopId, query);
  return chosen.map((row, index) =>
    row.kind === "matched" ? row : (classifyTransliterated(inputs[index]!.phrase, catalogue) ?? row),
  );
}

/**
 * Deterministic check used before the extraction model is skipped for native-script lines:
 * true only when every phrase is a confident accept through aliases or transliteration
 * (same thresholds as the Latin path). Never calls a model. A confirm-style "ask", a
 * no_match, a short sound-alike key or a close two-way call all count as unsure.
 */
export async function rulesMatchConfidently(shopId: string, phrases: string[], query: QueryRows): Promise<boolean> {
  if (phrases.length === 0) return false;
  const catalogue = await loadCatalogue(shopId, query);
  if (catalogue.length === 0) return false;
  return phrases.every((phrase) => {
    const hit = classifyAliasScores(phrase, catalogue) ?? classifyTransliterated(phrase, catalogue);
    return hit?.kind === "matched";
  });
}

/**
 * Lexical alias pass first, then batch-embed leftovers and rerank in parallel.
 * One encode round-trip for phrases that need the vector path.
 */
export async function matchPhrases(
  shopId: string,
  phrases: string[],
  query: QueryRows,
  options: { transliterate?: boolean } = {},
): Promise<PhraseMatch[]> {
  if (phrases.length === 0) return [];
  const transliterate = options.transliterate !== false;
  await assertCatalogueReady(shopId, query);

  const catalogue = await loadCatalogue(shopId, query);
  const results: Array<PhraseMatch | null> = phrases.map(
    (phrase) => classifyAliasScores(phrase, catalogue) ?? (transliterate ? classifyTransliterated(phrase, catalogue) : null),
  );
  const pending = phrases
    .map((phrase, index) => ({ phrase, index }))
    .filter((row) => results[row.index] == null);
  if (pending.length === 0) {
    return results.map((row, index) => row ?? noMatch(phrases[index]!));
  }

  let vectors: number[][];
  try {
    vectors = await withDeadline(
      encode(
        models.embed,
        pending.map((row) => row.phrase),
        MATCH_CALL,
      ),
      textModelTimeoutMs,
      "embedding",
    );
  } catch (err) {
    // Slow or down embedding model: the lexical pass already ran, leave these as no_match
    // so the order asks about them instead of failing the whole message.
    if (isSieOutage(err) || err instanceof DeadlineError) return results.map((row, index) => row ?? noMatch(phrases[index]!));
    throw err;
  }
  if (vectors.length !== pending.length) {
    throw new CatalogueError("The embedding model returned the wrong number of vectors.");
  }

  await Promise.all(
    pending.map(async (row, vectorIndex) => {
      const vector = vectors[vectorIndex] ?? [];
      if (vector.length === 0) {
        throw new CatalogueError("The embedding model returned an empty vector.");
      }
      try {
        const viaVector = await matchFromVector(shopId, row.phrase, vector, query);
        results[row.index] = askForGenericWord(row.phrase, viaVector, catalogue);
      } catch (err) {
        if (isSieOutage(err) || err instanceof DeadlineError) return;
        throw err;
      }
    }),
  );
  return results.map((row, index) => row ?? noMatch(phrases[index]!));
}

async function assertCatalogueReady(shopId: string, query: QueryRows): Promise<void> {
  const counts = await query(
    `SELECT count(*)::int AS products, count(embedding)::int AS embedded
     FROM products WHERE shop_id = $1 AND active = true`,
    [shopId],
  );
  const products = Number(counts[0]?.products ?? 0);
  const embedded = Number(counts[0]?.embedded ?? 0);
  if (products === 0) {
    throw new CatalogueError("The catalogue is empty. Run the seed script.");
  }
  if (embedded === 0) {
    throw new CatalogueError("Product embeddings are missing. Run the seed encode script.");
  }
}

async function loadCatalogue(shopId: string, query: QueryRows): Promise<CatalogProduct[]> {
  const rows = await query(
    `SELECT id, sku, name, aliases, unit, price_paise, on_hand, supplier_id, substitute_group
     FROM products
     WHERE shop_id = $1 AND active = true`,
    [shopId],
  );
  return rows.map(readProduct);
}

function classifyAliasScores(phrase: string, catalogue: CatalogProduct[]): PhraseMatch | null {
  const ranked = rankAliasCandidates(phrase, catalogue).map((row) => {
    const product = catalogue.find((item) => item.id === row.product.id);
    if (!product) return null;
    return { product, score: row.score };
  }).filter((row): row is MatchCandidate => row !== null);
  if (ranked.length === 0) return null;
  const result = classifyScores(phrase, ranked, { allowVectorFallback: true });
  return result ? askForGenericWord(phrase, result, catalogue) : null;
}

/**
 * A bare generic word ("atta", "milk", "dal") that several in-stock SKUs of one kind answer to is not
 * an exact hit on whichever SKU happens to carry the alias: ask which one. A brand or a qualified
 * phrase ("maggi", "sunflower oil", "dove soap") names one SKU and is untouched, and an out-of-stock
 * top pick keeps the hold-and-substitute flow.
 */
const BARE_MILK_WORDS = new Set([
  "milk", "doodh", "dudh", "dood", "haal", "haalu", "paal", "paalu", "paalum", "palu", "pal", "paal", "paalu",
]);

/**
 * The product that anchors the generic check. A match uses its pick. A single-candidate or close "ask"
 * uses its first candidate (the vector path returns those for "oil"). A no_match only counts when the
 * phrase is exactly a substitute group's name ("oil"), anchored on that group's first in-stock SKU.
 */
function genericTop(result: PhraseMatch, tokens: string[], catalogue: CatalogProduct[]): CatalogProduct | null {
  if (result.kind === "matched") return result.product;
  if (result.kind === "ask") return result.product ?? result.candidates[0]?.product ?? null;
  return (
    catalogue.find((item) => {
      if (!item.substituteGroup || item.onHand <= 0) return false;
      const words = contentTokens(item.substituteGroup);
      return words.length > 0 && tokens.every((token) => words.includes(token));
    }) ?? null
  );
}

export function askForGenericWord(
  phrase: string,
  result: PhraseMatch,
  catalogue: CatalogProduct[],
  options: { listBareMilk?: boolean } = {},
): PhraseMatch {
  const tokens = contentTokens(phrase);
  if (tokens.length === 0) return result;
  const top = genericTop(result, tokens, catalogue);
  if (!top || !top.substituteGroup || top.onHand <= 0) return result;
  // Bare milk keeps its default: Amul 1L. Customers say "milk" for the shop's usual packet, and asking
  // every time broke the "2 maggi aur 1 milk" -> "bas" flow. A named brand ("mother dairy milk") still wins by score.
  // A read-only question ("milk hai?") lists both milks instead: nothing is being added, so there is nothing to default.
  if (!options.listBareMilk && tokens.every((token) => BARE_MILK_WORDS.has(token) || genericCategory(token) === "milk")) return result;
  const group = catalogue.filter((item) => item.substituteGroup === top.substituteGroup && item.onHand > 0);
  if (group.length < 2) return result;
  const pools = group.map((item) => new Set(poolTokens(item)));
  // The group's own name ("atta", "dal", "soap") and its spoken forms ("aata", "namak") are category words
  // even when only one SKU carries them as an alias.
  const groupWords = new Set(contentTokens(top.substituteGroup));
  const isGroupWord = (token: string) => {
    if (groupWords.has(token)) return true;
    const category = genericCategory(token);
    return category != null && contentTokens(category).every((word) => groupWords.has(word));
  };
  // A brand phrase that is a whole alias of the top SKU only ("colgate" on Colgate Red, "tata salt") is the
  // shop's usual pick for it. Siblings that merely start with it ("Colgate MaxFresh Gel", "Tata Salt Lite")
  // do not turn it into a question. Pure category words ("atta", "aata") still ask.
  const exactAlias = (item: CatalogProduct, text: string) => item.aliases.some((alias) => softNorm(alias) === text);
  const said = softNorm(tokens.join(" "));
  if (
    !tokens.every(isGroupWord) &&
    exactAlias(top, said) &&
    !group.some((item) => item.id !== top.id && exactAlias(item, said))
  ) {
    return result;
  }
  const isCategory = (token: string) => isGroupWord(token) || pools.filter((pool) => pool.has(token)).length >= 2;
  if (!tokens.every(isCategory)) return result;
  const sharing = tokens.every(isGroupWord)
    ? group
    : group.filter((_, index) => tokens.every((token) => pools[index]!.has(token)));
  if (sharing.length < 2) return result;
  // A clean pick ("atta" is an alias of Aashirvaad) leads; the rest follow by name so the options are the
  // same on every run, whatever order the database returns rows in. A tie ("oil") is all by name.
  const byName = (a: CatalogProduct, b: CatalogProduct) => a.name.localeCompare(b.name, "en");
  // "salt" is an alias of Tata Salt even when "Lay's Classic Salted" made the lexical call close.
  const leads = result.kind === "matched" || exactAlias(top, said);
  const ordered = leads
    ? [top, ...sharing.filter((item) => item.id !== top.id).sort(byName)]
    : [...sharing].sort(byName);
  // The question is decided by the catalogue, not by a weak rerank score: keep every option askable.
  const base = Math.max(result.confidence ?? thresholds.acceptScore, thresholds.acceptScore);
  const candidates = ordered.map((product, index) => ({ product, score: Math.min(base, 0.8) - index * 0.01 }));
  return {
    kind: "ask",
    product: null,
    confidence: candidates[0]!.score,
    reason: `generic "${phrase}": ${ordered.map((item) => item.name).join(" and ")}`,
    candidates,
  };
}

/**
 * Native-script phrase with no alias hit: transliterate it deterministically to Latin and try
 * the lexical pass, then a sound-alike pass. Independent of the model's `normalized` field and of
 * backfilled script aliases.
 */
const MIN_CONFIDENT_PHONETIC_KEY = 3;

function classifyTransliterated(phrase: string, catalogue: CatalogProduct[]): PhraseMatch | null {
  if (!hasIndicScript(phrase)) return null;
  // A generic word in any script ("பால்", "तेल", "பருப்பு") is the English category word, before any
  // sound-alike guess: the coarse sound key would otherwise land on unrelated SKUs ("paal" ~ "foil").
  const canonical = canonicalGenericPhrase(phrase);
  if (canonical !== phrase && !hasIndicScript(canonical)) {
    const generic = classifyAliasScores(canonical, catalogue) ?? askForGenericWord(canonical, noMatch(canonical), catalogue);
    if (generic.kind !== "no_match") return generic;
  }
  const latin = transliterateIndic(phrase);
  if (!latin || hasIndicScript(latin)) return null;
  const lexical = classifyAliasScores(latin, catalogue);
  if (lexical && lexical.kind !== "no_match") return lexical;
  const ranked = rankPhoneticCandidates(latin, catalogue)
    .map((row) => ({ product: catalogue.find((item) => item.id === row.product.id)!, score: row.score }))
    .filter((row) => row.product);
  const top = ranked[0];
  if (!top) return null;
  const second = ranked[1];
  const close = second ? top.score - second.score + 1e-9 < thresholds.acceptGap : false;
  // A short skeleton ("mk", "pn") is too coarse to pick a product silently: confirm with the customer.
  const shortKey = phoneticKey(latin).length < MIN_CONFIDENT_PHONETIC_KEY;
  if (!close && !shortKey) {
    return askForGenericWord(latin, {
      kind: "matched",
      product: top.product,
      confidence: top.score,
      reason: `sounds like ${top.product.name}`,
      candidates: ranked,
    }, catalogue);
  }
  return {
    kind: "ask",
    product: null,
    confidence: top.score,
    reason: second ? `close: ${top.product.name} and ${second.product.name}` : `short sound key, confirm ${top.product.name}`,
    candidates: ranked,
  };
}

function noMatch(phrase: string): PhraseMatch {
  return {
    kind: "no_match",
    product: null,
    confidence: null,
    reason: `no match for "${phrase}"`,
    candidates: [],
  };
}

async function matchFromVector(
  shopId: string,
  phrase: string,
  vector: number[],
  query: QueryRows,
): Promise<PhraseMatch> {
  const literal = `[${vector.map((value) => {
    if (!Number.isFinite(value)) throw new CatalogueError("The embedding model returned a non-finite value.");
    return value.toString();
  }).join(",")}]`;

  let rows: Array<Record<string, unknown>>;
  try {
    rows = await query(
      `SELECT id, sku, name, aliases, unit, price_paise, on_hand, supplier_id, substitute_group
       FROM products
       WHERE shop_id = $1 AND active = true AND embedding IS NOT NULL
       ORDER BY embedding <=> $2::vector
       LIMIT 8`,
      [shopId, literal],
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (/dimension|vector/i.test(message)) {
      throw new CatalogueError(
        "Embedding width does not match products.embedding. Seed with the same model and do not guess a second width.",
      );
    }
    throw err;
  }
  const shortlist = rows.map(readProduct);
  if (shortlist.length === 0) {
    return {
      kind: "no_match",
      product: null,
      confidence: null,
      reason: `no match for "${phrase}"`,
      candidates: [],
    };
  }

  const scored = await withDeadline(
    score(
      models.rerank,
      phrase,
      shortlist.map((product) => ({
        id: product.id,
        text: `${product.name}. Aliases: ${product.aliases.join(", ")}. Unit ${product.unit}. SKU ${product.sku}.`,
      })),
      MATCH_CALL,
    ),
    textModelTimeoutMs,
    "rerank",
  );
  const byId = new Map(shortlist.map((product) => [product.id, product]));
  const candidates = scored
    .map((row) => {
      const product = row.itemId ? byId.get(row.itemId) : undefined;
      if (!product || !Number.isFinite(row.score)) return null;
      return { product, score: row.score };
    })
    .filter((row): row is MatchCandidate => row !== null);
  if (candidates.length === 0) {
    return {
      kind: "no_match",
      product: null,
      confidence: null,
      reason: `no match for "${phrase}"`,
      candidates: [],
    };
  }
  const normalized = normalizeScores(candidates);
  return classifyScores(phrase, normalized) ?? noMatch(phrase);
}

export function classifyScores(
  phrase: string,
  candidates: MatchCandidate[],
  options: { allowVectorFallback?: boolean } = {},
): PhraseMatch | null {
  // Packing-only queries ("one pack") and vector near-misses with no product-token
  // overlap ("milk" → Maggi/pins) must not become a SKU pick or clarification.
  if (contentTokens(phrase).length === 0) {
    return { kind: "no_match", product: null, confidence: null, reason: `no match for "${phrase}"`, candidates: [] };
  }
  const ranked = candidates
    .filter((row) => sharesContentToken(phrase, row.product))
    // "toothbrush colgate wala" never offers Colgate toothpaste: a category word excludes other categories.
    .filter((row) => !categoryConflict(phrase, row.product))
    .sort((a, b) => b.score - a.score);
  const top = ranked[0];
  const second = ranked[1];
  if (!top) {
    if (options.allowVectorFallback) return null;
    return { kind: "no_match", product: null, confidence: null, reason: `no match for "${phrase}"`, candidates: [] };
  }
  const gap = second ? top.score - second.score : Number.POSITIVE_INFINITY;
  // One SKU carries every word the customer said and the runner-up does not ("colgate" + "toothbrush",
  // "dove soap"): the extra words decided it, so it is not a close call.
  const onlyFullCover =
    second != null &&
    top.score + 1e-9 >= thresholds.acceptScore &&
    coversPhrase(phrase, top.product) &&
    !ranked.slice(1).some((row) => coversPhrase(phrase, row.product));
  const close = second ? gap + 1e-9 < thresholds.acceptGap && !onlyFullCover : false;
  if (top.score + 1e-9 < thresholds.askScore) {
    if (options.allowVectorFallback) return null;
    return {
      kind: "no_match",
      product: null,
      confidence: top.score,
      reason: `no match for "${phrase}"`,
      candidates: ranked,
    };
  }
  // Lexical path: mid scores still try embeddings. Vector path: ask / accept here.
  if (top.score + 1e-9 < thresholds.acceptScore) {
    if (options.allowVectorFallback) return null;
  } else if (!close) {
    return {
      kind: "matched",
      product: top.product,
      confidence: top.score,
      reason: matchReason(phrase, top.product),
      candidates: ranked,
    };
  }
  const optionsAsk = second && second.score + 1e-9 >= thresholds.askScore ? [top, second] : [top];
  const names = optionsAsk.map((row) => row.product.name).join(" and ");
  return {
    kind: "ask",
    product: null,
    confidence: top.score,
    reason: `close: ${names}`,
    candidates: ranked,
  };
}

function normalizeScores(candidates: MatchCandidate[]): MatchCandidate[] {
  const outside = candidates.some((row) => row.score < 0 || row.score > 1);
  if (!outside) return candidates;
  return candidates.map((row) => ({ ...row, score: 1 / (1 + Math.exp(-row.score)) }));
}

export function matchReason(phrase: string, product: CatalogProduct): string {
  const alias = bestAlias(phrase, product);
  if (alias) return `alias ${alias}`;
  return `name ${product.name}`;
}

function bestAlias(phrase: string, product: CatalogProduct): string | null {
  let best: { alias: string; score: number } | null = null;
  for (const alias of product.aliases) {
    const score = aliasHitScore(phrase, alias);
    if (!best || score > best.score) best = { alias, score };
  }
  const nameScore = aliasHitScore(phrase, product.name);
  if ((!best || nameScore > best.score) && nameScore > 0 && softNorm(product.name)) {
    return null;
  }
  if (!best || best.score <= 0) return product.aliases[0] ?? null;
  return best.alias;
}

export function readProduct(row: Record<string, unknown>): CatalogProduct {
  return {
    id: String(row.id),
    sku: String(row.sku),
    name: String(row.name),
    aliases: textArray(row.aliases),
    unit: String(row.unit ?? ""),
    pricePaise: Math.round(Number(row.price_paise ?? 0)),
    onHand: Number(row.on_hand ?? 0),
    supplierId: String(row.supplier_id),
    substituteGroup: typeof row.substitute_group === "string" && row.substitute_group.trim() ? row.substitute_group.trim().toLowerCase() : null,
  };
}

function textArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string" && value.startsWith("{") && value.endsWith("}")) {
    const body = value.slice(1, -1).trim();
    if (!body) return [];
    return body.split(",").map((part) => part.trim().replace(/^"|"$/g, "")).filter(Boolean);
  }
  return [];
}
