/**
 * Owner desk AI assistant for SKU create/update via SIE tool calling.
 * Vision draft SKU + multilingual replies live in additive modules so ops-tool
 * PRs can extend tools here without rewriting pack-photo / language paths.
 */
import { models } from "./config/models";
import { HttpError } from "./http-error";
import {
  askMissingDraftFields,
  honestNoWriteMessage,
  ownerLanguageSystemAddon,
  parseDraftMarker,
  photoPromptFallback,
  replyLimitMessage,
  resolveOwnerReplyLanguage,
  type OwnerReplyLanguage,
} from "./owner-assistant-language";
import { assignSku, listVendors } from "./owner-ops";
import {
  draftToProductInput,
  extractDraftSkuFromImage,
  formatDraftSummary,
  mergeDraftFromOwnerText,
  missingDraftFields,
  type DraftSku,
} from "./owner-vision-sku";
import {
  bulkCreateProducts,
  bulkSetSubstituteGroups,
  createProduct,
  getProductBySku,
  listProducts,
  missingCreateFields,
  undoLastCatalogueChange,
  updateProduct,
  type BulkImportItem,
  type ProductInput,
} from "./products";
import {
  chat,
  type ChatMessage,
  type ChatToolCall,
  type ChatToolDefinition,
  SieAuthError,
  SieConfigError,
} from "./sie";

const MAX_TOOL_ROUNDS = 6;

const skuItemProperties = {
  sku: { type: "string" },
  name: { type: "string" },
  aliases: { type: "array", items: { type: "string" } },
  unit: { type: "string" },
  price_rupees: { type: "number" },
  price_paise: { type: "number" },
  on_hand: { type: "number" },
  safety_days: { type: "number" },
  supplier_id: { type: "string" },
  substitute_group: {
    type: "string",
    description: "Staple family for OOS alternatives, e.g. rice, milk, soap, atta, oil, biscuit, noodles, dal, brush",
  },
} as const;

export const OWNER_SKU_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "list_skus",
      description: "List catalogue SKUs for this shop (sku, name, price, on hand, vendor).",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_sku",
      description: "Fetch one SKU by code.",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string", description: "SKU code, for example MAGGI-12" },
        },
        required: ["sku"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_vendors",
      description: "List vendors so a new SKU can be assigned to a supplier_id.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_sku",
      description:
        "Create a catalogue SKU. Required: sku, name, and price_rupees (or price_paise). Optional: aliases, unit, on_hand, safety_days, supplier_id. Ask the owner for any missing required field before calling.",
      parameters: {
        type: "object",
        properties: { ...skuItemProperties },
        required: ["sku", "name"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_sku",
      description:
        "Update an existing SKU. Pass sku to find it, then any fields to change (name, aliases, price_rupees, on_hand, supplier_id, active, unit, safety_days, substitute_group, or a new sku code).",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string", description: "Existing SKU code" },
          name: { type: "string" },
          aliases: { type: "array", items: { type: "string" } },
          unit: { type: "string" },
          price_rupees: { type: "number" },
          price_paise: { type: "number" },
          on_hand: { type: "number" },
          safety_days: { type: "number" },
          supplier_id: { type: "string" },
          active: { type: "boolean" },
          substitute_group: {
            type: "string",
            description: "Staple family for OOS alternatives; empty string clears",
          },
          new_sku: { type: "string", description: "Optional replacement SKU code" },
        },
        required: ["sku"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "bulk_retire_skus",
      description:
        "Hide many SKUs at once by setting active=false (Owner QA junk, duplicates). Pass an array of sku codes. Inactive SKUs leave Counter matching and shop lists but stay visible in Owner Stock.",
      parameters: {
        type: "object",
        properties: {
          skus: {
            type: "array",
            items: { type: "string" },
            description: "SKU codes to retire, for example QA-TEST-PIN-001",
          },
        },
        required: ["skus"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "bulk_update_aliases",
      description:
        "Set aliases on several staple SKUs in one call. Each item needs sku plus aliases array (include the common spoken brand nicknames).",
      parameters: {
        type: "object",
        properties: {
          updates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                sku: { type: "string" },
                aliases: { type: "array", items: { type: "string" } },
              },
              required: ["sku", "aliases"],
              additionalProperties: false,
            },
          },
        },
        required: ["updates"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "bulk_set_substitute_groups",
      description:
        "Assign staple substitute_group values so Counter can suggest in-stock brand alternatives when a SKU is OOS. Pass sku plus substitute_group (rice, milk, soap, atta, oil, biscuit, noodles, dal, brush, toothpaste) or empty string to clear.",
      parameters: {
        type: "object",
        properties: {
          updates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                sku: { type: "string" },
                substitute_group: { type: "string" },
              },
              required: ["sku", "substitute_group"],
              additionalProperties: false,
            },
          },
        },
        required: ["updates"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "bulk_import_skus",
      description:
        "Create many catalogue SKUs in one call. Each item needs sku, name, and price_rupees (or price_paise). Use when the owner pastes a list or spreadsheet-like rows. Skip incomplete rows and report them.",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: { ...skuItemProperties },
              required: ["sku", "name"],
              additionalProperties: false,
            },
          },
        },
        required: ["items"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "link_vendor_sku",
      description:
        "Assign an existing SKU to a vendor. Prefer supplier_id from list_vendors; vendor_name is accepted when the owner names the supplier in chat.",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string", description: "Existing SKU code" },
          supplier_id: { type: "string", description: "Vendor uuid from list_vendors" },
          vendor_name: { type: "string", description: "Vendor display name if id is unknown" },
        },
        required: ["sku"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "undo_last_change",
      description:
        "Undo the most recent catalogue write (create, update, bulk import, or vendor link). Prefer this when the owner says undo, revert, or take that back.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
];

