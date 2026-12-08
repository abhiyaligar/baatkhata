/**
 * Owner catalogue writes: create/update SKUs with ledger + embedding.
 */
import { models } from "./config/models";
import { getPool } from "./db";
import { likePattern } from "./pagination";
import { HttpError } from "./http-error";
import { withScriptVariants } from "./agent/script-variants";
import { encode } from "./sie";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;

export type ProductInput = {
  sku?: string;
  name?: string;
  aliases?: string[];
  unit?: string;
  price_paise?: number;
  price_rupees?: number;
  /** Optional unit cost in paise for margin reporting. Null clears it. */
  cost_paise?: number | null;
  on_hand?: number;
  safety_days?: number;
  supplier_id?: string;
  active?: boolean;
  /** Staple family for OOS brand alternatives, e.g. rice / milk / soap. */
  substitute_group?: string | null;
};

/** Where a catalogue/stock write came from — recorded on action_log. */
export type CatalogueWriteSource = "manual" | "catalogue_ai" | "owner_ai_ops";

export type CatalogueWriteOptions = {
  source?: CatalogueWriteSource;
  skipActionLog?: boolean;
};

function assertUuid(value: string, label: string): void {
  if (!UUID_RE.test(value)) throw new HttpError(400, `${label} must be a uuid`);
}

async function query(sql: string, params: unknown[] = []): Promise<Row[]> {
  const result = await getPool().query(sql, params);
  return result.rows;
}

function textArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

