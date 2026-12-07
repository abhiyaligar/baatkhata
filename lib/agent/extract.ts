import { extractDeadlineMs, extractPrimaryCall } from "../config/timeouts";
import { ITEMS_STATUS, STILL_READING_STATUS, stillReadingStatus, withStatusTicks, type StatusEmitter } from "../inbound-stream";
import { detectLanguage, isLanguageId, toAsciiDigits, type LanguageId } from "../languages";
import {
  hasAdditiveCue,
  isClearOosText,
  isRemoveLineText,
  isSubstituteText,
} from "../payment-choice";
import { isSieOutage, SieRequestError } from "../sie";
import { stripPriceHint } from "./alias-match";
import { chatWithFallback } from "./chat-fallback";
import { withDeadline, DeadlineError } from "./deadline";
import { parseListByRules, type RuleLine } from "./rule-parse";

export type ExtractedLine = {
  phrase: string;
  gloss: string | null;
  /** Latin / English brand form of the phrase (ಪಾರ್ಲೆ-ಜಿ -> Parle-G). Null or absent when the model gave none. */
  normalized?: string | null;
  qty: number | null;
  unit: string | null;
  qtyUnclear: boolean;
  /**
   * Set when the line is a cart line that was already matched. The cart is carried forward as it is:
   * re-matching the customer's old words ("a dove soap") could pick a different SKU than the one chosen.
   */
  pinnedProductId?: string | null;
};

export type Extraction = {
  customer_name: string | null;
  language: LanguageId;
  lines: ExtractedLine[];
};

export type ExtractOptions = {
  allowBareName?: boolean;
  onStatus?: StatusEmitter;
  /** Account / Settings default when detection cannot decide. */
  preferredLanguage?: LanguageId | null;
  /**
   * Native-script lines (Kannada, Tamil, ...) skip the model only when this says every rule
   * line is a confident catalogue match. Without it they always go to the model.
   */
  rulesAreConfident?: (lines: RuleLine[]) => Promise<boolean>;
};

/** Extraction must not sit on the 150s default chat timeout. */
export const EXTRACT_CALL = extractPrimaryCall;

/** Compact system prompt. The JSON schema lives only in response_format. */
export const EXTRACT_INSTRUCTION = [
  "Extract a kirana shopping list from messy Indian / code-mixed text (Hinglish, Kanglish, Kannada, and the rest). JSON only.",
  "customer_name is null unless a person is named. A name before mere/ke liye counts (e.g. 'chotu mere liye 2 biscuits'). Never invent a name from a product.",
  "One product per lines[]. Split on commas and aur/and/और/maata/matte/mattu. phrase = product words only, in the customer's script; gloss = Latin product words (yanni/enne/ಎಣ್ಣೆ → oil).",
  "normalized = the Latin/English brand or product name (ಪಾರ್ಲೆ-ಜಿ → Parle-G, मैगी/ಮ್ಯಾಗಿ/மேகி/మ్యాగీ/മാഗി → Maggi, ಹಾಲು → milk). Always Latin letters.",
  "Quantity words in any script (ಒಂದು ಎರಡು, एक दो, ஒரு இரண்டு, ఒకటి రెండు, ഒന്ന് രണ്ട്, onda eradu) set qty and are NOT part of the phrase. Filler verbs (ಬೇಕು, चाहिए, venam, venum, kavali, beku, ವೇಣಂ, வேண்டும், కావాలి, വേണം) are NOT part of the phrase.",
  "qty = buy count only. onda/ondhu/ಒಂದು = 1. Pack size like Maggi 12 or atta 5kg stays in phrase/gloss, not qty. qty=1 when clearly one; qty=null for vague thoda/lots. unit = pcs|kg|bag|box|bottle or JSON null.",
].join(" ");

/** SIE rejects JSON Schema type arrays. Nullable fields use anyOf. */
function nullable(type: "string" | "number") {
  return { anyOf: [{ type }, { type: "null" }] };
}

const LINE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    phrase: { type: "string" },
    gloss: { type: "string" },
    normalized: { type: "string" },
    qty: nullable("number"),
    unit: nullable("string"),
  },
  required: ["phrase", "gloss", "normalized", "qty", "unit"],
} as const;

export const EXTRACTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    customer_name: nullable("string"),
    lines: { type: "array", items: LINE_SCHEMA },
  },
  required: ["customer_name", "lines"],
} as const;

const VAGUE_QTY =
  /(\blots?\b|\bsome\b|\bthoda\b|\bthodi\b|\bbahut\b|\bkuch\b|\bkaafi\b|\bkaffi\b|\bzyada\b|\badhik\b|\bmany\b|\bfew\b|थोड़ा|थोडा|बहुत|कुछ|काफी|काफ़ी|ज्यादा|अधिक)/i;

const NAME_CUE =
  /(\bnaam\b|\bname\b|मेरा नाम|मेरा|मैं|main\s+\p{L}|\bmera\b|\bmere\b|\bmeri\b|\bi am\b|\bthis is\b|\bbol raha\b|\bbol rahi\b|(?:mere|mera|meri|मेरे|मेरा|मेरी)\s+(?:liye|lie|lye|लिए)|(?:ke|के)\s+(?:liye|लिए))/iu;