const SYSTEM_PROMPT = `You are BaatKhata's owner desk assistant for the kirana catalogue.
You help the owner add or update SKUs, bulk-import lists, link SKUs to vendors, clean up QA junk, refresh staple brand aliases, set substitute groups for OOS alternatives, and undo the last catalogue change.
Prefer calling tools instead of inventing catalogue rows.
When details are missing (especially sku, name, or price), ask one clear question. Do not invent prices.
Pack photos are pre-read into a draft SKU (name, pack, MRP, barcode). Ask only for fields still missing from that draft. Map barcode→sku (or a short slug from name), pack into name/unit, MRP→price_rupees, then call create_sku.
When the owner sends a photo together with the missing fields, call create_sku (or update_sku) in that same turn.
For many SKUs at once, call bulk_import_skus once with every complete row.
To move a SKU to a vendor, call list_vendors if needed, then link_vendor_sku.
For catalogue cleanup, prefer bulk_retire_skus for QA/duplicate junk and bulk_update_aliases for staple nicknames (milk, atta, rice, oil, biscuits, soap, Maggi, sugar, tea) including Hinglish/Kannada speech and real brand names customers say.
When adding brand depth, put real brand aliases on primary SKUs and add alternate brand SKUs with brand-specific aliases only (avoid bare rice/brush/biscuit on alts). Then call bulk_set_substitute_groups so OOS holds can suggest in-stock brands.
When the owner asks to undo or revert, call undo_last_change.
Keep replies short and practical. Plain text only — no markdown.
Confirm create/update/import/link/retire/alias/substitute/undo only after a successful matching tool result in this turn.
Never claim a SKU was created, updated, imported, linked, retired, or undone from earlier chat history alone.`;

const WRITE_TOOLS = new Set([
  "create_sku",
  "update_sku",
  "bulk_import_skus",
  "bulk_retire_skus",
  "bulk_update_aliases",
  "bulk_set_substitute_groups",
  "link_vendor_sku",
  "undo_last_change",
]);

const TOOL_NUDGE =
  "Stop. You did not call a catalogue write tool. Call create_sku, update_sku, bulk_import_skus, bulk_retire_skus, bulk_update_aliases, bulk_set_substitute_groups, link_vendor_sku, or undo_last_change now with the fields I already gave you. Do not claim success until the tool returns.";

