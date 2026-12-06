/**
 * Product import from csv / xlsx. Preview validates and diffs without writing. Confirm re-parses the same file
 * (the client never sends rows back), re-validates against the current catalogue, then writes through
 * bulkCreateProducts / updateProduct so action_log, undo and stock_ledger stay consistent.
 */
import { getPool } from "../db";
import { HttpError } from "../http-error";
import { bulkCreateProducts, listProducts, updateProduct, type BulkImportItem, type ProductInput } from "../products";
import { parseRupeesToPaise, resolveColumns, type ColumnMapping, type ParsedSheet, type Table } from "./sheet";

export const PRODUCT_FIELDS = ["sku", "name", "price", "cost", "on_hand", "safety_days", "unit", "vendor", "substitute_group", "aliases"] as const;
export type ProductField = (typeof PRODUCT_FIELDS)[number];

const SYNONYMS: Record<ProductField, string[]> = {
  sku: ["sku", "code", "itemcode", "productcode", "skucode"],
  name: ["name", "itemname", "productname", "item", "product", "description"],
  price: ["pricers", "price", "sellingprice", "mrp", "rate", "salesprice", "saleprice"],
  cost: ["costrs", "cost", "unitcost", "costprice", "purchaseprice", "buyingprice"],
  on_hand: ["onhand", "stock", "qty", "quantity", "currentstock", "closingstock"],
  safety_days: ["safetydays", "safety", "reorderdays"],
  unit: ["unit", "uom", "units"],
  vendor: ["vendor", "supplier", "vendorname", "suppliername"],
  substitute_group: ["substitutegroup", "group", "category", "family"],
  aliases: ["aliases", "alias", "othernames", "altnames", "synonyms"],
};

export const FIELD_LABELS: Record<ProductField, string> = {
  sku: "SKU",
  name: "Name",
  price: "Price (Rs)",
  cost: "Cost (Rs)",
  on_hand: "On hand",
  safety_days: "Safety days",
  unit: "Unit",
  vendor: "Vendor",
  substitute_group: "Substitute group",
  aliases: "Aliases",
};

export function productTemplateTable(): Table {
  return {
    name: "Products",
    headers: PRODUCT_FIELDS.map((f) => FIELD_LABELS[f]),
    rows: [
      ["RICE-5KG", "Sona Masoori Rice 5 kg", 320, 290, 12, 3, "bag", "", "rice", "sona masoori | rice 5kg"],
      ["SOAP-LUX", "Lux Soap 100 g", 38.5, 33, 40, 5, "pcs", "", "soap", ""],
    ],
  };
}

export type RowIssue = { row: number; sku: string; message: string };
export type PlannedAdd = { row: number; item: BulkImportItem; cost_paise: number | null };
export type PlannedUpdate = { row: number; sku: string; changes: ProductInput; changed: string[] };

export type ProductPlan = {
  mapping: Record<string, string>;
  unmapped_required: string[];
  adds: PlannedAdd[];
  updates: PlannedUpdate[];
  unchanged: number;
  errors: RowIssue[];
  total_rows: number;
};

function splitAliases(text: string): string[] {
  return text
    .split(/[|;]/)
    .map((a) => a.trim())
    .filter(Boolean)
    .slice(0, 20);
}

function wholeNumber(text: string): number | null {
  if (!/^\d{1,7}(\.\d{1,3})?$/.test(text.replace(/,/g, ""))) return null;
  return Number(text.replace(/,/g, ""));
}