const ADDRESS = new Set(["bhai", "bhaiya", "yaar", "dost", "bro", "sir", "madam", "uncle", "aunty", "ji", "please", "pls"]);

export async function extractOrder(rawText: string, options: ExtractOptions = {}): Promise<Extraction> {
  const text = rawText.trim();
  const preferred =
    options.preferredLanguage && isLanguageId(options.preferredLanguage)
      ? options.preferredLanguage
      : undefined;
  if (!text) {
    return { customer_name: null, language: preferred ?? "hinglish", lines: [] };
  }
  // Bare counts / punctuation ("2", "ok 3") carry no product: rules answer, never the model.
  if (/^\d[\d\s.,]*$/.test(toAsciiDigits(text))) {
    return { customer_name: null, language: languageOf(text, preferred), lines: [] };
  }
  const normalized = normalizeSpokenList(text);
  // Rules first: a clean list never waits on a model. A phrase still in a script the
  // alias table cannot read (Kannada, Tamil, ...) falls through to the model for its Latin form.
  const ruled = parseListByRules(normalized);
  if (ruled.confident) {
    if (!ruled.lines.some((line) => hasUnreadScript(line.phrase))) {
      return fromRules(ruled.lines, text, options, preferred);
    }
    // Native script: same rule as Latin. Answer from rules when every line is a confident match.
    if (options.rulesAreConfident && (await safeConfident(options.rulesAreConfident, ruled.lines))) {
      return fromRules(ruled.lines, text, options, preferred);
    }
  }
  const forModel = toAsciiDigits(normalized);
  const body = {
    temperature: 0,
    max_tokens: 500,
    messages: [
      { role: "system" as const, content: EXTRACT_INSTRUCTION },
      { role: "user" as const, content: forModel },
    ],
    response_format: {
      type: "json_schema" as const,
      json_schema: { name: "order_lines", strict: true, schema: EXTRACTION_SCHEMA },
    },
  };
  let completion: Awaited<ReturnType<typeof chatWithFallback>>;
  try {
    completion = await withDeadline(
      withStatusTicks(
        options.onStatus,
        [ITEMS_STATUS, STILL_READING_STATUS, STILL_READING_STATUS],
        async () => {
          // Primary model, then the fallback chain on MODEL_NOT_FOUND / 5xx / timeout.
          return chatWithFallback(body, {
            onFallback: (model) => options.onStatus?.(stillReadingStatus(model), { model, stage: "still_reading" }),
          });
        },
      ),
      // The whole chain fits inside the hard stop; rules answer after that.
      extractDeadlineMs,
      "extract",
    );
  } catch (err) {
    // Model slow or down: keep whatever the rules could read instead of failing the message.
    if ((isSieOutage(err) || err instanceof DeadlineError) && ruled.lines.length > 0) {
      return fromRules(ruled.lines, text, options, preferred, ruled.unparsed);
    }
    throw err;
  }
  if (completion.finishReason === "length") {
    throw new SieRequestError("The extractor stopped before the JSON was complete.", 502);
  }
  const parsed = parseJson(completion.content);
  const sanitized = sanitizeExtraction(parsed, text, options.allowBareName === true, preferred);
  const heuristic = heuristicListLines(text);
  // Prefer the deterministic Kanglish/Kannada split when the chat model drops or merges items.
  if (heuristic.length > sanitized.lines.length) {
    return sanitizeExtraction(
      { customer_name: sanitized.customer_name, lines: heuristic },
      text,
      options.allowBareName === true,
      preferred,
    );
  }
  return sanitized;
}

async function safeConfident(check: (lines: RuleLine[]) => Promise<boolean>, lines: RuleLine[]): Promise<boolean> {
  try {
    return await check(lines);
  } catch {
    return false;
  }
}

/** Letters outside Latin and Devanagari: the alias table has no entry for them. */
function hasUnreadScript(phrase: string): boolean {
  return /[^\p{Script=Latin}\p{Script=Devanagari}\p{Script=Common}\p{Script=Inherited}]/u.test(phrase);
}

function fromRules(
  ruleLines: RuleLine[],
  source: string,
  options: ExtractOptions,
  preferred: LanguageId | undefined,
  leftovers: string[] = [],
): Extraction {
  const lines: ExtractedLine[] = [...ruleLines, ...leftovers.map((part) => ({
    phrase: part.slice(0, 240), gloss: null, qty: 1, unit: null, qtyUnclear: false as const, explicitQty: false,
  }))].map((line) => ({
    phrase: line.phrase,
    gloss: line.gloss,
    qty: line.qty,
    unit: line.unit,
    qtyUnclear: false,
  }));
  let customerName = leadingCustomerName(source, lines);
  if (!customerName && options.allowBareName) customerName = bareName(source, lines);
  return { customer_name: customerName, language: languageOf(source, preferred), lines };
}

