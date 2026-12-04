/**
 * Pack-photo → draft SKU for Owner Catalogue AI.
 * Additive module: extract name/pack/MRP/barcode, ask only for gaps,
 * then map into existing create_sku ProductInput fields.
 */
import { models } from "./config/models";
import { toAsciiDigits } from "./languages";
import type { ProductInput } from "./products";
import { chat, SieAuthError, SieConfigError, SieRequestError } from "./sie";

export type DraftSku = {
  name: string | null;
  pack: string | null;
  /** MRP in rupees when readable from the pack. */
  mrp_rupees: number | null;
  barcode: string | null;
  /** Optional brand / nickname hints from the label. */
  aliases: string[];
};

export type DraftSkuField = "name" | "pack" | "mrp" | "barcode";

const VISION_CALL = { timeoutMs: 45_000, retry: false } as const;

/** Compact system prompt. Schema lives only in response_format. */
export const DRAFT_SKU_INSTRUCTION = [
  "Read one kirana product pack photo. JSON only.",
  "name = brand + product as sold (Latin when the pack shows Latin; keep Indic script if that is what is printed).",
  "pack = net quantity / pack size as printed (e.g. 200g, 1L, 12 pcs, 5kg). null if unreadable.",
  "mrp_rupees = printed MRP as a number in rupees (ignore Rs/₹ text). null if unreadable.",
  "barcode = digits from a barcode/EAN/UPC/QR if clearly visible. null if missing or unclear.",
  "aliases = short nicknames a shopkeeper might type (brand, Hindi/Hinglish forms). Empty array when unsure.",
  "Never invent MRP or barcode. Prefer null over a guess.",
].join(" ");

function nullable(type: "string" | "number") {
  return { anyOf: [{ type }, { type: "null" }] };
}

export const DRAFT_SKU_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: nullable("string"),
    pack: nullable("string"),
    mrp_rupees: nullable("number"),
    barcode: nullable("string"),
    aliases: { type: "array", items: { type: "string" } },
  },
  required: ["name", "pack", "mrp_rupees", "barcode", "aliases"],
} as const;

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function parseJson(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    return asRecord(JSON.parse(trimmed));
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return asRecord(JSON.parse(trimmed.slice(start, end + 1)));
      } catch {
        return {};
      }
    }
    return {};
  }
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanMrp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value * 100) / 100;
  }
  if (typeof value === "string") {
    const digits = toAsciiDigits(value).replace(/,/g, "").match(/(\d+(?:\.\d{1,2})?)/);
    if (!digits) return null;
    const num = Number(digits[1]);
    if (!Number.isFinite(num) || num < 0) return null;
    return Math.round(num * 100) / 100;
  }
  return null;
}

function cleanBarcode(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const digits = String(Math.trunc(value));
    return /^\d{8,14}$/.test(digits) ? digits : null;
  }
  if (typeof value !== "string") return null;
  const digits = toAsciiDigits(value).replace(/\D/g, "");
  if (digits.length >= 8 && digits.length <= 14) return digits;
  return null;
}

function cleanAliases(value: unknown, name: string | null): string[] {
  const raw = Array.isArray(value) ? value : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const text = cleanText(item);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  if (name) {
    const key = name.toLowerCase();
    if (!seen.has(key)) out.unshift(name);
  }
  return out.slice(0, 8);
}

export function sanitizeDraftSku(raw: unknown): DraftSku {
  const row = asRecord(raw);
  const name = cleanText(row.name);
  const pack = cleanText(row.pack);
  const mrp = cleanMrp(row.mrp_rupees);
  const barcode = cleanBarcode(row.barcode);
  return {
    name,
    pack,
    mrp_rupees: mrp,
    barcode,
    aliases: cleanAliases(row.aliases, name),
  };
}

export function emptyDraftSku(): DraftSku {
  return { name: null, pack: null, mrp_rupees: null, barcode: null, aliases: [] };
}

/** Fields the owner should confirm from the pack before create. */
export function missingDraftFields(draft: DraftSku): DraftSkuField[] {
  const missing: DraftSkuField[] = [];
  if (!draft.name) missing.push("name");
  if (!draft.pack) missing.push("pack");
  if (draft.mrp_rupees == null) missing.push("mrp");
  if (!draft.barcode) missing.push("barcode");
  return missing;
}

/** Required catalogue create gaps after mapping the draft (sku/name/price). */
export function missingCreateFromDraft(draft: DraftSku): Array<"sku" | "name" | "price_rupees"> {
  const input = draftToProductInput(draft);
  const missing: Array<"sku" | "name" | "price_rupees"> = [];
  if (!input.sku?.trim()) missing.push("sku");
  if (!input.name?.trim()) missing.push("name");
  if (input.price_rupees == null && input.price_paise == null) missing.push("price_rupees");
  return missing;
}

function slugSku(name: string, pack: string | null): string {
  const base = `${name} ${pack ?? ""}`
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return base || "PACK";
}