function uniquePhrases(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const trimmed = value?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function meanUnit(vectors: number[][]): number[] {
  const width = vectors[0]!.length;
  const sum = new Array<number>(width).fill(0);
  for (const vector of vectors) {
    for (let i = 0; i < width; i += 1) sum[i]! += vector[i]!;
  }
  const count = vectors.length;
  for (let i = 0; i < width; i += 1) sum[i]! /= count;
  const norm = Math.sqrt(sum.reduce((acc, value) => acc + value * value, 0)) || 1;
  return sum.map((value) => value / norm);
}

function vectorLiteral(vector: number[]): string {
  return `[${vector
    .map((value) => {
      if (!Number.isFinite(value)) throw new HttpError(502, "Embedding contained a non-finite value.");
      return value.toString();
    })
    .join(",")}]`;
}

async function embedPhrases(phrases: string[]): Promise<string | null> {
  const unique = uniquePhrases(phrases);
  if (unique.length === 0) return null;
  const vectors = await encode(models.embed, unique);
  if (vectors.length === 0 || vectors.some((row) => row.length === 0)) {
    throw new HttpError(502, "SIE encode returned an empty vector.");
  }
  return vectorLiteral(meanUnit(vectors));
}

function normalizeSubstituteGroup(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed.slice(0, 32) : null;
}

function productDto(row: Row): Record<string, unknown> {
  const price = Math.round(Number(row.price_paise ?? 0));
  return {
    id: String(row.id),
    shop_id: String(row.shop_id),
    supplier_id: String(row.supplier_id),
    sku: String(row.sku),
    name: String(row.name),
    aliases: textArray(row.aliases),
    unit: String(row.unit),
    price_paise: price,
    price_display: `₹${(price / 100).toFixed(2)}`,
    on_hand: Number(row.on_hand ?? 0),
    safety_days: Number(row.safety_days ?? 0),
    active: row.active !== false && row.active !== "f",
    substitute_group: normalizeSubstituteGroup(row.substitute_group),
    supplier_name: row.supplier_name ? String(row.supplier_name) : null,
    has_embedding: row.embedding != null,
  };
}

function parsePricePaise(input: ProductInput): number | undefined {
  if (typeof input.price_paise === "number" && Number.isFinite(input.price_paise)) {
    const paise = Math.round(input.price_paise);
    if (paise < 0) throw new HttpError(400, "price_paise must be >= 0");
    return paise;
  }
  if (typeof input.price_rupees === "number" && Number.isFinite(input.price_rupees)) {
    if (input.price_rupees < 0) throw new HttpError(400, "price_rupees must be >= 0");
    return Math.round(input.price_rupees * 100);
  }
  return undefined;
}

function parseAliases(input: ProductInput, name: string): string[] {
  const aliases = uniquePhrases([...(input.aliases ?? []), name]);
  if (aliases.length === 0) throw new HttpError(400, "At least one alias is required");
  return aliases;
}

async function defaultSupplierId(shopId: string, preferred?: string | null): Promise<string> {
  if (preferred) {
    assertUuid(preferred, "supplier_id");
    const rows = await query(`SELECT id FROM suppliers WHERE id = $1 AND shop_id = $2 AND active = true`, [
      preferred,
      shopId,
    ]);
    if (rows.length === 0) throw new HttpError(400, "supplier_id was not found for this shop");
    return String(rows[0]!.id);
  }
  const rows = await query(
    `SELECT id FROM suppliers WHERE shop_id = $1 AND active = true ORDER BY name ASC, id ASC LIMIT 1`,
    [shopId],
  );
  if (rows.length === 0) throw new HttpError(400, "Add a vendor before creating a SKU");
  return String(rows[0]!.id);
}

export type ProductListOptions = { limit?: number; offset?: number; q?: string };

/** One page of products, optionally filtered by a name/sku/alias search term, plus the total match count. */
export async function listProductsPage(
  shopId: string,
  options: ProductListOptions & { limit: number; offset: number },
): Promise<{ items: Array<Record<string, unknown>>; total: number }> {
  assertUuid(shopId, "shop_id");
  const term = options.q?.trim() ?? "";
  const params: unknown[] = [shopId];
  let where = "p.shop_id = $1";
  if (term) {
    params.push(likePattern(term));
    where += ` AND (p.name ILIKE $2 OR p.sku ILIKE $2 OR EXISTS (SELECT 1 FROM unnest(p.aliases) a WHERE a ILIKE $2))`;
  }
  const counted = await query(`SELECT count(*)::int AS total FROM products p WHERE ${where}`, params);
  const rows = await query(
    `SELECT p.id, p.shop_id, p.supplier_id, p.sku, p.name, p.aliases, p.unit, p.price_paise,
            p.on_hand, p.safety_days, p.active, p.substitute_group, p.embedding, s.name AS supplier_name
     FROM products p
     JOIN suppliers s ON s.id = p.supplier_id
     WHERE ${where}
     ORDER BY p.sku ASC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, options.limit, options.offset],
  );
  return { items: rows.map(productDto), total: Number(counted[0]?.total ?? 0) };
}

export async function listProducts(shopId: string): Promise<Array<Record<string, unknown>>> {
  assertUuid(shopId, "shop_id");
  const rows = await query(
    `SELECT p.id, p.shop_id, p.supplier_id, p.sku, p.name, p.aliases, p.unit, p.price_paise,
            p.on_hand, p.safety_days, p.active, p.substitute_group, p.embedding, s.name AS supplier_name
     FROM products p
     JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.shop_id = $1
     ORDER BY p.sku ASC`,
    [shopId],
  );
  return rows.map(productDto);
}

export async function getProductBySku(shopId: string, sku: string): Promise<Record<string, unknown>> {
  assertUuid(shopId, "shop_id");
  const trimmed = sku.trim();
  if (!trimmed) throw new HttpError(400, "sku is required");
  const rows = await query(
    `SELECT p.id, p.shop_id, p.supplier_id, p.sku, p.name, p.aliases, p.unit, p.price_paise,
            p.on_hand, p.safety_days, p.active, p.substitute_group, p.embedding, s.name AS supplier_name
     FROM products p
     JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.shop_id = $1 AND p.sku = $2`,
    [shopId, trimmed],
  );
  if (rows.length === 0) throw new HttpError(404, "Product not found");
  return productDto(rows[0]!);
}

export function missingCreateFields(input: ProductInput): string[] {
  const missing: string[] = [];
  if (!input.sku?.trim()) missing.push("sku");
  if (!input.name?.trim()) missing.push("name");
  if (parsePricePaise(input) == null) missing.push("price_rupees");
  return missing;
}

function undoSnapshot(product: Record<string, unknown>): Record<string, unknown> {
  return {
    sku: String(product.sku),
    name: String(product.name),
    aliases: textArray(product.aliases),
    unit: String(product.unit),
    price_paise: Number(product.price_paise ?? 0),
    on_hand: Number(product.on_hand ?? 0),
    safety_days: Number(product.safety_days ?? 0),
    supplier_id: String(product.supplier_id),
    active: product.active !== false && product.active !== "f",
    substitute_group: normalizeSubstituteGroup(product.substitute_group),
  };
}

export async function createProduct(
  shopId: string,
  input: ProductInput,
  options: CatalogueWriteOptions = {},
): Promise<Record<string, unknown>> {
  assertUuid(shopId, "shop_id");
  const missing = missingCreateFields(input);
  if (missing.length > 0) {
    throw new HttpError(400, `Missing required fields: ${missing.join(", ")}`);
  }
  const source: CatalogueWriteSource =
    options.source === "catalogue_ai" || options.source === "owner_ai_ops"
      ? options.source
      : "manual";
  const sku = input.sku!.trim().toUpperCase();
  const name = input.name!.trim();
  const baseAliases = parseAliases(input, name);
  const unit = (input.unit?.trim() || "pcs").slice(0, 32);
  const pricePaise = parsePricePaise(input)!;
  const onHand = Number.isFinite(Number(input.on_hand)) ? Math.max(0, Number(input.on_hand)) : 0;
  const safetyDays = Number.isFinite(Number(input.safety_days))
    ? Math.max(0, Math.round(Number(input.safety_days)))
    : 3;
  const supplierId = await defaultSupplierId(shopId, input.supplier_id ?? null);
  const substituteGroup =
    input.substitute_group === undefined ? null : normalizeSubstituteGroup(input.substitute_group);
  // Best-effort: hi/kn/ta/te/ml name variants. Never blocks creation on SIE failure.
  const aliases = (await withScriptVariants(name, baseAliases)).aliases;
  const embedding = await embedPhrases([name, ...aliases]);

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const inserted = await client.query(
      `INSERT INTO products (
         shop_id, supplier_id, sku, name, aliases, unit, price_paise, on_hand, safety_days, embedding, active, substitute_group
       ) VALUES ($1, $2, $3, $4, $5::text[], $6, $7, $8, $9, $10::vector, true, $11)
       RETURNING id`,
      [shopId, supplierId, sku, name, aliases, unit, pricePaise, onHand, safetyDays, embedding, substituteGroup],
    );
    const productId = String(inserted.rows[0].id);
    if (onHand > 0) {
      await client.query(
        `INSERT INTO stock_ledger (product_id, delta, reason, order_id)
         VALUES ($1, $2::numeric, 'seed', NULL)`,
        [productId, onHand],
      );
    }
    if (!options.skipActionLog) {
      await client.query(
        `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'sku_created', $2::jsonb)`,
        [
          shopId,
          JSON.stringify({
            sku,
            name,
            price_paise: pricePaise,
            on_hand: onHand,
            source,
            undo: { kind: "sku_created", sku },
          }),
        ],
      );
      if (onHand > 0) {
        await client.query(
          `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'stock_adjusted', $2::jsonb)`,
          [
            shopId,
            JSON.stringify({
              sku,
              delta: onHand,
              on_hand: onHand,
              reason: "seed",
              source,
            }),
          ],
        );
      }
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    const message = err instanceof Error ? err.message : String(err);
    if (/products_shop_sku_unique|duplicate key/i.test(message)) {
      throw new HttpError(409, `SKU ${sku} already exists`);
    }
    throw err;
  } finally {
    client.release();
  }
  return getProductBySku(shopId, sku);
}

export type BulkImportItem = ProductInput & { sku: string; name: string };

export type BulkImportResult = {
  created: Array<Record<string, unknown>>;
  failed: Array<{ sku: string; error: string }>;
};

export async function bulkCreateProducts(shopId: string, items: BulkImportItem[]): Promise<BulkImportResult> {
  assertUuid(shopId, "shop_id");
  if (!Array.isArray(items) || items.length === 0) {
    throw new HttpError(400, "items must be a non-empty array");
  }
  if (items.length > 40) throw new HttpError(400, "Bulk import is limited to 40 SKUs per call");

  const created: Array<Record<string, unknown>> = [];
  const failed: Array<{ sku: string; error: string }> = [];

  for (const item of items) {
    const skuLabel = typeof item.sku === "string" && item.sku.trim() ? item.sku.trim().toUpperCase() : "(missing sku)";
    try {
      const product = await createProduct(shopId, item, { source: "catalogue_ai", skipActionLog: true });
      created.push(product);
    } catch (err) {
      const message = err instanceof HttpError ? err.message : err instanceof Error ? err.message : "Create failed";
      failed.push({ sku: skuLabel, error: message });
    }
  }

  if (created.length > 0) {
    await query(
      `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'sku_bulk_import', $2::jsonb)`,
      [
        shopId,
        JSON.stringify({
          created_skus: created.map((row) => String(row.sku)),
          failed,
          source: "catalogue_ai",
          undo: { kind: "sku_bulk_import", skus: created.map((row) => String(row.sku)) },
        }),
      ],
    );
  }

  return { created, failed };
}

export async function updateProduct(
  shopId: string,
  sku: string,
  input: ProductInput,
  options: CatalogueWriteOptions = {},
): Promise<Record<string, unknown>> {
  assertUuid(shopId, "shop_id");
  const existing = await getProductBySku(shopId, sku);
  const productId = String(existing.id);
  const source: CatalogueWriteSource =
    options.source === "catalogue_ai" || options.source === "owner_ai_ops"
      ? options.source
      : "manual";
  const before = undoSnapshot(existing);

  let nextName = String(existing.name);
  let nextAliases = textArray(existing.aliases);
  let reembed = false;
  const sets: string[] = [];
  const params: unknown[] = [];
  const patch: Record<string, unknown> = {};

  const add = (column: string, value: unknown, cast = "") => {
    params.push(value);
    sets.push(`${column} = $${params.length}${cast}`);
  };

  if (typeof input.name === "string" && input.name.trim()) {
    nextName = input.name.trim();
    add("name", nextName);
    patch.name = nextName;
    reembed = true;
  }
  if (input.aliases) {
    nextAliases = parseAliases({ aliases: input.aliases }, nextName);
    add("aliases", nextAliases, "::text[]");
    patch.aliases = nextAliases;
    reembed = true;
  } else if (reembed) {
    nextAliases = parseAliases({ aliases: nextAliases }, nextName);
    add("aliases", nextAliases, "::text[]");
    patch.aliases = nextAliases;
  }
  if (typeof input.unit === "string" && input.unit.trim()) {
    const unit = input.unit.trim().slice(0, 32);
    add("unit", unit);
    patch.unit = unit;
  }
  const price = parsePricePaise(input);
  if (price != null) {
    add("price_paise", price);
    patch.price_paise = price;
  }
  if (input.cost_paise === null || (typeof input.cost_paise === "number" && Number.isFinite(input.cost_paise))) {
    const cost = input.cost_paise === null ? null : Math.round(input.cost_paise);
    if (cost !== null && cost < 0) throw new HttpError(400, "cost_paise must be >= 0");
    add("cost_paise", cost);
    patch.cost_paise = cost;
    // An owner-saved cost (or an explicit clear) is no longer the migration 027 placeholder.
    add("cost_is_placeholder", false);
  }
  if (typeof input.safety_days === "number" && Number.isFinite(input.safety_days)) {
    const safety = Math.max(0, Math.round(input.safety_days));
    add("safety_days", safety);
    patch.safety_days = safety;
  }
  if (typeof input.active === "boolean") {
    add("active", input.active);
    patch.active = input.active;
  }
  if (typeof input.supplier_id === "string" && input.supplier_id.trim()) {
    const supplierId = await defaultSupplierId(shopId, input.supplier_id.trim());
    add("supplier_id", supplierId);
    patch.supplier_id = supplierId;
  }
  if (input.substitute_group !== undefined) {
    const group = normalizeSubstituteGroup(input.substitute_group);
    add("substitute_group", group);
    patch.substitute_group = group;
  }
  let nextSku = String(existing.sku);
  if (typeof input.sku === "string" && input.sku.trim()) {
    nextSku = input.sku.trim().toUpperCase();
    if (nextSku !== String(existing.sku)) {
      add("sku", nextSku);
      patch.sku = nextSku;
    }
  }
  if (reembed) {
    const embedding = await embedPhrases([nextName, ...nextAliases]);
    if (embedding) add("embedding", embedding, "::vector");
  }

  const previousOnHand = Number(existing.on_hand);
  const onHandDelta =
    typeof input.on_hand === "number" && Number.isFinite(input.on_hand)
      ? Math.max(0, Number(input.on_hand)) - previousOnHand
      : null;

  if (sets.length === 0 && (onHandDelta == null || onHandDelta === 0)) {
    throw new HttpError(400, "No product fields to update");
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (sets.length > 0) {
      params.push(productId);
      await client.query(`UPDATE products SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
    }
    let nextOnHand = previousOnHand;
    if (onHandDelta != null && onHandDelta !== 0) {
      await client.query(`SELECT id FROM products WHERE id = $1 FOR UPDATE`, [productId]);
      await client.query(`UPDATE products SET on_hand = on_hand + $1::numeric WHERE id = $2`, [
        onHandDelta,
        productId,
      ]);
      await client.query(
        `INSERT INTO stock_ledger (product_id, delta, reason, order_id)
         VALUES ($1, $2::numeric, 'owner_adjust', NULL)`,
        [productId, onHandDelta],
      );
      nextOnHand = previousOnHand + onHandDelta;
      patch.on_hand = nextOnHand;
      patch.on_hand_delta = onHandDelta;
    }
    if (!options.skipActionLog) {
      if (Object.keys(patch).length > 0) {
        await client.query(
          `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'sku_updated', $2::jsonb)`,
          [
            shopId,
            JSON.stringify({
              sku: existing.sku,
              next_sku: nextSku,
              patch,
              source,
              undo: { kind: "sku_updated", sku: nextSku, before },
            }),
          ],
        );
      }
      if (onHandDelta != null && onHandDelta !== 0) {
        await client.query(
          `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'stock_adjusted', $2::jsonb)`,
          [
            shopId,
            JSON.stringify({
              sku: nextSku,
              delta: onHandDelta,
              on_hand: nextOnHand,
              reason: "owner_adjust",
              source,
            }),
          ],
        );
      }
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    const message = err instanceof Error ? err.message : String(err);
    if (/products_shop_sku_unique|duplicate key/i.test(message)) {
      throw new HttpError(409, "That SKU code is already in use");
    }
    throw err;
  } finally {
    client.release();
  }

  return getProductBySku(shopId, nextSku);
}