/** Keep Indic virama / vowel-sign clusters inside the word token. */
function replaceSpokenWord(source: string, words: string[], replacement: string): string {
  if (words.length === 0) return source;
  const body = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}\\p{M}])(${body})(?=$|[^\\p{L}\\p{N}\\p{M}])`, "giu");
  return source.replace(pattern, `$1${replacement}`);
}

/**
 * Fold South/North Indian count, "and", oil, and brand words into a plain
 * Hinglish kirana list so extract + match stay stable across mixes.
 */
export function normalizeSpokenList(text: string): string {
  let out = toAsciiDigits(text);

  // "Parle -G" / "Parle - G" -> "parle g" before the brand anchor below.
  out = out.replace(/parle\s*-\s*g\b/gi, "parle g");

  // Imperative "send/give" closers — strip before दो/do becomes the digit 2.
  out = out.replace(/\b(?:bhej|bhejo|de|dena|dijiye|do)\s+do\b/gi, " ");
  out = out.replace(/भेज\s*दो/g, " ");
  out = out.replace(/दे\s*दो/g, " ");
  out = out.replace(/दीजिए/g, " ");

  // Counts → digits (Latin mixes + native scripts).
  out = replaceSpokenWord(
    out,
    [
      "onda",
      "ondhu",
      "ondu",
      "ಒಂದು",
      "okati",
      "okka",
      "oka",
      "ఒక",
      "ఒకటి",
      "oru",
      "ondru",
      "ஒரு",
      "ஒன்று",
      "ഒരു",
      "ഒന്ന്",
      "onnu",
      "ek",
      "ekta",
      "ikk",
      "ikkah",
      "eutaa",
      "euta",
      "gotie",
      "एक",
      "একটা",
      "এক",
      "એક",
      "ਇੱਕ",
      "ایک",
    ],
    "1",
  );
  out = replaceSpokenWord(
    out,
    ["eradu", "eradhu", "ಎರಡು", "rendu", "irandu", "randu", "ரெண்டு", "இரண்டு", "రెండు", "രണ്ട്", "दो", "দুই", "બે", "be", "ਦੋ"],
    "2",
  );
  out = replaceSpokenWord(out, ["mooru", "ಮೂರು", "moodu", "moonu", "moonnu", "moondru", "மூன்று", "மூணு", "మూడు", "മൂന്ന്", "तीन", "teen"], "3");
  out = replaceSpokenWord(out, ["naalku", "nalku", "ನಾಲ್ಕು", "naalugu", "nalugu", "naalu", "நாலு", "நான்கு", "నాలుగు", "നാല്", "चार"], "4");
  out = replaceSpokenWord(
    out,
    ["aidu", "ಐದು", "aidhu", "aindhu", "anju", "anchu", "ஐந்து", "ఐదు", "അഞ്ച്", "पांच", "पाँच", "পাঁচ", "paanch", "panch"],
    "5",
  );
  // 6-10 in Tamil / Telugu / Malayalam (Latin and native script).
  out = replaceSpokenWord(out, ["aaru", "ஆறு", "ఆరు", "ആറ്"], "6");
  out = replaceSpokenWord(out, ["ezhu", "yezhu", "ஏழு", "ఏడు", "ഏഴ്"], "7");
  out = replaceSpokenWord(out, ["ettu", "enimidi", "எட்டு", "ఎనిమిది", "എട്ട്"], "8");
  out = replaceSpokenWord(out, ["onbadhu", "onpathu", "tommidi", "ஒன்பது", "తొమ్మిది", "ഒമ്പത്"], "9");
  out = replaceSpokenWord(out, ["pathu", "padi", "பத்து", "పది", "പത്ത്"], "10");

  // "and" / next-item cues → aur
  out = replaceSpokenWord(
    out,
    [
      "maata",
      "matte",
      "mattu",
      "ಮತ್ತು",
      "inko",
      "inka",
      "mariyu",
      "మరియు",
      "innoru",
      "pinne",
      "koode",
      "appuram",
      "aparam",
      "aprom",
      "um",
      "மற்றும்",
      "ഒപ്പം",
      "കൂടെ",
      "ani",
      "आणि",
      "ar",
      "aar",
      "au",
      "আর",
      "ane",
      "અને",
      "te",
      "ate",
      "ਤੇ",
      "ra",
      "ଏବଂ",
      "aur",
      "and",
      "और",
    ],
    "aur",
  );

  // Oil synonyms
  out = replaceSpokenWord(
    out,
    ["yanni", "yenni", "yenne", "yenna", "enne", "enni", "enney", "ಎಣ್ಣೆ", "enney", "எண்ணெய்", "എണ്ണ", "तेल", "তেল", "તેલ", "ਤੇਲ", "تیل"],
    "oil",
  );

  // Brand / product anchors the chat model often mangles in Tamil/Gujarati/etc.
  out = replaceSpokenWord(
    out,
    ["colgate", "कोलगेट", "ಕಾಲ್ಗೇಟ್", "కోల్గేట్", "கால்கேட்", "കോൾഗേറ്റ്", "কোলগেট", "કોલગેટ", "ਕੋਲਗੇਟ", "کولگیٹ", "cake"],
    "colgate",
  );
  out = replaceSpokenWord(
    out,
    ["atta", "aata", "आटा", "ಆಟಾ", "ಆಟ್ಟಾ", "అట్టా", "அட்டா", "അട്ട", "আটা", "આટા", "ਆਟਾ", "آٹا"],
    "atta",
  );
  out = replaceSpokenWord(out, ["lux", "ಲಕ್ಸ್", "లక్స్", "லக்ஸ்", "লাক্স", "લક્સ"], "lux");
  out = replaceSpokenWord(
    out,
    ["soap", "ಸೋಪ್", "సోప్", "சோப்", "സോപ്പ്", "साबुन", "sabun"],
    "soap",
  );
  out = replaceSpokenWord(
    out,
    ["biscuit", "biscuits", "பிஸ்கட்", "ബിസ്ക്കറ്റ്", "बिस्किट", "বিস্কুট", "ಬಿಸ್ಕೆಟ್"],
    "biscuit",
  );
  out = replaceSpokenWord(
    out,
    ["parle-g", "parleg", "parle g", "parle", "पार्ले", "पारले"],
    "parle g",
  );
  out = out.replace(/\btooth\s*brush\b/gi, "toothbrush");
  out = out.replace(/டூத்\s*பிரஷ்/gi, "toothbrush");
  out = replaceSpokenWord(
    out,
    ["toothbrush", "டூத்பிரஷ்", "brush", "brushes", "பிரஷ்", "ब्रश", "टूथब्रश"],
    "toothbrush",
  );
  out = replaceSpokenWord(
    out,
    ["rice", "chawal", "chaawal", "chaval", "चावल", "அரிசி", "അരി", "ಅಕ್ಕಿ", "బియ్యం", "চাল", "ચોખા"],
    "rice",
  );
  out = replaceSpokenWord(
    out,
    ["milk", "doodh", "dudh", "दूध", "ಹಾಲು", "haal", "haalu", "paal", "paalu", "paalum", "பால்", "പാൽ", "పాలు", "দুধ", "દૂધ"],
    "milk",
  );
  out = replaceSpokenWord(
    out,
    ["sugar", "chini", "cheeni", "sakkare", "sakkre", "चीनी", "शक्कर", "ಸಕ್ಕರೆ", "சர்க்கரை", "പഞ്ചസാര", "చక్కెర"],
    "sugar",
  );
  out = replaceSpokenWord(
    out,
    ["tea", "chai", "chaha", "chaya", "चाय", "चहा", "ಚಹಾ", "டீ", "ചായ", "టీ"],
    "tea",
  );
  out = replaceSpokenWord(
    out,
    ["sunflower", "ಸನ್‌ಫ್ಲವರ್", "సన్‌ఫ్లవర్", "சன்ஃப்ளவர்", "സൺഫ്ലവർ", "सूरजमुखी", "সূর্যমুখী"],
    "sunflower",
  );
  out = replaceSpokenWord(out, ["red", "lal", "लाल", "ರೆಡ್", "రెడ్", "ரெட்", "റെഡ്", "রেড", "રેડ", "ਰੈਡ", "ریڈ"], "red");

  // Desire / filler verbs that are not products.
  out = replaceSpokenWord(
    out,
    [
      "beku",
      "ಬೇಕು",
      "ಬೇಕಾಗಿದೆ",
      "ವೇಣಂ",
      "வேண்டும்",
      "வேணும்",
      "வேண்டும்மா",
      "కావాలి",
      "కావాలండి",
      "വേണം",
      "വേണ്ടത്",
      "vendum",
      "kavala",
      "kaavali",
      "beda",
      "kavali",
      "venam",
      "venum",
      "venumna",
      "venumaa",
      "joie",
      "જોઈએ",
      "pahije",
      "lagbe",
      "chahida",
      "zaroorat",
      "chahiye",
      "chahie",
      "chahinchha",
      "चाहिए",
      "چاہیے",
      "लागবে",
      "darkar",
      "these",
      "this",
      "venom",
      "paste",
      "toothpaste",
      "pahije",
      "पाहिजे",
      "dena",
      "dijiye",
      "bhejo",
      "bhej",
    ],
    " ",
  );

  // Pronouns / "for me" cues that stick onto the first product otherwise.
  out = replaceSpokenWord(
    out,
    [
      "nange",
      "nangge",
      "nanage",
      "enge",
      "enakku",
      "enaku",
      "mule",
      "mala",
      "malaa",
      "amar",
      "amake",
      "mujhe",
      "मुझे",
      "mera",
      "mere",
      "meri",
      "main",
      "i",
      "me",
    ],
    " ",
  );

  return out.replace(/\s+/g, " ").trim();
}

/** Last-resort split when the chat model returns no lines for a clear list. */
export function heuristicListLines(source: string): Array<{
  phrase: string;
  gloss: string;
  qty: number;
  unit: string | null;
}> {
  const normalized = normalizeSpokenList(source);
  const parts = normalized
    .split(/\s+(?:aur|and|और)\s+|[,;]/i)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return [];
  const lines = parts.flatMap((part) => {
    if (!looksLikeItem(part) && !/\d/.test(part)) return [];
    const qty = leadingQty(part) ?? 1;
    const phrase = part.replace(/^\d+\s+/, "").trim() || part;
    if (phrase.length < 2) return [];
    return [{ phrase, gloss: enrichOilGloss(phrase, source), qty, unit: null as string | null }];
  });
  return lines;
}

function parseJson(content: string): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new SieRequestError("The extractor did not return JSON.", 502);
  }
}

export function sanitizeExtraction(
  raw: unknown,
  source: string,
  allowBareName: boolean,
  preferredLanguage?: LanguageId,
): Extraction {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const language = languageOf(source, preferredLanguage);
  const linesIn = Array.isArray(record.lines) ? record.lines.slice(0, 30) : [];
  const lines = linesIn
    .map((line) => sanitizeLine(line, source))
    .filter((line): line is ExtractedLine => line !== null)
    .filter((line) => !isGreetingOnly(line.phrase) && !isGreetingOnly(line.gloss ?? ""));
  let customerName = typeof record.customer_name === "string" ? record.customer_name.trim() : null;
  if (customerName && !nameIsReal(customerName, source, lines, allowBareName)) {
    customerName = null;
  }
  if (!customerName) {
    customerName = leadingCustomerName(source, lines);
  }
  if (!customerName && allowBareName) {
    customerName = bareName(source, lines);
  }
  return { customer_name: customerName, language, lines: expandMergedLines(lines) };
}

/** The model sometimes glues two products into one line. Split those and drop the duplicate. */
export function expandMergedLines(lines: ExtractedLine[]): ExtractedLine[] {
  const expanded = lines.flatMap((line) => splitMergedLine(line));
  const seen = new Set<string>();
  const unique: ExtractedLine[] = [];
  for (const line of expanded) {
    const key = `${norm(line.gloss || line.phrase).replace(/ /g, "")}|${line.qty ?? ""}|${line.qtyUnclear}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(line);
  }
  return unique;
}

