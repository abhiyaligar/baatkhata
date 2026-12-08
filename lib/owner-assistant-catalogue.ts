/**
 * Owner AI catalogue writes (confirm-then-act). Every tool here only plans: it reads the current
 * rows, builds a specific summary (what changes, on which SKU, old → new) and returns a pending
 * action. The write runs in runCatalogueStep, after the owner's Confirm, through the same
 * confirm path as stock and price changes (web Confirm button, Telegram atomic claim).
 */
import { HttpError } from "./http-error";
import type { OpsToolResult, PendingOwnerStep } from "./owner-assistant-ops";
import { planFromSteps } from "./owner-assistant-ops";
import { assignSku, listVendors } from "./owner-ops";
import {
  bulkCreateProducts,
  bulkSetSubstituteGroups,
  createProduct,
  getProductBySku,
  missingCreateFields,
  updateProduct,
  type BulkImportItem,
  type ProductInput,
} from "./products";

const CATALOGUE_STEP_TOOLS = [
  "create_sku",
  "update_sku",
  "bulk_retire_skus",
  "bulk_update_aliases",
  "bulk_set_substitute_groups",
  "bulk_import_skus",
  "link_vendor_sku",
] as const;

const MAX_BULK = 40;
const MAX_ALIAS_BULK = 20;
const SHOWN = 6;

function fail(message: string, summary = message): OpsToolResult {
  return { ok: false, content: JSON.stringify({ error: message }), summary };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function strList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => String(v).trim()).filter(Boolean) : [];
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function rupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

/** Whole rupees without decimals ("₹24"), otherwise two decimals ("₹24.50"). */
function rupeesShort(paise: number): string {
  return paise % 100 === 0 ? `₹${paise / 100}` : rupees(paise);
}

function quoted(values: string[]): string {
  const shown = values.slice(0, SHOWN).map((v) => `"${v}"`).join(", ");
  return values.length > SHOWN ? `${shown} and ${values.length - SHOWN} more` : shown;
}