async function deactivateSku(shopId: string, sku: string): Promise<Record<string, unknown> | null> {
  try {
    return await updateProduct(shopId, sku, { active: false }, { source: "catalogue_ai", skipActionLog: true });
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return null;
    throw err;
  }
}

async function markActionUndone(actionId: string): Promise<void> {
  await query(
    `UPDATE action_log
     SET detail = coalesce(detail, '{}'::jsonb) || jsonb_build_object('undone', true, 'undone_at', $2::text)
     WHERE id = $1`,
    [actionId, new Date().toISOString()],
  );
}

export async function bulkSetSubstituteGroups(
  shopId: string,
  updates: Array<{ sku: string; substitute_group: string | null }>,
): Promise<{ updated: string[]; errors: Array<{ sku: string; error: string }> }> {
  assertUuid(shopId, "shop_id");
  if (!Array.isArray(updates) || updates.length === 0) {
    throw new HttpError(400, "updates must be a non-empty array");
  }
  if (updates.length > 40) throw new HttpError(400, "Update at most 40 SKUs per call");

  const updated: string[] = [];
  const errors: Array<{ sku: string; error: string }> = [];
  for (const row of updates) {
    const sku = typeof row.sku === "string" ? row.sku.trim() : "";
    if (!sku) {
      errors.push({ sku: "(missing)", error: "sku is required" });
      continue;
    }
    try {
      await updateProduct(
        shopId,
        sku,
        { substitute_group: row.substitute_group },
        { source: "catalogue_ai", skipActionLog: true },
      );
      updated.push(sku.toUpperCase());
    } catch (err) {
      errors.push({ sku, error: err instanceof Error ? err.message : "failed" });
    }
  }

  if (updated.length > 0) {
    await query(
      `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'sku_updated', $2::jsonb)`,
      [
        shopId,
        JSON.stringify({
          bulk_substitute_groups: updated,
          source: "catalogue_ai",
        }),
      ],
    );
  }

  return { updated, errors };
}

