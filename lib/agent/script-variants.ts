/**
 * Automatic script variants. When a product is created or seeded, its brand and
 * short product name is spelled (transliterated, never translated) once into Hindi,
 * Kannada, Tamil, Telugu and Malayalam by the SIE chat model, then stored as ordinary
 * aliases so the existing bge-m3 embedding and alias match read them with no extra schema.
 *
 * Why chat and not MADLAD/Hy-MT: those are translators. Given "Mother Dairy Milk" they return
 * "mother's milk", and "MTR" became "metro rail department". Gemma follows a strict spelling
 * instruction, so it is the primary, Qwen the fallback. The translators are dropped, since as a last
 * resort they would only add the translations the gate then has to reject.
 *
 * Every candidate passes lib/agent/script-variants-gate.ts before it is kept.
 *
 * Variants are plain aliases (products.aliases is text[]). A variant is
 * recognised by its script, so owner-learned aliases and slang (Latin) stay
 * separate and the backfill can skip languages a product already covers.
 * Generation is best-effort: any SIE failure returns what we have.
 */
import { chatFallbacks, models } from "../config/models";
import { chat } from "../sie";
import { failureReason } from "./chat-fallback";
import { gateVariant, stripSizes } from "./script-variants-gate";

export const VARIANT_LANGS = ["hi", "kn", "ta", "te", "ml"] as const;
export type VariantLang = (typeof VARIANT_LANGS)[number];
export type ScriptVariants = Partial<Record<VariantLang, string>>;

const SCRIPT_RE: Record<VariantLang, RegExp> = {
  hi: /[\u0900-\u097F]/,
  kn: /[\u0C80-\u0CFF]/,
  ta: /[\u0B80-\u0BFF]/,
  te: /[\u0C00-\u0C7F]/,
  ml: /[\u0D00-\u0D7F]/,
};

const LANG_NAME: Record<VariantLang, string> = {
  hi: "Hindi",
  kn: "Kannada",
  ta: "Tamil",
  te: "Telugu",
  ml: "Malayalam",
};

export type GenerateFn = (model: string, prompt: string, params?: { max_new_tokens?: number }) => Promise<string>;

export type RejectedVariant = { lang: VariantLang; text: string; similarity: number; reason: string };

const VARIANT_SCHEMA = {
  type: "object",
  properties: { text: { type: "string" } },
  required: ["text"],
  additionalProperties: false,
};

/** Default generator: one SIE chat completion with a {"text": "..."} json_schema answer. */
export const chatGenerate: GenerateFn = async (model, prompt, params) => {
  const completion = await chat({
    model,
    messages: [{ role: "user", content: prompt }],
    temperature: 0,
    max_tokens: params?.max_new_tokens ?? 96,
    response_format: {
      type: "json_schema",
      json_schema: { name: "script_variant", strict: true, schema: VARIANT_SCHEMA },
    },
  });
  try {
    const parsed = JSON.parse(completion.content) as { text?: unknown };
    return typeof parsed.text === "string" ? parsed.text : "";
  } catch {
    return completion.content;
  }
};