function propose(tool: PendingStepTool, summary: string, args: Record<string, unknown>, sku?: string): OpsToolResult {
  const pending = planFromSteps([{ tool, summary, args }], summary);
  return {
    ok: true,
    content: JSON.stringify({ needs_confirmation: true, plan: pending, summary_sentence: `${summary}. Waiting for your Confirm.` }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    ...(sku ? { session_patch: { last_sku: sku } } : {}),
  };
}

type PendingStepTool = (typeof CATALOGUE_STEP_TOOLS)[number];

/** Aliases after an edit. `replace` wins when given; otherwise `add`/`remove` change the current list. */
export function nextAliases(
  current: string[],
  edit: { replace?: string[] | null; add?: string[]; remove?: string[] },
): string[] {
  if (edit.replace && edit.replace.length > 0) return unique(edit.replace);
  const removeKeys = new Set((edit.remove ?? []).map((v) => v.toLowerCase()));
  return unique([...current.filter((v) => !removeKeys.has(v.toLowerCase())), ...(edit.add ?? [])]);
}

function describeAliasChange(before: string[], after: string[], replacing: boolean): string | null {
  const beforeKeys = new Set(before.map((v) => v.toLowerCase()));
  const afterKeys = new Set(after.map((v) => v.toLowerCase()));
  const added = after.filter((v) => !beforeKeys.has(v.toLowerCase()));
  const removed = before.filter((v) => !afterKeys.has(v.toLowerCase()));
  if (added.length === 0 && removed.length === 0) return null;
  if (replacing) {
    return `Replace ${before.length} alias${before.length === 1 ? "" : "es"} with ${after.length} (${quoted(after)}); removes ${removed.length}${removed.length > 0 ? `: ${quoted(removed)}` : ""}`;
  }
  const parts: string[] = [];
  if (added.length > 0) parts.push(`add ${quoted(added)}`);
  if (removed.length > 0) parts.push(`remove ${quoted(removed)}`);
  return `aliases: ${parts.join(", ")} (${before.length} → ${after.length})`;
}

type UpdatePatch = {
  name?: string;
  unit?: string;
  price_paise?: number;
  /** Vendor cost per unit. Never the selling price. */
  cost_paise?: number;
  on_hand?: number;
  safety_days?: number;
  supplier_id?: string;
  active?: boolean;
  substitute_group?: string | null;
  new_sku?: string;
  aliases?: string[];
  add_aliases?: string[];
  remove_aliases?: string[];
};

/** The vendor cost the owner gave, in paise, or null. */
export function costPaiseFromArgs(args: Record<string, unknown>): number | null {
  if (typeof args.cost_paise === "number" && Number.isFinite(args.cost_paise) && args.cost_paise >= 0) return Math.round(args.cost_paise);
  if (typeof args.cost_rupees === "number" && Number.isFinite(args.cost_rupees) && args.cost_rupees >= 0) return Math.round(args.cost_rupees * 100);
  return null;
}

/**
 * "cost 24" is what the shop pays the vendor, not the selling price. When the owner talked about a cost (and never about a
 * price) but the model filled the price fields, move the number to the cost fields.
 */
export function costInsteadOfPrice(ownerText: string, args: Record<string, unknown>): Record<string, unknown> {
  if (!/\b(cost|costing|kharid)\b/i.test(ownerText) || /\b(price|selling|sell|mrp|rate|bhav)\b/i.test(ownerText)) return args;
  if (costPaiseFromArgs(args) !== null) return args;
  const { price_rupees, price_paise, ...rest } = args;
  if (typeof price_paise === "number") return { ...rest, cost_paise: price_paise };
  if (typeof price_rupees === "number") return { ...rest, cost_rupees: price_rupees };
  return args;
}

function patchFromArgs(args: Record<string, unknown>): UpdatePatch {
  const patch: UpdatePatch = {};
  if (typeof args.name === "string" && args.name.trim()) patch.name = args.name.trim();
  if (typeof args.unit === "string" && args.unit.trim()) patch.unit = args.unit.trim();
  if (typeof args.price_paise === "number") patch.price_paise = Math.round(args.price_paise);
  else if (typeof args.price_rupees === "number") patch.price_paise = Math.round(args.price_rupees * 100);
  const cost = costPaiseFromArgs(args);
  if (cost !== null) patch.cost_paise = cost;
  if (typeof args.on_hand === "number") patch.on_hand = args.on_hand;
  if (typeof args.safety_days === "number") patch.safety_days = args.safety_days;
  if (typeof args.supplier_id === "string" && args.supplier_id.trim()) patch.supplier_id = args.supplier_id.trim();
  if (typeof args.active === "boolean") patch.active = args.active;
  if (typeof args.substitute_group === "string") patch.substitute_group = args.substitute_group.trim() || null;
  if (typeof args.new_sku === "string" && args.new_sku.trim()) patch.new_sku = args.new_sku.trim();
  const replace = strList(args.aliases);
  if (replace.length > 0) patch.aliases = replace;
  const add = strList(args.add_aliases);
  if (add.length > 0) patch.add_aliases = add;
  const remove = strList(args.remove_aliases);
  if (remove.length > 0) patch.remove_aliases = remove;
  return patch;
}

/** Describes every field of a patch that differs from the product, old → new. Empty when nothing changes. */
function describePatch(product: Record<string, unknown>, patch: UpdatePatch): string[] {
  const lines: string[] = [];
  if (patch.name !== undefined && patch.name !== String(product.name)) lines.push(`name "${String(product.name)}" → "${patch.name}"`);
  if (patch.unit !== undefined && patch.unit !== String(product.unit ?? "")) lines.push(`unit "${String(product.unit ?? "")}" → "${patch.unit}"`);
  if (patch.price_paise !== undefined && patch.price_paise !== Math.round(Number(product.price_paise ?? 0))) {
    lines.push(`price ${rupees(Number(product.price_paise ?? 0))} → ${rupees(patch.price_paise)}`);
  }
  if (patch.cost_paise !== undefined) {
    lines.push(`vendor cost ${rupeesShort(patch.cost_paise)} (selling price unchanged ${rupeesShort(Number(product.price_paise ?? 0))})`);
  }
  if (patch.on_hand !== undefined && patch.on_hand !== Number(product.on_hand ?? 0)) lines.push(`stock ${Number(product.on_hand ?? 0)} → ${patch.on_hand}`);
  if (patch.safety_days !== undefined && patch.safety_days !== Number(product.safety_days ?? 0)) {
    lines.push(`safety days ${Number(product.safety_days ?? 0)} → ${patch.safety_days}`);
  }
  if (patch.supplier_id !== undefined && patch.supplier_id !== String(product.supplier_id ?? "")) {
    lines.push(`vendor ${String(product.supplier_name ?? "current")} → ${patch.supplier_id}`);
  }
  if (patch.active !== undefined && patch.active !== (product.active !== false)) lines.push(patch.active ? "reactivate (shown again)" : "retire (hidden from Counter)");
  if (patch.substitute_group !== undefined && (patch.substitute_group ?? "") !== String(product.substitute_group ?? "")) {
    lines.push(`substitute group "${String(product.substitute_group ?? "")}" → "${patch.substitute_group ?? ""}"`);
  }
  if (patch.new_sku !== undefined && patch.new_sku.toUpperCase() !== String(product.sku).toUpperCase()) {
    lines.push(`code ${String(product.sku)} → ${patch.new_sku.toUpperCase()}`);
  }
  const current = strList(product.aliases);
  if (patch.aliases || patch.add_aliases || patch.remove_aliases) {
    // The save always keeps the product name as an alias, so the preview counts it too.
    const after = unique([
      ...nextAliases(current, { replace: patch.aliases, add: patch.add_aliases, remove: patch.remove_aliases }),
      patch.name ?? String(product.name),
    ]);
    const line = describeAliasChange(current, after, Boolean(patch.aliases));
    if (line) lines.push(line);
  }
  return lines;
}

export async function proposeUpdateSku(shopId: string, sku: string, args: Record<string, unknown>): Promise<OpsToolResult> {
  const product = await getProductBySku(shopId, sku);
  const patch = patchFromArgs(args);
  const changes = describePatch(product, patch);
  if (changes.length === 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: "Nothing would change on this SKU", sku: String(product.sku) }),
      summary: `No change needed on ${String(product.sku)}`,
      session_patch: { last_sku: String(product.sku) },
    };
  }
  const summary = `Update ${String(product.sku)} (${String(product.name)}): ${changes.join("; ")}`;
  return propose("update_sku", summary, { sku: String(product.sku), patch }, String(product.sku));
}