/** Changes older than this are never undone automatically; the owner edits the product by hand instead. */
export const UNDO_MAX_AGE_HOURS = 24;

const UNDO_FIELDS = ["sku", "name", "aliases", "unit", "price_paise", "safety_days", "supplier_id", "active", "substitute_group"] as const;

export type UndoOptions = {
  /** "price" limits undo to the newest price change. Omit for the newest change of any kind. */
  only?: "price";
  /** The action the owner saw in the confirm text. Undo refuses if the newest candidate is a different one. */
  actionId?: string;
};

export type UndoChange = { field: string; current: unknown; restored: unknown };

export type UndoPlan = {
  action_id: string;
  action: string;
  kind: string;
  sku: string | null;
  summary: string;
  changes: UndoChange[];
  warnings: string[];
  /** Fields passed to updateProduct when the plan runs (sku_updated only). */
  patch: ProductInput;
};

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function showUndoValue(field: string, value: unknown): string {
  if (field === "price_paise") return `₹${(Number(value) / 100).toFixed(2)}`;
  if (field === "on_hand") return String(value);
  if (Array.isArray(value)) return value.join(", ") || "none";
  if (value === null || value === undefined || value === "") return "none";
  return String(value);
}

function undoFieldLabel(field: string): string {
  return field === "price_paise" ? "price" : field === "on_hand" ? "stock" : field.replace(/_/g, " ");
}