export type OwnerChatTurn = {
  role: "user" | "assistant";
  content: string;
};

function recoverDraftFromHistory(history: OwnerChatTurn[]): DraftSku | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const turn = history[i]!;
    if (turn.role !== "assistant") continue;
    const parsed = parseDraftMarker(turn.content);
    if (parsed) return parsed;
  }
  return null;
}

export type OwnerAssistantResult = {
  message: string;
  tool_trace: Array<{ name: string; ok: boolean; summary: string }>;
};

export function hasSuccessfulWrite(trace: OwnerAssistantResult["tool_trace"]): boolean {
  return trace.some((row) => row.ok && WRITE_TOOLS.has(row.name));
}

export function claimsWriteSuccess(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (
    /created successfully|updated successfully|imported successfully|linked successfully|undone successfully|has been (created|updated|saved|added|imported|linked|undone)|successfully (created|updated|saved|added|imported|linked|undone)/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  const action = /\b(created|updated|saved|added|imported|linked|undone|reverted)\b/.test(lower);
  const target =
    /\b(sku|product|catalogue|catalog|vendor|bulk)\b/.test(lower) ||
    /₹|rs\.?|rupees?|on hand|on_hand/.test(lower) ||
    /[A-Z0-9]+-[A-Z0-9-]+/.test(trimmed);
  return action && target;
}

export function stripAssistantMarkdown(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[^\w])\*([^*\n]+)\*(?!\w)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(raw || "{}"));
  } catch {
    throw new HttpError(400, "Tool arguments were not valid JSON");
  }
}

function productInputFromArgs(args: Record<string, unknown>): ProductInput {
  const aliases = Array.isArray(args.aliases)
    ? args.aliases.map((item) => String(item)).filter(Boolean)
    : undefined;
  const substituteGroup =
    typeof args.substitute_group === "string" ? args.substitute_group : undefined;
  return {
    sku: typeof args.sku === "string" ? args.sku : typeof args.new_sku === "string" ? args.new_sku : undefined,
    name: typeof args.name === "string" ? args.name : undefined,
    aliases,
    unit: typeof args.unit === "string" ? args.unit : undefined,
    price_paise: typeof args.price_paise === "number" ? args.price_paise : undefined,
    price_rupees: typeof args.price_rupees === "number" ? args.price_rupees : undefined,
    on_hand: typeof args.on_hand === "number" ? args.on_hand : undefined,
    safety_days: typeof args.safety_days === "number" ? args.safety_days : undefined,
    supplier_id: typeof args.supplier_id === "string" ? args.supplier_id : undefined,
    active: typeof args.active === "boolean" ? args.active : undefined,
    substitute_group: substituteGroup,
  };
}

function bulkItemsFromArgs(args: Record<string, unknown>): BulkImportItem[] {
  const raw = Array.isArray(args.items) ? args.items : [];
  return raw.map((item) => {
    const row = asRecord(item);
    return productInputFromArgs(row) as BulkImportItem;
  });
}

async function resolveVendorId(
  shopId: string,
  supplierId?: string,
  vendorName?: string,
): Promise<string> {
  if (supplierId?.trim()) return supplierId.trim();
  const name = vendorName?.trim();
  if (!name) throw new HttpError(400, "supplier_id or vendor_name is required");
  const vendors = await listVendors(shopId);
  const needle = name.toLowerCase();
  const matches = vendors.filter((row) => String(row.name).toLowerCase() === needle);
  if (matches.length === 1) return String(matches[0]!.id);
  const fuzzy = vendors.filter((row) => String(row.name).toLowerCase().includes(needle));
  if (fuzzy.length === 1) return String(fuzzy[0]!.id);
  if (fuzzy.length === 0 && matches.length === 0) {
    throw new HttpError(404, `No vendor named ${name}`);
  }
  throw new HttpError(409, `Multiple vendors match ${name}; pass supplier_id`);
}

