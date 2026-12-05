/**
 * Automatic script variants. When a product is created or seeded, its name is
 * translated or transliterated once into Hindi, Kannada, Tamil, Telugu and
 * Malayalam via SIE, then stored as ordinary aliases so the existing bge-m3
 * embedding and alias match read them with no extra schema.
 *
 * Variants are plain aliases (products.aliases is text[]). A variant is
 * recognised by its script, so owner-learned aliases and slang (Latin) stay
 * separate and the backfill can skip languages a product already covers.
 * Generation is best-effort: any SIE failure returns what we have.
 */
import { models, translateFallbacks } from "../config/models";
import { generate } from "../sie";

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

/** Accept only output in the target script: rejects empty, unchanged Latin and wrong-script text. */
export function cleanVariant(raw: string, lang: VariantLang, source: string): string | null {
  const text = raw.replace(/^["'`\s]+|["'`\s]+$/g, "").replace(/\s+/g, " ").trim();
  if (!text || text.length > 120) return null;
  if (text.toLowerCase() === source.trim().toLowerCase()) return null;
  if (!SCRIPT_RE[lang].test(text)) return null;
  return text;
}

function prompts(model: string, lang: VariantLang, name: string): string {
  if (model === models.translate) return `<2${lang}> ${name}`;
  return (
    `Write the product name "${name}" as a shopkeeper in India would write it in ${LANG_NAME[lang]} script. ` +
    `Transliterate brand names. Reply with the ${LANG_NAME[lang]} text only.\n`
  );
}

async function variantFor(
  name: string,
  lang: VariantLang,
  gen: GenerateFn,
  log: (message: string) => void,
): Promise<string | null> {
  for (const model of [models.translate, ...translateFallbacks]) {
    try {
      const out = cleanVariant(await gen(model, prompts(model, lang, name), { max_new_tokens: 48 }), lang, name);
      if (out) return out;
    } catch (err) {
      log(`script-variants: ${model} failed for ${lang}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return null;
}

/** Languages whose script is not yet present in the given aliases. */
export function missingVariantLangs(aliases: readonly string[]): VariantLang[] {
  return VARIANT_LANGS.filter((lang) => !aliases.some((alias) => SCRIPT_RE[lang].test(alias)));
}

/** Generate name variants for the requested languages (default all five). Never throws. */
export async function generateScriptVariants(
  name: string,
  options: { langs?: readonly VariantLang[]; generate?: GenerateFn; log?: (message: string) => void } = {},
): Promise<ScriptVariants> {
  const trimmed = name.trim();
  if (!trimmed) return {};
  const gen = options.generate ?? generate;
  const log = options.log ?? ((message: string) => console.warn(message));
  const langs = options.langs ?? VARIANT_LANGS;
  const results = await Promise.all(langs.map((lang) => variantFor(trimmed, lang, gen, log)));
  const out: ScriptVariants = {};
  const seen = new Set<string>();
  langs.forEach((lang, index) => {
    const value = results[index];
    if (!value || seen.has(value)) return;
    seen.add(value);
    out[lang] = value;
  });
  return out;
}

/**
 * Aliases plus any script variants the product is missing. Returns the input
 * unchanged when everything is already covered or SIE is unavailable.
 */
export async function withScriptVariants(
  name: string,
  aliases: readonly string[],
  options: Parameters<typeof generateScriptVariants>[1] = {},
): Promise<{ aliases: string[]; added: string[] }> {
  const langs = missingVariantLangs([name, ...aliases]);
  if (langs.length === 0) return { aliases: [...aliases], added: [] };
  const variants = await generateScriptVariants(name, { ...options, langs });
  const existing = new Set(aliases.map((alias) => alias.trim().toLowerCase()));
  const added = Object.values(variants).filter((value): value is string => !!value && !existing.has(value.toLowerCase()));
  return { aliases: [...aliases, ...added], added };
}