/** Builds what an undo would do right now without changing anything. Throws 404 when nothing qualifies and 409 when the change is too old or already matches. */
export async function previewUndoLastCatalogueChange(shopId: string, options: UndoOptions = {}): Promise<UndoPlan> {
  assertUuid(shopId, "shop_id");
  const rows = await query(
    `SELECT id, action, detail, created_at
     FROM action_log
     WHERE shop_id = $1
       AND action IN ('sku_created', 'sku_updated', 'sku_linked', 'sku_bulk_import')
       AND coalesce((detail->>'undone')::boolean, false) = false
       AND detail ? 'undo'
     ORDER BY created_at DESC
     LIMIT 50`,
    [shopId],
  );

  for (const row of rows) {
    const action = String(row.action);
    const detail = (row.detail ?? {}) as Record<string, unknown>;
    const undo = (detail.undo ?? {}) as Record<string, unknown>;
    const kind = typeof undo.kind === "string" ? undo.kind : action;
    const patchDetail = (detail.patch ?? {}) as Record<string, unknown>;
    const touched = UNDO_FIELDS.filter((field) => field in patchDetail);
    const stockDelta = typeof patchDetail.on_hand_delta === "number" ? patchDetail.on_hand_delta : null;

    if (kind === "sku_updated") {
      // Rows from before patches were logged cannot say which fields they touched, so they are not undone.
      const fields = options.only === "price" ? touched.filter((field) => field === "price_paise") : touched;
      const withStock = options.only === "price" ? null : stockDelta;
      if (fields.length === 0 && (withStock == null || withStock === 0)) continue;
      return planUpdatedUndo(shopId, row, detail, undo, fields, withStock);
    }
    if (options.only === "price") continue;
    return planStructuralUndo(row, detail, undo, kind);
  }
  throw new HttpError(404, options.only === "price" ? "No price change to undo" : "Nothing to undo");
}