/** Validate every row against the current catalogue. Never writes. */
export async function planProductImport(shopId: string, sheet: ParsedSheet, manual: ColumnMapping = {}): Promise<ProductPlan> {
  const cols = resolveColumns(sheet.headers, SYNONYMS, manual);
  const mapping: Record<string, string> = {};
  for (const [field, idx] of Object.entries(cols)) mapping[field] = sheet.headers[idx]!;
  const unmappedRequired = (["sku", "name", "price"] as ProductField[]).filter((f) => !(f in cols));

  const existing = new Map((await listProducts(shopId)).map((p) => [String(p.sku).toUpperCase(), p]));
  const costRows = await getPool().query(`SELECT sku, cost_paise FROM products WHERE shop_id = $1`, [shopId]);
  const costBySku = new Map(costRows.rows.map((r) => [String(r.sku).toUpperCase(), r.cost_paise == null ? null : Number(r.cost_paise)]));
  const vendors = await getPool().query(`SELECT id, name FROM suppliers WHERE shop_id = $1`, [shopId]);
  const vendorByName = new Map(vendors.rows.map((r) => [String(r.name).trim().toLowerCase(), String(r.id)]));

  const plan: ProductPlan = { mapping, unmapped_required: [], adds: [], updates: [], unchanged: 0, errors: [], total_rows: sheet.rows.length };
  if (unmappedRequired.length > 0) {
    plan.unmapped_required = unmappedRequired;
    return plan;
  }

  const seen = new Set<string>();
  sheet.rows.forEach((cells, i) => {
    const row = sheet.rowNumbers?.[i] ?? i + 2; // spreadsheet row number (header is row 1)
    const get = (f: ProductField): string => (f in cols ? (cells[cols[f]!] ?? "").trim() : "");
    const sku = get("sku").toUpperCase();
    const fail = (message: string) => plan.errors.push({ row, sku: sku || "(blank)", message });
    if (!sku) return fail("SKU is required");
    if (sku.length > 64 || /[\s]/.test(sku)) return fail("SKU must be 64 characters or fewer with no spaces");
    if (seen.has(sku)) return fail("Duplicate SKU in this file");
    seen.add(sku);

    const found = existing.get(sku);
    const input: ProductInput = {};
    const name = get("name");
    if (name) {
      if (name.length > 120) return fail("Name is longer than 120 characters");
      input.name = name;
    } else if (!found) return fail("Name is required for a new SKU");

    const priceText = get("price");
    if (priceText) {
      const paise = parseRupeesToPaise(priceText);
      if (paise == null) return fail(`Price "${priceText.slice(0, 20)}" is not a rupee amount with at most 2 decimals`);
      if (paise <= 0) return fail("Price must be above zero");
      input.price_paise = paise;
    } else if (!found) return fail("Price is required for a new SKU");

    let costPaise: number | null | undefined;
    const costText = get("cost");
    if (costText) {
      const paise = parseRupeesToPaise(costText);
      if (paise == null) return fail(`Cost "${costText.slice(0, 20)}" is not a rupee amount with at most 2 decimals`);
      costPaise = paise;
      input.cost_paise = paise;
    }
    const onHandText = get("on_hand");
    if (onHandText) {
      const qty = wholeNumber(onHandText);
      if (qty == null) return fail(`On hand "${onHandText.slice(0, 20)}" must be a number of zero or more`);
      input.on_hand = qty;
    }
    const safetyText = get("safety_days");
    if (safetyText) {
      const days = wholeNumber(safetyText);
      if (days == null || !Number.isInteger(days) || days > 365) return fail("Safety days must be a whole number up to 365");
      input.safety_days = days;
    }
    const unit = get("unit");
    if (unit) input.unit = unit.slice(0, 32);
    const vendor = get("vendor");
    if (vendor) {
      const id = vendorByName.get(vendor.toLowerCase());
      if (!id) return fail(`Vendor "${vendor.slice(0, 40)}" is not in your vendor list`);
      input.supplier_id = id;
    }
    const group = get("substitute_group");
    if (group) input.substitute_group = group;
    const aliases = get("aliases");
    if (aliases) input.aliases = splitAliases(aliases);

    if (!found) {
      plan.adds.push({ row, item: { ...input, sku, name: input.name! }, cost_paise: costPaise ?? null });
      return;
    }
    // Existing SKU: only fields that are filled in and actually differ.
    const changes: ProductInput = {};
    const changed: string[] = [];
    if (input.name !== undefined && input.name !== String(found.name)) (changes.name = input.name), changed.push("name");
    if (input.price_paise !== undefined && input.price_paise !== Number(found.price_paise)) (changes.price_paise = input.price_paise), changed.push("price");
    if (costPaise != null && costPaise !== costBySku.get(sku)) (changes.cost_paise = costPaise), changed.push("cost");
    if (input.on_hand !== undefined && input.on_hand !== Number(found.on_hand)) (changes.on_hand = input.on_hand), changed.push("on_hand");
    if (input.safety_days !== undefined && input.safety_days !== Number(found.safety_days)) (changes.safety_days = input.safety_days), changed.push("safety_days");
    if (input.unit !== undefined && input.unit !== String(found.unit)) (changes.unit = input.unit), changed.push("unit");
    if (input.supplier_id !== undefined && input.supplier_id !== String(found.supplier_id)) (changes.supplier_id = input.supplier_id), changed.push("vendor");
    if (input.substitute_group !== undefined && (input.substitute_group ?? "").trim().toLowerCase() !== String(found.substitute_group ?? "")) (changes.substitute_group = input.substitute_group), changed.push("substitute_group");
    if (input.aliases !== undefined && input.aliases.join("|") !== (found.aliases as string[]).join("|")) (changes.aliases = input.aliases), changed.push("aliases");
    if (changed.length === 0) plan.unchanged += 1;
    else plan.updates.push({ row, sku, changes, changed });
  });
  return plan;
}