function splitMergedLine(line: ExtractedLine): ExtractedLine[] {
  if (line.qtyUnclear) return [line];
  const glossParts = itemParts(line.gloss ?? "");
  const phraseParts = itemParts(line.phrase);
  const useGloss = glossParts.length >= 2;
  const parts = useGloss ? glossParts : phraseParts;
  if (parts.length < 2) return [line];
  const phrases = phraseParts.length === parts.length ? phraseParts : null;
  return parts.map((part, index) => {
    const phrase = phrases?.[index] ?? part;
    const gloss = useGloss ? part : line.gloss;
    const qty = leadingQty(phrase) ?? leadingQty(part) ?? (index === 0 ? line.qty : 1);
    return {
      phrase: phrase.slice(0, 240),
      gloss: gloss ? gloss.slice(0, 240) : null,
      normalized: null,
      qty,
      unit: line.unit,
      qtyUnclear: false,
    };
  });
}

function itemParts(text: string): string[] {
  const parts = text
    .split(/\s+(?:aur|and|और|आणि|maata|matte|mattu|ಮತ್ತು)\s+|[,;]/i)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return [];
  if (!parts.every(looksLikeItem)) return [];
  return parts;
}

/** Colour / size words that are not products on their own ("colgate red and white"). */
const MODIFIER_ONLY = new Set([
  "red",
  "white",
  "blue",
  "green",
  "black",
  "lal",
  "large",
  "small",
  "big",
  "fresh",
  "new",
  "old",
  "pack",
  "box",
  "bottle",
  "wala",
  "wali",
  "wale",
  "वाला",
  "वाली",
]);

