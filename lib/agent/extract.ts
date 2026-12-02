import { models } from "../config/models";
import { chat, SieRequestError } from "../sie";

export type ExtractedLine = {
  phrase: string;
  qty: number | null;
  unit: string | null;
  qtyUnclear: boolean;
};

export type Extraction = {
  customer_name: string | null;
  language: "hi" | "hinglish";
  lines: ExtractedLine[];
};

/** SIE rejects JSON Schema type arrays. Nullable fields use anyOf. */
function nullable(type: "string" | "number") {
  return { anyOf: [{ type }, { type: "null" }] };
}

const LINE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    phrase: { type: "string" },
    qty: nullable("number"),
    unit: nullable("string"),
  },
  required: ["phrase", "qty", "unit"],
} as const;

export const EXTRACTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    customer_name: nullable("string"),
    language: { type: "string", enum: ["hi", "hinglish"] },
    lines: { type: "array", items: LINE_SCHEMA },
  },
  required: ["customer_name", "language", "lines"],
} as const;

const VAGUE_QTY =
  /(\blots?\b|\bsome\b|\bthoda\b|\bthodi\b|\bbahut\b|\bkuch\b|\bkaafi\b|\bkaffi\b|\bzyada\b|\badhik\b|\bmany\b|\bfew\b|थोड़ा|थोडा|बहुत|कुछ|काफी|काफ़ी|ज्यादा|अधिक)/i;

const NAME_CUE =
  /(\bnaam\b|\bname\b|मेरा नाम|मेरा|मैं|main\s+\p{L}|\bmera\b|\bmeri\b|\bi am\b|\bthis is\b|\bbol raha\b|\bbol rahi\b)/iu;

export async function extractOrder(
  rawText: string,
  options: { allowBareName?: boolean } = {},
): Promise<Extraction> {
  const text = rawText.trim();
  if (!text) {
    return { customer_name: null, language: "hinglish", lines: [] };
  }
  const instruction = [
    "Extract a kirana shopping list. Reply with JSON only.",
    "customer_name is null unless the message explicitly gives a person's name. Never invent a name from a product.",
    "language is hi when the message is Hindi in Devanagari, otherwise hinglish.",
    "lines are the products asked for. phrase is the product words, not the person's name.",
    "qty is the count the customer asked to buy. A pack size such as '12' in 'Maggi 12 wala box' or '5kg' in 'atta 5kg' is part of the phrase, not the qty.",
    "qty is 1 only when the message clearly means one item and gives no count.",
    "qty is null when the amount is vague, such as 'lots of rice' or 'thoda'. Do not invent a number.",
    "unit is pcs, kg, bag, box, bottle, or null.",
  ].join(" ");

  const completion = await chat({
    model: models.chat,
    temperature: 0,
    max_tokens: 900,
    messages: [
      { role: "system", content: `${instruction}\n\nRequired JSON schema:\n${JSON.stringify(EXTRACTION_SCHEMA, null, 2)}` },
      { role: "user", content: text },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "order_lines", strict: true, schema: EXTRACTION_SCHEMA },
    },
  });
  if (completion.finishReason === "length") {
    throw new SieRequestError("The extractor stopped before the JSON was complete.", 502);
  }
  const parsed = parseJson(completion.content);
  return sanitizeExtraction(parsed, text, options.allowBareName === true);
}

function parseJson(content: string): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new SieRequestError("The extractor did not return JSON.", 502);
  }
}

export function sanitizeExtraction(raw: unknown, source: string, allowBareName: boolean): Extraction {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const language = languageOf(source, record.language);
  const linesIn = Array.isArray(record.lines) ? record.lines.slice(0, 30) : [];
  const lines = linesIn
    .map((line) => sanitizeLine(line, source))
    .filter((line): line is ExtractedLine => line !== null);
  let customerName = typeof record.customer_name === "string" ? record.customer_name.trim() : null;
  if (customerName && !nameIsReal(customerName, source, lines, allowBareName)) {
    customerName = null;
  }
  if (!customerName && allowBareName) {
    customerName = bareName(source, lines);
  }
  return { customer_name: customerName, language, lines };
}

function sanitizeLine(raw: unknown, source: string): ExtractedLine | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const phrase = typeof record.phrase === "string" ? record.phrase.trim() : "";
  if (!phrase) return null;
  const unit = typeof record.unit === "string" && record.unit.trim() ? record.unit.trim().slice(0, 32) : null;
  const qtyRaw = typeof record.qty === "number" ? record.qty : typeof record.qty === "string" ? Number(record.qty) : null;
  const vague = VAGUE_QTY.test(phrase) || VAGUE_QTY.test(sourceSegment(source, phrase));
  const hasDigit = /\d/.test(fromDevanagariDigits(sourceSegment(source, phrase))) || /\d/.test(phrase);
  if (vague && !hasDigit) {
    return { phrase: phrase.slice(0, 240), qty: null, unit, qtyUnclear: true };
  }
  if (qtyRaw == null || !Number.isFinite(qtyRaw) || qtyRaw <= 0) {
    return { phrase: phrase.slice(0, 240), qty: 1, unit, qtyUnclear: false };
  }
  return { phrase: phrase.slice(0, 240), qty: qtyRaw, unit, qtyUnclear: false };
}

function sourceSegment(source: string, phrase: string): string {
  const index = source.toLowerCase().indexOf(phrase.toLowerCase().slice(0, 24));
  if (index < 0) return source;
  return source.slice(Math.max(0, index - 24), index + phrase.length + 24);
}

function nameIsReal(name: string, source: string, lines: ExtractedLine[], allowBareName: boolean): boolean {
  const cleaned = name.replace(/\s+/g, " ").trim();
  if (cleaned.length < 2 || cleaned.length > 80) return false;
  if (!source.toLowerCase().includes(cleaned.toLowerCase())) return false;
  const nameNorm = norm(cleaned);
  for (const line of lines) {
    const phrase = norm(line.phrase);
    if (!phrase) continue;
    if (phrase.includes(nameNorm) || nameNorm.includes(phrase)) return false;
  }
  if (allowBareName && bareName(source, lines) === cleaned) return true;
  return NAME_CUE.test(source);
}

function bareName(source: string, lines: ExtractedLine[]): string | null {
  if (lines.length > 0) return null;
  const text = source.replace(/\s+/g, " ").trim();
  if (!text || text.length > 60) return null;
  if (/[,\d]/.test(fromDevanagariDigits(text))) return null;
  const words = text.split(" ").filter(Boolean);
  if (words.length === 0 || words.length > 4) return null;
  if (VAGUE_QTY.test(text)) return null;
  return text;
}

export function languageOf(source: string, hinted: unknown): "hi" | "hinglish" {
  const dev = (source.match(/\p{Script=Devanagari}/gu) ?? []).length;
  const lat = (source.match(/[A-Za-z]/g) ?? []).length;
  if (dev >= 6 && dev > lat) return "hi";
  if (lat >= 6 && lat >= dev) return "hinglish";
  if (hinted === "hi" || hinted === "hinglish") return hinted;
  return dev > lat ? "hi" : "hinglish";
}

function norm(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function fromDevanagariDigits(value: string): string {
  return value.replace(/[०-९]/g, (digit) => String("०१२३४५६७८९".indexOf(digit)));
}