export type ProductImportResult = {
  added: number;
  updated: number;
  failed: RowIssue[];
};

/** Write a plan. Adds go through bulkCreateProducts (40 per call, one undo step per call), updates through updateProduct. */
export async function applyProductPlan(shopId: string, plan: ProductPlan): Promise<ProductImportResult> {
  if (plan.unmapped_required.length > 0) throw new HttpError(400, `Map these columns first: ${plan.unmapped_required.join(", ")}`);
  const failed: RowIssue[] = [];
  let added = 0;
  let updated = 0;

  const chunks: PlannedAdd[][] = [];
  for (let i = 0; i < plan.adds.length; i += 40) chunks.push(plan.adds.slice(i, i + 40));
  for (const chunk of chunks) {
    const result = await bulkCreateProducts(shopId, chunk.map((a) => a.item));
    const createdSkus = new Set(result.created.map((c) => String(c.sku)));
    for (const f of result.failed) {
      const planned = chunk.find((a) => a.item.sku === f.sku);
      failed.push({ row: planned?.row ?? 0, sku: f.sku, message: f.error });
    }
    for (const a of chunk) {
      if (!createdSkus.has(a.item.sku.toUpperCase())) continue;
      added += 1;
      if (a.cost_paise != null) {
        try {
          await updateProduct(shopId, a.item.sku, { cost_paise: a.cost_paise }, { source: "manual", skipActionLog: true });
        } catch (err) {
          failed.push({ row: a.row, sku: a.item.sku, message: `Added, but cost was not saved: ${err instanceof Error ? err.message : "update failed"}` });
        }
      }
    }
  }
  for (const u of plan.updates) {
    try {
      await updateProduct(shopId, u.sku, u.changes, { source: "manual" });
      updated += 1;
    } catch (err) {
      failed.push({ row: u.row, sku: u.sku, message: err instanceof Error ? err.message : "Update failed" });
    }
  }
  const touched = added + updated;
  if (touched > 0) {
    await getPool().query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'products_file_import', $2::jsonb)`, [
      shopId,
      JSON.stringify({ added, updated, failed: failed.length, source: "connector_file" }),
    ]);
  }
  return { added, updated, failed };
}

/** Public shape of a plan for the preview response. */
export function previewBody(plan: ProductPlan) {
  return {
    mapping: plan.mapping,
    unmapped_required: plan.unmapped_required,
    fields: PRODUCT_FIELDS.map((f) => ({ field: f, label: FIELD_LABELS[f], required: f === "sku" || f === "name" || f === "price" })),
    total_rows: plan.total_rows,
    adds: plan.adds.map((a) => ({ row: a.row, sku: a.item.sku, name: a.item.name, price_paise: a.item.price_paise, on_hand: a.item.on_hand ?? 0 })),
    updates: plan.updates.map((u) => ({ row: u.row, sku: u.sku, changed: u.changed })),
    unchanged: plan.unchanged,
    errors: plan.errors,
  };
}