const GREETING_WORDS = new Set([
  "hello",
  "hallo",
  "hi",
  "hey",
  "yo",
  "sup",
  "vanakkam",
  "namaste",
  "namaskar",
  "hola",
  "good",
  "morning",
  "evening",
  "afternoon",
]);

function looksLikeItem(text: string): boolean {
  if (text.length < 3) return false;
  if (isGreetingOnly(text)) return false;
  if (/\d/.test(toAsciiDigits(text))) return true;
  const words = text.split(/\s+/).filter((word) => word.length > 2 && /[A-Za-z\p{L}]/u.test(word));
  if (words.length >= 2) return true;
  // Single product tokens: toothbrush, biscuits, colgate, maggi — not bare "white".
  if (words.length === 1) {
    const word = words[0]!.toLowerCase();
    if (MODIFIER_ONLY.has(word) || GREETING_WORDS.has(word) || ADDRESS.has(word)) return false;
    return word.length >= 4;
  }
  return false;
}

function isGreetingOnly(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return false;
  return words.every((word) => GREETING_WORDS.has(word) || ADDRESS.has(word));
}

const PACK_UNIT = String.raw`(?:kg|g|gm|ml|l|kilo|kilos|किलो|लीटर|liter|litre)`;

function leadingQty(text: string): number | null {
  const ascii = toAsciiDigits(text).trim();
  // "5 किलो atta" / "5kg atta" — digit is pack size, not buy count.
  if (new RegExp(`^\\d+\\s*${PACK_UNIT}(?=$|[^\\p{L}\\p{N}])`, "iu").test(ascii)) return null;
  const match = ascii.match(/^(\d{1,2})(?:\s+|\s*$)/);
  if (!match) return null;
  const qty = Number(match[1]);
  return qty > 0 ? qty : null;
}