export async function proposeCreateSku(shopId: string, input: ProductInput): Promise<OpsToolResult> {
  const missing = missingCreateFields(input);
  if (missing.length > 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: `Missing required fields: ${missing.join(", ")}`, missing }),
      summary: `Need ${missing.join(", ")}`,
    };
  }
  const price = typeof input.price_paise === "number" ? input.price_paise : Math.round(Number(input.price_rupees ?? 0) * 100);
  const aliases = input.aliases ?? [];
  const summary =
    `Add new SKU ${String(input.sku).trim().toUpperCase()} "${String(input.name).trim()}"` +
    `${input.unit ? ` (${input.unit})` : ""} at ${rupees(price)}` +
    `${typeof input.on_hand === "number" ? `, stock ${input.on_hand}` : ""}` +
    `${aliases.length > 0 ? `, aliases ${quoted(aliases)}` : ""}`;
  return propose("create_sku", summary, { input }, String(input.sku).trim().toUpperCase());
}

export async function proposeBulkRetire(shopId: string, args: Record<string, unknown>): Promise<OpsToolResult> {
  const skus = unique(strList(args.skus));
  if (skus.length === 0) return fail("skus is required", "Missing skus");
  if (skus.length > MAX_BULK) return fail(`Retire at most ${MAX_BULK} SKUs per call`, "Too many skus");
  const found: string[] = [];
  const missing: string[] = [];
  for (const sku of skus) {
    try {
      const product = await getProductBySku(shopId, sku);
      if (product.active !== false) found.push(`${String(product.sku)} ${String(product.name)}`);
      else missing.push(`${sku} (already retired)`);
    } catch {
      missing.push(`${sku} (not found)`);
    }
  }
  if (found.length === 0) return fail(`Nothing to retire: ${missing.join(", ")}`, "Nothing to retire");
  const summary =
    `Retire ${found.length} SKU${found.length === 1 ? "" : "s"} (hidden from Counter): ${found.slice(0, SHOWN).join(", ")}` +
    `${found.length > SHOWN ? ` and ${found.length - SHOWN} more` : ""}` +
    `${missing.length > 0 ? `. Skipping ${missing.join(", ")}` : ""}`;
  return propose("bulk_retire_skus", summary, { skus: found.map((row) => row.split(" ")[0]!) });
}