function assertUndoAge(row: Row): void {
  const created = new Date(row.created_at as string | Date).getTime();
  if (Number.isFinite(created) && Date.now() - created > UNDO_MAX_AGE_HOURS * 3_600_000) {
    throw new HttpError(
      409,
      `The last change is more than ${UNDO_MAX_AGE_HOURS} hours old, so I will not undo it automatically. Edit the product directly instead.`,
    );
  }
}

function planStructuralUndo(row: Row, detail: Record<string, unknown>, undo: Record<string, unknown>, kind: string): UndoPlan {
  assertUndoAge(row);
  const base = { action_id: String(row.id), action: String(row.action), kind, changes: [], warnings: [], patch: {} as ProductInput };
  if (kind === "sku_created") {
    const sku = String(undo.sku ?? detail.sku ?? "").trim();
    if (!sku) throw new HttpError(400, "Undo snapshot is missing sku");
    return { ...base, sku, summary: `Deactivate the SKU ${sku} that was just created` };
  }
  if (kind === "sku_bulk_import") {
    const count = Array.isArray(undo.skus) ? undo.skus.length : 0;
    return { ...base, sku: null, summary: `Deactivate ${count} SKUs from the last bulk import` };
  }
  if (kind === "sku_linked") {
    const sku = String(undo.sku ?? "").trim();
    if (!sku || !String(undo.previous_supplier_id ?? "").trim()) throw new HttpError(400, "Undo snapshot is missing vendor link details");
    return { ...base, sku, summary: `Move ${sku} back to its previous vendor` };
  }
  throw new HttpError(400, `Cannot undo action kind ${kind}`);
}