function statedQty(phrase: string, source: string): number | null {
  return leadingQty(phrase) ?? qtyBeforePhrase(source, phrase);
}

function qtyBeforePhrase(source: string, phrase: string): number | null {
  const ascii = toAsciiDigits(source);
  const needle = toAsciiDigits(phrase).slice(0, 24).trim().toLowerCase();
  if (needle.length < 3) return null;
  const index = ascii.toLowerCase().indexOf(needle);
  if (index < 0) return null;
  const before = ascii.slice(Math.max(0, index - 12), index);
  if (new RegExp(`${PACK_UNIT}\\s*$`, "iu").test(before)) return null;
  const match = before.match(/(\d{1,2})\s*$/);
  if (!match) return null;
  const qty = Number(match[1]);
  return qty > 0 ? qty : null;
}

function sanitizeLine(raw: unknown, source: string): ExtractedLine | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const phrase = typeof record.phrase === "string" ? record.phrase.trim() : "";
  if (!phrase) return null;
  const gloss = groundedGloss(phrase, latinGloss(record.gloss), source);
  const latinForm = latinGloss(record.normalized)?.slice(0, 240) ?? null;
  const unit = cleanUnit(record.unit);
  const qtyRaw = typeof record.qty === "number" ? record.qty : typeof record.qty === "string" ? Number(record.qty) : null;
  const vague = VAGUE_QTY.test(phrase) || VAGUE_QTY.test(sourceSegment(source, phrase));
  const hasDigit = /\d/.test(toAsciiDigits(sourceSegment(source, phrase))) || /\d/.test(toAsciiDigits(phrase));
  const kept = phrase.slice(0, 240);
  const keptGloss = gloss;
  if (vague && !hasDigit) {
    return { phrase: kept, gloss: keptGloss, normalized: latinForm, qty: null, unit, qtyUnclear: true };
  }
  const stated = statedQty(kept, source) ?? statedQty(normalizeSpokenList(kept), normalizeSpokenList(source));
  const packSize =
    packSizeNumber(kept) ??
    packSizeNumber(keptGloss ?? "") ??
    packSizeNumber(normalizeSpokenList(kept)) ??
    packSizeNumber(normalizeSpokenList(sourceSegment(source, kept)));
  let qty = stated;
  if (qty != null && packSize != null && qty === packSize) {
    // "पाँच किलो atta" → spoken "5 किलो atta": 5 is the bag size, buy one.
    qty = 1;
  } else if (qty == null) {
    const modelQty =
      qtyRaw != null &&
      Number.isFinite(qtyRaw) &&
      qtyRaw > 0 &&
      qtyRaw !== packSize &&
      !(onlyPackSizeInSource(source, qtyRaw) && leadingQty(kept) == null) &&
      // Drop invented counts (e.g. model reads imperative "भेज दो" as qty 2).
      !(qtyRaw > 1 && leadingQty(kept) == null && !countAppearsInSource(source, qtyRaw));
    qty = modelQty ? qtyRaw! : 1;
  }
  return { phrase: kept, gloss: keptGloss, normalized: latinForm, qty, unit, qtyUnclear: false };
}

/** True when the digit only appears as a pack size (5kg / 5 किलो), not as a buy count. */
function onlyPackSizeInSource(source: string, qty: number): boolean {
  const ascii = toAsciiDigits(normalizeSpokenList(source));
  // Avoid \\b — it does not treat Devanagari as word characters.
  const asPack = new RegExp(
    `(?:^|[^\\d])${qty}\\s*(?:kg|g|gm|ml|l|kilo|किलो)(?=$|[^\\p{L}\\p{N}])`,
    "iu",
  );
  if (!asPack.test(ascii)) return false;
  const asBuy = new RegExp(`(?:^|[^\\d])${qty}\\s+(?!kg|g|gm|ml|l|kilo|किलो)`, "iu");
  return !asBuy.test(ascii);
}

function countAppearsInSource(source: string, qty: number): boolean {
  const ascii = toAsciiDigits(normalizeSpokenList(source));
  return new RegExp(`(?:^|[^\\d])${qty}(?:\\s+|$)`).test(ascii);
}

function groundedGloss(phrase: string, gloss: string | null, source: string): string | null {
  const base =
    gloss && sharesProductToken(phrase, gloss) ? gloss : /[A-Za-z]/.test(phrase) ? phrase.replace(/^\d+\s+/, "").trim() : gloss;
  if (!base) return null;
  const enriched = enrichOilGloss(base, `${phrase} ${source}`);
  return /[A-Za-z]/.test(enriched) ? enriched.slice(0, 240) : null;
}

function sharesProductToken(left: string, right: string): boolean {
  const a = productWords(left);
  const b = productWords(right);
  return a.some((word) => b.includes(word));
}