export async function proposeBulkAliases(shopId: string, args: Record<string, unknown>): Promise<OpsToolResult> {
  const raw = Array.isArray(args.updates) ? args.updates : [];
  if (raw.length === 0) return fail("updates is required", "Missing updates");
  if (raw.length > MAX_ALIAS_BULK) return fail(`Update at most ${MAX_ALIAS_BULK} SKUs per call`, "Too many updates");
  const lines: string[] = [];
  const updates: Array<{ sku: string; aliases?: string[]; add_aliases?: string[]; remove_aliases?: string[] }> = [];
  const problems: string[] = [];
  for (const row of raw) {
    const item = asRecord(row);
    const sku = typeof item.sku === "string" ? item.sku.trim() : "";
    const replace = strList(item.aliases);
    const add = strList(item.add_aliases);
    const remove = strList(item.remove_aliases);
    if (!sku || (replace.length === 0 && add.length === 0 && remove.length === 0)) {
      problems.push(`${sku || "(missing sku)"}: sku and aliases are required`);
      continue;
    }
    try {
      const product = await getProductBySku(shopId, sku);
      const patch: UpdatePatch = {};
      if (replace.length > 0) patch.aliases = replace;
      if (add.length > 0) patch.add_aliases = add;
      if (remove.length > 0) patch.remove_aliases = remove;
      const change = describePatch(product, patch);
      if (change.length === 0) continue;
      lines.push(`${String(product.sku)}: ${change.join("; ")}`);
      updates.push({ sku: String(product.sku), ...(replace.length > 0 ? { aliases: replace } : {}), ...(add.length > 0 ? { add_aliases: add } : {}), ...(remove.length > 0 ? { remove_aliases: remove } : {}) });
    } catch (err) {
      problems.push(`${sku}: ${err instanceof Error ? err.message : "failed"}`);
    }
  }
  if (updates.length === 0) return fail(problems[0] ?? "No alias would change", problems[0] ?? "No alias change");
  const summary =
    `Change aliases on ${updates.length} SKU${updates.length === 1 ? "" : "s"}. ${lines.slice(0, 4).join(" | ")}` +
    `${lines.length > 4 ? ` | and ${lines.length - 4} more` : ""}` +
    `${problems.length > 0 ? `. Skipping ${problems.length}: ${problems[0]}` : ""}`;
  return propose("bulk_update_aliases", summary, { updates });
}