async function planUpdatedUndo(
  shopId: string,
  row: Row,
  detail: Record<string, unknown>,
  undo: Record<string, unknown>,
  fields: readonly (typeof UNDO_FIELDS)[number][],
  stockDelta: number | null,
): Promise<UndoPlan> {
  assertUndoAge(row);
  const before = (undo.before ?? {}) as Record<string, unknown>;
  const patchDetail = (detail.patch ?? {}) as Record<string, unknown>;
  const currentSku = String(undo.sku ?? detail.sku ?? "").trim();
  if (!currentSku) throw new HttpError(400, "Undo snapshot is missing sku");
  const current = await getProductBySku(shopId, currentSku);
  const changes: UndoChange[] = [];
  const warnings: string[] = [];
  const patch: Record<string, unknown> = {};

  for (const field of fields) {
    const now = field === "aliases" ? textArray(current.aliases) : current[field];
    const restored = before[field];
    if (restored === undefined || sameValue(now, restored)) continue;
    if (!sameValue(now, patchDetail[field])) warnings.push(`${undoFieldLabel(field)} was changed again after that edit`);
    changes.push({ field, current: now, restored });
    patch[field] = restored;
  }

  if (stockDelta != null && stockDelta !== 0) {
    const onHand = Number(current.on_hand ?? 0);
    const restoredStock = onHand - stockDelta;
    if (restoredStock < 0) {
      throw new HttpError(
        409,
        `Stock for ${currentSku} has moved since that change (now ${onHand}), so reversing ${stockDelta > 0 ? "+" : ""}${stockDelta} is not safe. Set the stock directly instead.`,
      );
    }
    if (typeof patchDetail.on_hand === "number" && patchDetail.on_hand !== onHand) {
      warnings.push(`stock moved since then (was ${patchDetail.on_hand}, now ${onHand}); only the ${stockDelta > 0 ? "+" : ""}${stockDelta} from that change is reversed`);
    }
    changes.push({ field: "on_hand", current: onHand, restored: restoredStock });
    patch.on_hand = restoredStock;
  }

  if (changes.length === 0) {
    throw new HttpError(409, `${currentSku} already has the values from before that change, so there is nothing to undo.`);
  }
  const name = String(current.name ?? currentSku);
  const parts = changes.map((c) => `${undoFieldLabel(c.field)} ${showUndoValue(c.field, c.current)} → ${showUndoValue(c.field, c.restored)}`);
  const summary =
    `Undo on ${name} (${currentSku}): ${parts.join("; ")}` +
    (warnings.length > 0 ? `. Note: ${warnings.join("; ")}` : "");
  return {
    action_id: String(row.id),
    action: "sku_updated",
    kind: "sku_updated",
    sku: currentSku,
    summary,
    changes,
    warnings,
    patch: patch as ProductInput,
  };
}