function enrichOilGloss(text: string, source: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  const lineLower = line.toLowerCase();
  const oilCue = /(?:oil|tel|तेल|yanni|yenni|enne|enni|yenna|ಎಣ್ಣೆ)/i;
  // Only rewrite this line when the line itself names the oil crop; do not bleed
  // sunflower/mustard from elsewhere in the message onto lux soap etc.
  if (/(?:sunflower|sun\s*flower|सूरजमुखी)/i.test(lineLower) && oilCue.test(`${line} ${source}`)) {
    return "sunflower oil";
  }
  if (/(?:mustard|sarson|सरसों)/i.test(lineLower) && oilCue.test(`${line} ${source}`)) {
    return "mustard oil";
  }
  if (oilCue.test(lineLower) && !/\boil\b/i.test(lineLower) && /[A-Za-z]/.test(line)) {
    return `${line} oil`;
  }
  return line;
}

function latinGloss(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/[A-Za-z]/.test(trimmed)) return null;
  return trimmed;
}

function cleanUnit(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 32);
  if (!trimmed || /^(null|none|nil|n\/a)$/i.test(trimmed)) return null;
  return trimmed;
}

/** Digits that describe pack size (5kg, 5 किलो, 12 wala), not the buy count. */
function packSizeNumber(text: string): number | null {
  const ascii = toAsciiDigits(text).trim();
  const leading = ascii.match(new RegExp(`^(\\d{1,4})\\s*${PACK_UNIT}(?=$|[^\\p{L}\\p{N}])`, "iu"));
  if (leading) return Number(leading[1]);
  const embedded = ascii.match(new RegExp(`(?:^|[^\\d])(\\d{1,4})\\s*${PACK_UNIT}(?=$|[^\\p{L}\\p{N}])`, "iu"));
  if (embedded) return Number(embedded[1]);
  const wala = ascii.match(/\b(\d{1,4})\s*wala\b/i);
  if (wala) return Number(wala[1]);
  return null;
}

function sourceSegment(source: string, phrase: string): string {
  const index = source.toLowerCase().indexOf(phrase.toLowerCase().slice(0, 24));
  if (index < 0) return source;
  return source.slice(Math.max(0, index - 24), index + phrase.length + 24);
}

export function spokenName(source: string, lines: ExtractedLine[] = []): string | null {
  return leadingCustomerName(source, lines);
}

const FOLLOW_FILLER = new Set([
  "packet",
  "wala",
  "wali",
  "wale",
  "dal",
  "dena",
  "dijiye",
  "please",
  "pls",
  "haa",
  "haan",
  "aur",
  "and",
  "the",
  "ek",
  "one",
  "pcs",
  "box",
  "bottle",
  "liye",
  "mere",
  "mera",
  "meri",
]);

/** A follow-up that names a product already on the list updates that line. The other lines stay. */
export function mergeFollowUp(stored: ExtractedLine[], follow: ExtractedLine[], answer: string): ExtractedLine[] {
  if (stored.length === 0) return follow;
  if (follow.length === 0) return stored;
  const next = stored.map((line) => ({ ...line }));
  // The whole answer stands in for the phrase only when it is one item ("2 milk"). A multi-line list (a photo of a
  // chit) holds every product's words, so it would match the first stored line for each of its items.
  const answerStandsIn = follow.length === 1;
  for (const extra of follow) {
    const index = next.findIndex(
      (line) => sharesProductWord(line, extra) || (answerStandsIn && sharesProductWord(line, { ...extra, phrase: answer })),
    );
    // Explicit zero qty means drop the line (remove / "0 milk").
    if (!extra.qtyUnclear && extra.qty === 0) {
      if (index >= 0) next.splice(index, 1);
      continue;
    }
    if (index < 0) {
      next.push({ ...extra, gloss: specificGloss(extra, answer) ?? extra.gloss });
      continue;
    }
    // "Parle -G das Rupee ka": a price-pack mention of a product already listed is another line.
    if (hasPriceHint(extra.phrase) && leadingQty(extra.phrase) == null) {
      next.push({ ...extra, gloss: specificGloss(extra, answer) ?? extra.gloss });
      continue;
    }
    next[index] = {
      ...next[index],
      gloss: specificGloss(extra, answer) ?? next[index].gloss,
      // Mid-checkout "2 milk" should bump qty on the existing milk line.
      qty: extra.qtyUnclear ? next[index].qty : (extra.qty ?? next[index].qty),
      qtyUnclear: extra.qtyUnclear ? next[index].qtyUnclear : false,
      unit: extra.unit ?? next[index].unit,
    };
  }
  return next;
}

function hasPriceHint(phrase: string): boolean {
  const text = phrase.trim();
  return stripPriceHint(text) !== text;
}

export type MidCheckoutDraftHint = {
  decision: string;
  rawPhrase: string;
  productName: string | null;
};

/**
 * Mid-checkout cart surgery: remove lines, clear OOS holds, swap substitutes, then merge adds/qty.
 */