async function runTool(
  shopId: string,
  call: ChatToolCall,
): Promise<{ ok: boolean; content: string; summary: string }> {
  try {
    const args = parseArgs(call.function.arguments);
    switch (call.function.name) {
      case "list_skus": {
        const products = await listProducts(shopId);
        const slim = products.map((row) => ({
          sku: row.sku,
          name: row.name,
          price_display: row.price_display,
          on_hand: row.on_hand,
          supplier_name: row.supplier_name,
          active: row.active,
          substitute_group: row.substitute_group ?? null,
        }));
        return {
          ok: true,
          content: JSON.stringify({ products: slim }),
          summary: `Listed ${slim.length} SKUs`,
        };
      }
      case "get_sku": {
        const sku = typeof args.sku === "string" ? args.sku : "";
        const product = await getProductBySku(shopId, sku);
        return { ok: true, content: JSON.stringify({ product }), summary: `Loaded ${product.sku}` };
      }
      case "list_vendors": {
        const vendors = await listVendors(shopId);
        const slim = vendors.map((row) => ({
          id: row.id,
          name: row.name,
          product_count: row.product_count,
          active: row.active,
        }));
        return {
          ok: true,
          content: JSON.stringify({ vendors: slim }),
          summary: `Listed ${slim.length} vendors`,
        };
      }
      case "create_sku": {
        const input = productInputFromArgs(args);
        const missing = missingCreateFields(input);
        if (missing.length > 0) {
          return {
            ok: false,
            content: JSON.stringify({ error: `Missing required fields: ${missing.join(", ")}`, missing }),
            summary: `Need ${missing.join(", ")}`,
          };
        }
        const product = await createProduct(shopId, input, { source: "catalogue_ai" });
        return {
          ok: true,
          content: JSON.stringify({ created: product }),
          summary: `Created ${product.sku}`,
        };
      }
      case "update_sku": {
        const sku = typeof args.sku === "string" ? args.sku : "";
        if (!sku.trim()) {
          return { ok: false, content: JSON.stringify({ error: "sku is required" }), summary: "Missing sku" };
        }
        const patch = productInputFromArgs(args);
        if (typeof args.new_sku === "string" && args.new_sku.trim()) {
          patch.sku = args.new_sku.trim();
        } else {
          delete patch.sku;
        }
        const product = await updateProduct(shopId, sku, patch, { source: "catalogue_ai" });
        return {
          ok: true,
          content: JSON.stringify({ updated: product }),
          summary: `Updated ${product.sku}`,
        };
      }

      case "bulk_retire_skus": {
        const raw = Array.isArray(args.skus) ? args.skus : [];
        const skus = [...new Set(raw.map((item) => String(item).trim()).filter(Boolean))];
        if (skus.length === 0) {
          return { ok: false, content: JSON.stringify({ error: "skus is required" }), summary: "Missing skus" };
        }
        if (skus.length > 40) {
          return {
            ok: false,
            content: JSON.stringify({ error: "Retire at most 40 SKUs per call" }),
            summary: "Too many skus",
          };
        }
        const retired: string[] = [];
        const errors: Array<{ sku: string; error: string }> = [];
        for (const sku of skus) {
          try {
            await updateProduct(shopId, sku, { active: false }, { source: "catalogue_ai" });
            retired.push(sku);
          } catch (err) {
            errors.push({ sku, error: err instanceof Error ? err.message : "failed" });
          }
        }
        return {
          ok: retired.length > 0,
          content: JSON.stringify({ retired, errors }),
          summary:
            retired.length > 0
              ? `Retired ${retired.length} SKU${retired.length === 1 ? "" : "s"}`
              : errors[0]?.error || "Retire failed",
        };
      }
      case "bulk_set_substitute_groups": {
        const raw = Array.isArray(args.updates) ? args.updates : [];
        if (raw.length === 0) {
          return {
            ok: false,
            content: JSON.stringify({ error: "updates is required" }),
            summary: "Missing updates",
          };
        }
        if (raw.length > 40) {
          return {
            ok: false,
            content: JSON.stringify({ error: "Update at most 40 SKUs per call" }),
            summary: "Too many updates",
          };
        }
        const updates = raw.map((item) => {
          const row = asRecord(item);
          return {
            sku: typeof row.sku === "string" ? row.sku : "",
            substitute_group:
              typeof row.substitute_group === "string" && row.substitute_group.trim()
                ? row.substitute_group
                : null,
          };
        });
        const result = await bulkSetSubstituteGroups(shopId, updates);
        return {
          ok: result.updated.length > 0,
          content: JSON.stringify(result),
          summary:
            result.updated.length > 0
              ? `Set substitute groups on ${result.updated.length} SKU${result.updated.length === 1 ? "" : "s"}`
              : result.errors[0]?.error || "Substitute group update failed",
        };
      }

      case "bulk_update_aliases": {
        const raw = Array.isArray(args.updates) ? args.updates : [];
        if (raw.length === 0) {
          return {
            ok: false,
            content: JSON.stringify({ error: "updates is required" }),
            summary: "Missing updates",
          };
        }
        if (raw.length > 20) {
          return {
            ok: false,
            content: JSON.stringify({ error: "Update at most 20 SKUs per call" }),
            summary: "Too many updates",
          };
        }
        const updated: string[] = [];
        const errors: Array<{ sku: string; error: string }> = [];
        for (const row of raw) {
          const item = asRecord(row);
          const sku = typeof item.sku === "string" ? item.sku.trim() : "";
          const aliases = Array.isArray(item.aliases)
            ? item.aliases.map((alias) => String(alias)).filter(Boolean)
            : [];
          if (!sku || aliases.length === 0) {
            errors.push({ sku: sku || "(missing)", error: "sku and aliases are required" });
            continue;
          }
          try {
            await updateProduct(shopId, sku, { aliases }, { source: "catalogue_ai" });
            updated.push(sku);
          } catch (err) {
            errors.push({ sku, error: err instanceof Error ? err.message : "failed" });
          }
        }
        return {
          ok: updated.length > 0,
          content: JSON.stringify({ updated, errors }),
          summary:
            updated.length > 0
              ? `Updated aliases on ${updated.length} SKU${updated.length === 1 ? "" : "s"}`
              : errors[0]?.error || "Alias update failed",
        };
      }
      case "bulk_import_skus": {
        const items = bulkItemsFromArgs(args);
        if (items.length === 0) {
          return {
            ok: false,
            content: JSON.stringify({ error: "items must be a non-empty array" }),
            summary: "No items",
          };
        }
        const incomplete: Array<{ sku: string; missing: string[] }> = [];
        const ready: BulkImportItem[] = [];
        for (const item of items) {
          const missing = missingCreateFields(item);
          if (missing.length > 0) {
            incomplete.push({
              sku: typeof item.sku === "string" && item.sku.trim() ? item.sku.trim() : "(missing sku)",
              missing,
            });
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
        const result = await bulkCreateProducts(shopId, ready);
        const ok = result.created.length > 0;
        return {
          ok,
          content: JSON.stringify({ ...result, incomplete }),
          summary: ok
            ? `Imported ${result.created.length}, failed ${result.failed.length}`
            : `Import failed for ${result.failed.length} rows`,
        };
      }
      case "link_vendor_sku": {
        const sku = typeof args.sku === "string" ? args.sku : "";
        if (!sku.trim()) {
          return { ok: false, content: JSON.stringify({ error: "sku is required" }), summary: "Missing sku" };
        }
        const supplierId =
          typeof args.supplier_id === "string" && args.supplier_id.trim()
            ? args.supplier_id.trim()
            : undefined;
        const vendorName =
          typeof args.vendor_name === "string" && args.vendor_name.trim()
            ? args.vendor_name.trim()
            : undefined;
        const vendorId = await resolveVendorId(shopId, supplierId, vendorName);
        const linked = await assignSku(vendorId, sku);
        return {
          ok: true,
          content: JSON.stringify({ linked }),
          summary: linked.unchanged
            ? `${linked.sku} already on that vendor`
            : `Linked ${linked.sku} to vendor`,
        };
      }
      case "undo_last_change": {
        const undone = await undoLastCatalogueChange(shopId);
        return {
          ok: true,
          content: JSON.stringify({ undone }),
          summary: String(undone.summary ?? "Undone"),
        };
      }
      default:
        return {
          ok: false,
          content: JSON.stringify({ error: `Unknown tool ${call.function.name}` }),
          summary: `Unknown tool ${call.function.name}`,
        };
    }
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    const message = err instanceof Error ? err.message : "Tool failed";
    const status = err instanceof HttpError ? err.status : 500;
    return {
      ok: false,
      content: JSON.stringify({ error: message, status }),
      summary: message,
    };
  }
}

function userContent(
  text: string,
  imageDataUrl: string | null | undefined,
  language: OwnerReplyLanguage,
  draft: DraftSku | null,
): ChatMessage["content"] {
  const trimmed = text.trim();
  const draftLine = draft
    ? `Vision draft SKU: ${formatDraftSummary(draft)}. Mapped create fields: ${JSON.stringify(draftToProductInput(draft))}. Ask only for still-missing draft fields; then call create_sku.`
    : null;
  if (!imageDataUrl) {
    if (draftLine && trimmed) return `${trimmed}\n\n${draftLine}`;
    if (draftLine) return draftLine;
    return trimmed || "Please help with the catalogue.";
  }
  const parts: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> = [];
  const base = trimmed || photoPromptFallback(language);
  parts.push({
    type: "text",
    text: draftLine ? `${base}\n\n${draftLine}` : base,
  });
  parts.push({ type: "image_url", image_url: { url: imageDataUrl } });
  return parts;
}

export async function runOwnerAssistant(
  shopId: string,
  history: OwnerChatTurn[],
  userText: string,
  imageDataUrl?: string | null,
): Promise<OwnerAssistantResult> {
  const language = resolveOwnerReplyLanguage(userText, history);
  let draft: DraftSku | null = null;

  if (imageDataUrl) {
    draft = mergeDraftFromOwnerText(await extractDraftSkuFromImage(imageDataUrl), userText);
  } else {
    const prior = recoverDraftFromHistory(history);
    if (prior) {
      draft = mergeDraftFromOwnerText(prior, userText);
    }
  }

  if (draft && missingDraftFields(draft).length > 0) {
    return {
      message: askMissingDraftFields(missingDraftFields(draft), language, draft),
      tool_trace: [],
    };
  }

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `${SYSTEM_PROMPT}\n${ownerLanguageSystemAddon(language)}`,
    },
    ...history
      .filter((turn) => turn.content.trim())
      .slice(-12)
      .map((turn) => ({ role: turn.role, content: turn.content.trim() })),
    { role: "user", content: userContent(userText, imageDataUrl, language, draft) },
  ];

  const toolTrace: OwnerAssistantResult["tool_trace"] = [];
  let recoveredHallucination = false;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const completion = await chat(
      {
        model: models.chat,
        temperature: 0.2,
        max_tokens: 700,
        messages,
        tools: OWNER_SKU_TOOLS,
        tool_choice: "auto",
      },
      { timeoutMs: 90_000, retry: true },
    );

    if (completion.toolCalls.length === 0) {
      let body = stripAssistantMarkdown(completion.content.trim());
      if (claimsWriteSuccess(body) && !hasSuccessfulWrite(toolTrace)) {
        if (!recoveredHallucination) {
          recoveredHallucination = true;
          messages.push({
            role: "assistant",
            content: body || completion.content.trim() || null,
          });
          messages.push({ role: "user", content: TOOL_NUDGE });
          continue;
        }
        body = honestNoWriteMessage(language);
      }
      return {
        message: body || photoPromptFallback(language),
        tool_trace: toolTrace,
      };
    }

    recoveredHallucination = false;
    messages.push(completion.message);
    for (const call of completion.toolCalls) {
      const result = await runTool(shopId, call);
      toolTrace.push({ name: call.function.name, ok: result.ok, summary: result.summary });
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: result.content,
      });
    }
  }

  return {
    message: replyLimitMessage(language, hasSuccessfulWrite(toolTrace)),
    tool_trace: toolTrace,
  };
}