export async function proposeBulkSubstituteGroups(shopId: string, args: Record<string, unknown>): Promise<OpsToolResult> {
  const raw = Array.isArray(args.updates) ? args.updates : [];
  if (raw.length === 0) return fail("updates is required", "Missing updates");
  if (raw.length > MAX_BULK) return fail(`Update at most ${MAX_BULK} SKUs per call`, "Too many updates");
  const lines: string[] = [];
  const updates: Array<{ sku: string; substitute_group: string | null }> = [];
  const problems: string[] = [];
  for (const row of raw) {
    const item = asRecord(row);
    const sku = typeof item.sku === "string" ? item.sku.trim() : "";
    const group = typeof item.substitute_group === "string" && item.substitute_group.trim() ? item.substitute_group.trim() : null;
    if (!sku) {
      problems.push("(missing sku)");
      continue;
    }
    try {
      const product = await getProductBySku(shopId, sku);
      const before = String(product.substitute_group ?? "");
      if (before.toLowerCase() === (group ?? "").toLowerCase()) continue;
      lines.push(`${String(product.sku)} "${before}" → "${group ?? ""}"`);
      updates.push({ sku: String(product.sku), substitute_group: group });
    } catch (err) {
      problems.push(`${sku}: ${err instanceof Error ? err.message : "failed"}`);
    }
  }
  if (updates.length === 0) return fail(problems[0] ?? "No substitute group would change", problems[0] ?? "No substitute group change");
  const summary =
    `Set substitute group on ${updates.length} SKU${updates.length === 1 ? "" : "s"}: ${lines.slice(0, SHOWN).join(", ")}` +
    `${lines.length > SHOWN ? ` and ${lines.length - SHOWN} more` : ""}`;
  return propose("bulk_set_substitute_groups", summary, { updates });
}

export async function proposeBulkImport(items: BulkImportItem[]): Promise<OpsToolResult> {
  if (items.length === 0) return fail("items must be a non-empty array", "No items");
  const incomplete: Array<{ sku: string; missing: string[] }> = [];
  const ready: BulkImportItem[] = [];
  for (const item of items) {
    const missing = missingCreateFields(item);
    if (missing.length > 0) {
      incomplete.push({ sku: typeof item.sku === "string" && item.sku.trim() ? item.sku.trim() : "(missing sku)", missing });
      continue;
    }
    ready.push(item);
  }
  if (ready.length === 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: "No complete rows to import", incomplete }),
      summary: "No complete rows",
    };
  }
  if (ready.length > MAX_BULK) return fail(`Import at most ${MAX_BULK} SKUs per call`, "Too many items");
  const names = ready.slice(0, SHOWN).map((item) => `${String(item.sku).trim().toUpperCase()} "${String(item.name).trim()}"`);
  const summary =
    `Add ${ready.length} new SKU${ready.length === 1 ? "" : "s"}: ${names.join(", ")}${ready.length > SHOWN ? ` and ${ready.length - SHOWN} more` : ""}` +
    `${incomplete.length > 0 ? `. ${incomplete.length} incomplete row${incomplete.length === 1 ? "" : "s"} left out` : ""}`;
  return propose("bulk_import_skus", summary, { items: ready });
}

export async function proposeLinkVendor(
  shopId: string,
  sku: string,
  vendorId: string,
  costPaise: number | null = null,
): Promise<OpsToolResult> {
  const product = await getProductBySku(shopId, sku);
  const vendors = await listVendors(shopId);
  const vendor = vendors.find((row) => String(row.id) === vendorId);
  if (!vendor) return fail("Vendor not found in this shop", "Vendor not found");
  const sellingPrice = rupeesShort(Number(product.price_paise ?? 0));
  const costNote = costPaise === null ? "" : `vendor cost ${rupeesShort(costPaise)} (selling price unchanged ${sellingPrice})`;
  const stepArgs = { sku: String(product.sku), supplier_id: vendorId, vendor_name: String(vendor.name), ...(costPaise === null ? {} : { cost_paise: costPaise }) };
  const session_patch = { last_sku: String(product.sku), last_vendor_id: vendorId, last_vendor_name: String(vendor.name) };
  if (String(product.supplier_id) === vendorId && costPaise !== null) {
    const summary = `${String(product.sku)} (${String(product.name)}) is already on ${String(vendor.name)}. Set ${costNote}`;
    return { ...propose("link_vendor_sku", summary, stepArgs, String(product.sku)), session_patch };
  }
  if (String(product.supplier_id) === vendorId) {
    return {
      ok: true,
      content: JSON.stringify({ linked: { sku: String(product.sku), unchanged: true } }),
      summary: `${String(product.sku)} already on that vendor`,
      session_patch: { last_sku: String(product.sku), last_vendor_id: vendorId, last_vendor_name: String(vendor.name) },
    };
  }
  const summary = `Move ${String(product.sku)} (${String(product.name)}) from vendor ${String(product.supplier_name ?? "current")} to ${String(vendor.name)}${costNote ? `, ${costNote}` : ""}`;
  const result = propose("link_vendor_sku", summary, stepArgs, String(product.sku));
  return { ...result, session_patch };
}