export function applyMidCheckoutEdits(input: {
  stored: ExtractedLine[];
  follow: ExtractedLine[];
  drafts: MidCheckoutDraftHint[];
  text: string;
}): ExtractedLine[] {
  const text = input.text.trim();
  let next = input.stored.map((line) => ({ ...line }));
  const follow = input.follow.map((line) => ({ ...line }));

  if (isClearOosText(text) || (isSubstituteText(text) && input.drafts.some((draft) => draft.decision === "hold"))) {
    const holds = input.drafts.filter((draft) => draft.decision === "hold");
    if (holds.length > 0) {
      next = next.filter((line) => !holds.some((hold) => lineMatchesHint(line, hold)));
    }
  }

  if (isRemoveLineText(text)) {
    const targets = follow.length > 0 ? follow : [phraseAsLine(text)];
    next = next.filter(
      (line) =>
        !targets.some(
          (target) => sharesProductWord(line, target) || sharesProductWord(line, { ...target, phrase: text }),
        ),
    );
    if (!hasAdditiveCue(text)) return next;
    // "remove soap and also 2 milk" — merge only lines that were not remove targets.
    const forMerge = follow.filter((extra) => !targets.some((target) => sharesProductWord(extra, target)));
    return mergeFollowUp(next, forMerge, text);
  }

  if (follow.length === 0) return next;
  return mergeFollowUp(next, follow, text);
}

function lineMatchesHint(line: ExtractedLine, hint: MidCheckoutDraftHint): boolean {
  const hintLine = phraseAsLine(`${hint.productName ?? ""} ${hint.rawPhrase}`);
  return sharesProductWord(line, hintLine) || sharesProductWord(line, { ...hintLine, phrase: hint.rawPhrase });
}

function phraseAsLine(phrase: string): ExtractedLine {
  return { phrase, gloss: null, qty: null, unit: null, qtyUnclear: true };
}

/** Category words shared by many SKUs. Sharing only these ("soap", "milk") does not make two lines the same product. */
const GENERIC_PRODUCT_WORDS = new Set([
  "soap", "oil", "atta", "aata", "flour", "rice", "dal", "milk", "tea", "sugar", "biscuit", "biscuits", "noodles", "toothbrush",
  "brush", "toothpaste", "paste", "chai", "chini", "doodh", "dudh", "sabun",
]);

function lineWords(line: ExtractedLine): string[] {
  // A pinned line is its product: the customer's old raw words ("a dove soap") no longer describe it.
  return productWords(line.pinnedProductId && line.gloss ? line.gloss : `${line.gloss ?? ""} ${line.phrase}`);
}

const SIZE_WORD = /^\d+(?:\.\d+)?(?:kg|kgs|g|gm|gms|ml|l|ltr|pack|packs|pcs|pc)$/;

export function sharesProductWord(left: ExtractedLine, right: ExtractedLine): boolean {
  const a = lineWords(left);
  const b = lineWords(right);
  const shared = a.filter((word) => b.includes(word));
  // A size alone ("750ml", "5kg") is not a product: Coca-Cola 750ml and Fanta Orange 750ml are two lines.
  if (shared.every((word) => SIZE_WORD.test(word))) return false;
  if (shared.every((word) => GENERIC_PRODUCT_WORDS.has(word))) {
    // "dove soap" vs "lux soap": same category word, different named products.
    const onlyA = a.some((word) => !GENERIC_PRODUCT_WORDS.has(word) && !b.includes(word));
    const onlyB = b.some((word) => !GENERIC_PRODUCT_WORDS.has(word) && !a.includes(word));
    if (onlyA && onlyB) return false;
  }
  return true;
}

function productWords(text: string): string[] {
  return norm(text)
    .split(" ")
    .filter((word) => word.length > 2 && !FOLLOW_FILLER.has(word) && !/^\d+$/.test(word));
}

function specificGloss(line: ExtractedLine, answer: string): string | null {
  const blob = `${line.gloss ?? ""} ${line.phrase} ${answer}`.toLowerCase();
  if (/sunflower|sun\s*flower|सूरजमुखी/.test(blob)) return "sunflower oil";
  if (/mustard|sarson|सरसों/.test(blob)) return "mustard oil";
  return line.gloss;
}

function leadingCustomerName(source: string, lines: ExtractedLine[]): string | null {
  const match = source
    .trim()
    .match(/^(\p{L}[\p{L}'.-]{0,39})\s*,?\s+(?:mere|mera|meri|मेरे|मेरा|मेरी)\s+(?:liye|lie|lye|लिए)\b/iu);
  if (!match) return null;
  const name = match[1].replace(/\s+/g, " ").trim();
  if (name.length < 2 || ADDRESS.has(name.toLowerCase())) return null;
  const nameNorm = norm(name);
  for (const line of lines) {
    const phrase = norm(line.phrase);
    if (!phrase) continue;
    if (phrase === nameNorm || phrase.startsWith(`${nameNorm} `)) return null;
  }
  return name;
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

export function languageOf(source: string, hinted?: unknown): LanguageId {
  const detected = detectLanguage(source);
  if (detected !== "unknown") return detected;
  if (typeof hinted === "string" && isLanguageId(hinted)) return hinted;
  return "hinglish";
}

function norm(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function fromDevanagariDigits(value: string): string {
  return toAsciiDigits(value);
}