export async function undoLastCatalogueChange(shopId: string, options: UndoOptions = {}): Promise<Record<string, unknown>> {
  const plan = await previewUndoLastCatalogueChange(shopId, options);
  if (options.actionId && options.actionId !== plan.action_id) {
    throw new HttpError(409, "The last change is no longer the one you were shown. Ask again to see the current one.");
  }
  const rows = await query(`SELECT detail FROM action_log WHERE id = $1`, [plan.action_id]);
  const detail = (rows[0]?.detail ?? {}) as Record<string, unknown>;
  const undo = (detail.undo ?? {}) as Record<string, unknown>;
  const { kind, action_id: actionId, action } = plan;

  let restored: Record<string, unknown> | null = null;
  let summary = "";

  if (kind === "sku_created") {
    const sku = plan.sku as string;
    restored = await deactivateSku(shopId, sku);
    summary = restored ? `Deactivated ${sku}` : `SKU ${sku} was already gone`;
  } else if (kind === "sku_bulk_import") {
    const skus = Array.isArray(undo.skus) ? undo.skus.map((item) => String(item)) : [];
    const deactivated: string[] = [];
    for (const sku of skus) {
      const row = await deactivateSku(shopId, sku);
      if (row) deactivated.push(sku);
    }
    summary = `Deactivated ${deactivated.length} of ${skus.length} bulk SKUs`;
    restored = { skus: deactivated };
  } else if (kind === "sku_updated") {
    restored = await updateProduct(shopId, plan.sku as string, plan.patch, { source: "catalogue_ai", skipActionLog: true });
    summary = `Restored ${String(restored.sku)}: ${plan.changes
      .map((c) => `${undoFieldLabel(c.field)} ${showUndoValue(c.field, c.current)} → ${showUndoValue(c.field, c.restored)}`)
      .join("; ")}`;
  } else if (kind === "sku_linked") {
    const sku = plan.sku as string;
    restored = await updateProduct(
      shopId,
      sku,
      { supplier_id: String(undo.previous_supplier_id) },
      { source: "catalogue_ai", skipActionLog: true },
    );
    summary = `Relinked ${sku} to previous vendor`;
  } else {
    throw new HttpError(400, `Cannot undo action kind ${kind}`);
  }

  await markActionUndone(actionId);
  await query(
    `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'sku_undone', $2::jsonb)`,
    [shopId, JSON.stringify({ undone_action_id: actionId, kind, summary, source: "catalogue_ai" })],
  );

  return { undone_action: action, kind, summary, result: restored };
}