/** Runs one confirmed catalogue step. This is the only place the AI path writes catalogue rows. */
export async function runCatalogueStep(shopId: string, step: PendingOwnerStep): Promise<OpsToolResult> {
  const args = step.args;
  switch (step.tool as PendingStepTool) {
    case "create_sku": {
      const input = asRecord(args.input) as ProductInput;
      const missing = missingCreateFields(input);
      if (missing.length > 0) return fail(`Missing required fields: ${missing.join(", ")}`, `Need ${missing.join(", ")}`);
      const product = await createProduct(shopId, input, { source: "catalogue_ai" });
      const line = `Created ${String(product.sku)}`;
      return { ok: true, content: JSON.stringify({ created: product }), summary: line, activity_line: line, session_patch: { last_sku: String(product.sku) } };
    }
    case "update_sku": {
      const sku = typeof args.sku === "string" ? args.sku : "";
      if (!sku) return fail("Invalid update plan", "Invalid update plan");
      const patch = asRecord(args.patch) as UpdatePatch;
      const product = await getProductBySku(shopId, sku);
      const input: ProductInput = {};
      if (patch.name !== undefined) input.name = patch.name;
      if (patch.unit !== undefined) input.unit = patch.unit;
      if (patch.price_paise !== undefined) input.price_paise = patch.price_paise;
      if (patch.cost_paise !== undefined) input.cost_paise = patch.cost_paise;
      if (patch.on_hand !== undefined) input.on_hand = patch.on_hand;
      if (patch.safety_days !== undefined) input.safety_days = patch.safety_days;
      if (patch.supplier_id !== undefined) input.supplier_id = patch.supplier_id;
      if (patch.active !== undefined) input.active = patch.active;
      if (patch.substitute_group !== undefined) input.substitute_group = patch.substitute_group;
      if (patch.new_sku !== undefined) input.sku = patch.new_sku;
      if (patch.aliases || patch.add_aliases || patch.remove_aliases) {
        input.aliases = nextAliases(strList(product.aliases), {
          replace: patch.aliases,
          add: patch.add_aliases,
          remove: patch.remove_aliases,
        });
      }
      const updated = await updateProduct(shopId, sku, input, { source: "catalogue_ai" });
      const line = `Updated ${String(updated.sku)}`;
      return { ok: true, content: JSON.stringify({ updated }), summary: line, activity_line: line, session_patch: { last_sku: String(updated.sku) } };
    }
    case "bulk_retire_skus": {
      const retired: string[] = [];
      const errors: Array<{ sku: string; error: string }> = [];
      for (const sku of strList(args.skus)) {
        try {
          await updateProduct(shopId, sku, { active: false }, { source: "catalogue_ai" });
          retired.push(sku);
        } catch (err) {
          errors.push({ sku, error: err instanceof Error ? err.message : "failed" });
        }
      }
      const line = retired.length > 0 ? `Retired ${retired.length} SKU${retired.length === 1 ? "" : "s"}` : errors[0]?.error || "Retire failed";
      return { ok: retired.length > 0, content: JSON.stringify({ retired, errors }), summary: line, activity_line: retired.length > 0 ? line : null };
    }
    case "bulk_update_aliases": {
      const raw = Array.isArray(args.updates) ? args.updates : [];
      const updated: string[] = [];
      const errors: Array<{ sku: string; error: string }> = [];
      for (const row of raw) {
        const item = asRecord(row);
        const sku = typeof item.sku === "string" ? item.sku : "";
        try {
          const product = await getProductBySku(shopId, sku);
          const aliases = nextAliases(strList(product.aliases), {
            replace: strList(item.aliases),
            add: strList(item.add_aliases),
            remove: strList(item.remove_aliases),
          });
          await updateProduct(shopId, sku, { aliases }, { source: "catalogue_ai" });
          updated.push(sku);
        } catch (err) {
          errors.push({ sku, error: err instanceof Error ? err.message : "failed" });
        }
      }
      const line = updated.length > 0 ? `Updated aliases on ${updated.length} SKU${updated.length === 1 ? "" : "s"}` : errors[0]?.error || "Alias update failed";
      return { ok: updated.length > 0, content: JSON.stringify({ updated, errors }), summary: line, activity_line: updated.length > 0 ? line : null };
    }
    case "bulk_set_substitute_groups": {
      const raw = Array.isArray(args.updates) ? args.updates : [];
      const updates = raw.map((item) => {
        const row = asRecord(item);
        return {
          sku: typeof row.sku === "string" ? row.sku : "",
          substitute_group: typeof row.substitute_group === "string" && row.substitute_group.trim() ? row.substitute_group : null,
        };
      });
      const result = await bulkSetSubstituteGroups(shopId, updates);
      const line =
        result.updated.length > 0
          ? `Set substitute groups on ${result.updated.length} SKU${result.updated.length === 1 ? "" : "s"}`
          : result.errors[0]?.error || "Substitute group update failed";
      return { ok: result.updated.length > 0, content: JSON.stringify(result), summary: line, activity_line: result.updated.length > 0 ? line : null };
    }
    case "bulk_import_skus": {
      const items = (Array.isArray(args.items) ? args.items : []).map((item) => asRecord(item) as BulkImportItem);
      if (items.length === 0) return fail("items must be a non-empty array", "No items");
      const result = await bulkCreateProducts(shopId, items);
      const ok = result.created.length > 0;
      const line = ok ? `Imported ${result.created.length}, failed ${result.failed.length}` : `Import failed for ${result.failed.length} rows`;
      return { ok, content: JSON.stringify(result), summary: line, activity_line: ok ? line : null };
    }
    case "link_vendor_sku": {
      const sku = typeof args.sku === "string" ? args.sku : "";
      const vendorId = typeof args.supplier_id === "string" ? args.supplier_id : "";
      if (!sku || !vendorId) return fail("Invalid vendor link plan", "Invalid vendor link plan");
      try {
        const mine = (await listVendors(shopId)).some((row) => String(row.id) === vendorId);
        if (!mine) return fail("Vendor not found in this shop", "Vendor not found");
        const linked = await assignSku(vendorId, sku);
        const cost = typeof args.cost_paise === "number" ? Math.round(args.cost_paise) : null;
        if (cost !== null) await updateProduct(shopId, sku, { cost_paise: cost }, { source: "catalogue_ai" });
        const costLine = cost === null ? "" : `, vendor cost ${rupeesShort(cost)}`;
        const line = linked.unchanged && cost !== null ? `Set vendor cost ${rupeesShort(cost)} on ${String(linked.sku)}` : linked.unchanged ? `${String(linked.sku)} already on that vendor` : `Linked ${String(linked.sku)} to ${typeof args.vendor_name === "string" ? args.vendor_name : "vendor"}${costLine}`;
        return {
          ok: true,
          content: JSON.stringify({ linked }),
          summary: line,
          activity_line: line,
          session_patch: { last_sku: String(linked.sku), last_vendor_id: vendorId, last_vendor_name: typeof args.vendor_name === "string" ? args.vendor_name : null },
        };
      } catch (err) {
        if (err instanceof HttpError) return fail(err.message);
        throw err;
      }
    }
    default:
      return fail("Unknown catalogue step", "Unknown catalogue step");
  }
}