function inferUnit(pack: string | null): string | undefined {
  if (!pack) return undefined;
  const lower = pack.toLowerCase();
  if (/\bkg\b|किलो|ಕೆ.?ಜಿ/.test(lower)) return "kg";
  if (/\bg\b|ग्राम|ಗ್ರಾಂ/.test(lower)) return "g";
  if (/\bl\b|\blitre|\bliter|लीटर|ಲೀ/.test(lower)) return "L";
  if (/\bml\b|मिली|ಮಿ.?ಲಿ/.test(lower)) return "ml";
  if (/\b(pcs?|pieces?|pack|wala|ನಂಬರ್|ನಂ)\b/i.test(lower)) return "pcs";
  if (/\bbottle|बोतल/.test(lower)) return "bottle";
  if (/\bbox|बॉक्स/.test(lower)) return "box";
  return "pcs";
}

export function draftToProductInput(draft: DraftSku): ProductInput {
  const name =
    draft.name && draft.pack && !draft.name.toLowerCase().includes(draft.pack.toLowerCase())
      ? `${draft.name} ${draft.pack}`.trim()
      : draft.name ?? undefined;
  const sku = draft.barcode?.trim() || (draft.name ? slugSku(draft.name, draft.pack) : undefined);
  const aliases = [...draft.aliases];
  if (draft.barcode && !aliases.includes(draft.barcode)) aliases.push(draft.barcode);
  if (draft.pack && draft.name) {
    const short = draft.name.trim();
    if (short && !aliases.some((alias) => alias.toLowerCase() === short.toLowerCase())) {
      aliases.push(short);
    }
  }
  return {
    sku,
    name,
    aliases: aliases.length > 0 ? aliases : undefined,
    unit: inferUnit(draft.pack),
    price_rupees: draft.mrp_rupees ?? undefined,
  };
}

export function formatDraftSummary(draft: DraftSku): string {
  const bits = [
    draft.name ? `name=${draft.name}` : null,
    draft.pack ? `pack=${draft.pack}` : null,
    draft.mrp_rupees != null ? `mrp=₹${draft.mrp_rupees}` : null,
    draft.barcode ? `barcode=${draft.barcode}` : null,
  ].filter(Boolean);
  return bits.length > 0 ? bits.join("; ") : "(no pack fields readable)";
}

/**
 * Vision pass: structured draft from a data-URL pack photo.
 * Soft-fails to an empty draft on model/network issues (assistant can still ask).
 */
export async function extractDraftSkuFromImage(imageDataUrl: string): Promise<DraftSku> {
  const url = imageDataUrl.trim();
  if (!url.startsWith("data:image/")) return emptyDraftSku();

  try {
    const completion = await chat(
      {
        model: models.chat,
        temperature: 0,
        max_tokens: 400,
        messages: [
          { role: "system", content: DRAFT_SKU_INSTRUCTION },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Extract the pack draft SKU fields from this product photo.",
              },
              { type: "image_url", image_url: { url } },
            ],
          },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: "draft_sku", strict: true, schema: DRAFT_SKU_SCHEMA },
        },
      },
      VISION_CALL,
    );
    if (completion.finishReason === "length") {
      throw new SieRequestError("Draft SKU vision stopped before JSON was complete.", 502);
    }
    return sanitizeDraftSku(parseJson(completion.content));
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    return emptyDraftSku();
  }
}

/** Merge owner free-text corrections into a prior draft (best-effort heuristics). */
export function mergeDraftFromOwnerText(draft: DraftSku, text: string): DraftSku {
  const next: DraftSku = {
    name: draft.name,
    pack: draft.pack,
    mrp_rupees: draft.mrp_rupees,
    barcode: draft.barcode,
    aliases: [...draft.aliases],
  };
  const raw = toAsciiDigits(text);
  if (!raw.trim()) return next;

  const mrpMatch =
    raw.match(/(?:mrp|price|₹|rs\.?)\s*[:=]?\s*(\d+(?:\.\d{1,2})?)/i) ??
    raw.match(/\b(\d+(?:\.\d{1,2})?)\s*(?:rs|rupees?|₹)\b/i);
  if (mrpMatch && next.mrp_rupees == null) {
    next.mrp_rupees = cleanMrp(mrpMatch[1]);
  }

  const barcodeMatch = raw.match(/(?:barcode|ean|upc|sku)\s*[:=]?\s*([A-Za-z0-9-]{4,20})/i);
  if (barcodeMatch && !next.barcode) {
    const cleaned = cleanBarcode(barcodeMatch[1]) ?? cleanText(barcodeMatch[1]);
    if (cleaned) next.barcode = cleaned;
  }

  const packMatch = raw.match(
    /(?:pack|size|qty|unit)\s*[:=]?\s*([0-9]+(?:\.[0-9]+)?\s*(?:kg|g|ml|l|ltr|litre|liter|pcs?|pack)?)/i,
  );
  if (packMatch && !next.pack) {
    next.pack = cleanText(packMatch[1]);
  }

  const nameMatch = raw.match(/(?:name|naam)\s*[:=]\s*([^\n,;]+)/i);
  if (nameMatch && !next.name) {
    next.name = cleanText(nameMatch[1]);
  }

  return next;
}