/** Accept only output in the target script: rejects empty, unchanged Latin and wrong-script text. */
export function cleanVariant(raw: string, lang: VariantLang, source: string): string | null {
  const text = raw.replace(/^["'`\s]+|["'`\s]+$/g, "").replace(/\s+/g, " ").trim();
  if (!text || text.length > 120) return null;
  if (text.toLowerCase() === source.trim().toLowerCase()) return null;
  if (!SCRIPT_RE[lang].test(text)) return null;
  return text;
}

export function prompt(lang: VariantLang, name: string): string {
  const language = LANG_NAME[lang];
  return (
    `Spell the Indian grocery product name "${name}" in ${language} script, the way it sounds when read aloud. ` +
    `Transliterate every word, brand and product, phonetically into ${language} letters. ` +
    `Never translate meanings: "Mother Dairy" stays the sounds "mother dairy", not "mother's milk"; "Tata" stays Tata. ` +
    `Do not add, drop or replace words. Do not write numbers, sizes or units. ` +
    `No explanation, no punctuation. Answer with the ${language} text only.`
  );
}

/** First candidate that is in the target script and passes the gate. Otherwise the closest rejection. */
async function variantFor(
  name: string,
  lang: VariantLang,
  gen: GenerateFn,
  log: (message: string) => void,
): Promise<{ value: string | null; rejected: RejectedVariant | null }> {
  let rejected: RejectedVariant | null = null;
  for (const model of [models.chat, ...chatFallbacks]) {
    try {
      const raw = await gen(model, prompt(lang, name), { max_new_tokens: 96 });
      const text = cleanVariant(raw, lang, name);
      if (!text) continue;
      const verdict = gateVariant(text, name);
      if (verdict.ok) return { value: verdict.text, rejected: null };
      if (!rejected || verdict.similarity > rejected.similarity) {
        rejected = { lang, text, similarity: verdict.similarity, reason: verdict.reason ?? "rejected" };
      }
    } catch (err) {
      log(`script-variants: ${model} failed for ${lang}: ${failureReason(err)}`);
    }
  }
  return { value: null, rejected };
}

/** Script language of an alias (first matching script), or null for Latin and other text. */
export function variantLangOf(alias: string): VariantLang | null {
  return VARIANT_LANGS.find((lang) => SCRIPT_RE[lang].test(alias)) ?? null;
}

/** Languages whose script is not yet present in the given aliases. */
export function missingVariantLangs(aliases: readonly string[]): VariantLang[] {
  return VARIANT_LANGS.filter((lang) => !aliases.some((alias) => SCRIPT_RE[lang].test(alias)));
}

/** Generate name variants for the requested languages (default all five). Never throws. */
export async function generateScriptVariantsDetailed(
  name: string,
  options: { langs?: readonly VariantLang[]; generate?: GenerateFn; log?: (message: string) => void } = {},
): Promise<{ variants: ScriptVariants; rejected: RejectedVariant[] }> {
  const brand = stripSizes(name.trim());
  if (!brand) return { variants: {}, rejected: [] };
  const gen = options.generate ?? chatGenerate;
  const log = options.log ?? ((message: string) => console.warn(message));
  const langs = options.langs ?? VARIANT_LANGS;
  const results = await Promise.all(langs.map((lang) => variantFor(brand, lang, gen, log)));
  const variants: ScriptVariants = {};
  const rejected: RejectedVariant[] = [];
  const seen = new Set<string>();
  langs.forEach((lang, index) => {
    const { value, rejected: miss } = results[index]!;
    if (!value) {
      if (miss) rejected.push(miss);
      return;
    }
    if (seen.has(value)) return;
    seen.add(value);
    variants[lang] = value;
  });
  return { variants, rejected };
}

export async function generateScriptVariants(
  name: string,
  options: Parameters<typeof generateScriptVariantsDetailed>[1] = {},
): Promise<ScriptVariants> {
  return (await generateScriptVariantsDetailed(name, options)).variants;
}

/**
 * Aliases plus any script variants the product is missing. Returns the input
 * unchanged when everything is already covered or SIE is unavailable.
 * `rejected` lists candidates the gate refused, for the backfill dry run.
 */
export async function withScriptVariants(
  name: string,
  aliases: readonly string[],
  options: Parameters<typeof generateScriptVariantsDetailed>[1] = {},
): Promise<{ aliases: string[]; added: string[]; rejected: RejectedVariant[] }> {
  const langs = missingVariantLangs([name, ...aliases]);
  if (langs.length === 0) return { aliases: [...aliases], added: [], rejected: [] };
  const { variants, rejected } = await generateScriptVariantsDetailed(name, { ...options, langs });
  const existing = new Set(aliases.map((alias) => alias.trim().toLowerCase()));
  const added = Object.values(variants).filter((value): value is string => !!value && !existing.has(value.toLowerCase()));
  return { aliases: [...aliases, ...added], added, rejected };
}
