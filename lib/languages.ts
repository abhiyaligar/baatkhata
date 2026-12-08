/**
 * Scheduled languages of India, plus the Latin-script mixes shopkeepers
 * actually receive (Hinglish, Kanglish, Telgish, and the rest).
 * Detection is script first, then a few distinctive words. The chat model
 * does not choose the language.
 */

export type LanguageId =
  | "en"
  | "hi"
  | "hinglish"
  | "kn"
  | "kanglish"
  | "te"
  | "telgish"
  | "ml"
  | "malayalish"
  | "ta"
  | "tanglish"
  | "mr"
  | "marathish"
  | "bn"
  | "banglish"
  | "gu"
  | "gujlish"
  | "pa"
  | "punglish"
  | "or"
  | "odlish"
  | "as"
  | "ur"
  | "urdish"
  | "ne"
  | "nepalish"
  | "kok"
  | "kokanish"
  | "mai"
  | "doi"
  | "ks"
  | "sd"
  | "sa"
  | "sat"
  | "mni"
  | "brx";

const IDS = [
  "en",
  "hi",
  "hinglish",
  "kn",
  "kanglish",
  "te",
  "telgish",
  "ml",
  "malayalish",
  "ta",
  "tanglish",
  "mr",
  "marathish",
  "bn",
  "banglish",
  "gu",
  "gujlish",
  "pa",
  "punglish",
  "or",
  "odlish",
  "as",
  "ur",
  "urdish",
  "ne",
  "nepalish",
  "kok",
  "kokanish",
  "mai",
  "doi",
  "ks",
  "sd",
  "sa",
  "sat",
  "mni",
  "brx",
] as const satisfies readonly LanguageId[];

const HTML_LANG: Record<LanguageId, string> = {
  en: "en",
  hi: "hi",
  hinglish: "hi",
  kn: "kn",
  kanglish: "kn",
  te: "te",
  telgish: "te",
  ml: "ml",
  malayalish: "ml",
  ta: "ta",
  tanglish: "ta",
  mr: "mr",
  marathish: "mr",
  bn: "bn",
  banglish: "bn",
  gu: "gu",
  gujlish: "gu",
  pa: "pa",
  punglish: "pa",
  or: "or",
  odlish: "or",
  as: "as",
  ur: "ur",
  urdish: "ur",
  ne: "ne",
  nepalish: "ne",
  kok: "kok",
  kokanish: "kok",
  mai: "mai",
  doi: "doi",
  ks: "ks",
  sd: "sd",
  sa: "sa",
  sat: "sat",
  mni: "mni",
  brx: "brx",
};

const LABEL: Record<LanguageId, string> = {
  en: "English in Latin script",
  hi: "Hindi in Devanagari",
  hinglish: "Hinglish in Latin script",
  kn: "Kannada in Kannada script",
  kanglish: "Kanglish, Kannada mixed with English, in Latin script",
  te: "Telugu in Telugu script",
  telgish: "Telgish, Telugu mixed with English, in Latin script",
  ml: "Malayalam in Malayalam script",
  malayalish: "Malayalish, Malayalam mixed with English, in Latin script",
  ta: "Tamil in Tamil script",
  tanglish: "Tanglish, Tamil mixed with English, in Latin script",
  mr: "Marathi in Devanagari",
  marathish: "Marathish, Marathi mixed with English, in Latin script",
  bn: "Bengali in Bengali script",
  banglish: "Banglish, Bengali mixed with English, in Latin script",
  gu: "Gujarati in Gujarati script",
  gujlish: "Gujlish, Gujarati mixed with English, in Latin script",
  pa: "Punjabi in Gurmukhi",
  punglish: "Punglish, Punjabi mixed with English, in Latin script",
  or: "Odia in Odia script",
  odlish: "Odlish, Odia mixed with English, in Latin script",
  as: "Assamese in Bengali-Assamese script",
  ur: "Urdu in Nastaliq Arabic script",
  urdish: "Urdish, Urdu mixed with English, in Latin script",
  ne: "Nepali in Devanagari",
  nepalish: "Nepalish, Nepali mixed with English, in Latin script",
  kok: "Konkani in Devanagari",
  kokanish: "Kokanish, Konkani mixed with English, in Latin script",
  mai: "Maithili in Devanagari",
  doi: "Dogri in Devanagari",
  ks: "Kashmiri in Perso-Arabic script",
  sd: "Sindhi in Perso-Arabic script",
  sa: "Sanskrit in Devanagari",
  sat: "Santali in Ol Chiki",
  mni: "Manipuri in Meitei Mayek",
  brx: "Bodo in Devanagari",
};

/** Appended to the factual English lines so the reply is the customer's language. */
const NATIVE_TAG: Record<Exclude<LanguageId, "en" | "hi" | "hinglish">, string> = {
  kn: "ಕೌಂಟರ್ ಅಲ್ಲಿ ಕೊಡುವಿರಾ ಅಥವಾ UPI?",
  kanglish: "Counter alli kodthira athava UPI? beku andre heli.",
  te: "కౌంటర్ దగ్గర ఇస్తారా లేక UPI?",
  telgish: "Counter daggara isthara leda UPI? kavali ante cheppandi.",
  ml: "കൗണ്ടറിൽ തരുമോ അതോ UPI?",
  malayalish: "Counteril tharamo atho UPI? venam enkil parayu.",
  ta: "கவுண்டரில் தருவீர்களா அல்லது UPI?",
  tanglish: "Counterla tharuveengala illa UPI? venum na sollunga.",
  mr: "काउंटरवर द्याल का UPI? पाहिजे ते सांगा.",
  marathish: "Counter var dyal ka UPI? pahije asel tar sanga.",
  bn: "কাউন্টারে দেবেন না UPI?",
  banglish: "Counter e deben na UPI? lagbe bolen.",
  gu: "કાઉન્ટર પર આપશો કે UPI?",
  gujlish: "Counter par aapso ke UPI? joie hoy to kaho.",
  pa: "ਕਾਊਂਟਰ ਤੇ ਦਿਓਗੇ ਜਾਂ UPI?",
  punglish: "Counter te deoge ja UPI? chahida tan dasso.",
  or: "କାଉଣ୍ଟରରେ ଦେବେ କି UPI?",
  odlish: "Counter re debe ki UPI? darkar hela kuhantu.",
  as: "মোৰ লাগিব, কাউন্টাৰ নে UPI?",
  ur: "کاؤنٹر پر دیں گے یا UPI؟",
  urdish: "Counter par denge ya UPI? zaroorat ho to bataiye.",
  ne: "काउन्टरमा दिनुहुन्छ कि UPI? चाहिन्छ भने भन्नुहोस्.",
  nepalish: "Counter ma dinuhuncha ki UPI? chahinchha bhane bhannus.",
  kok: "काउंटरार दितले काय UPI? जाय जाल्यार सांगात.",
  kokanish: "Counterar ditole kai UPI? mhaka zai zalear sang.",
  mai: "काउंटर पर देब कि UPI? अछि त कहू.",
  doi: "काउंटर ते देवोगे जां UPI? दस्सो.",
  ks: "کاؤنٹر یا UPI؟ ۄچھُ۔",
  sd: "ڪائونٽر يا UPI؟ ڄاڻايو.",
  sa: "दत्तम् इतिः फलम्ः UPI वा।",
  sat: "ᱥᱟᱱᱛᱟᱞᱤ ᱛᱮ ᱠᱟᱣᱩᱱᱴᱟᱨ ᱥᱮ UPI?",
  mni: "ꯃꯩꯇꯩꯂꯣꯟꯗ ꯀꯥꯎꯟꯇꯔ ꯅꯠꯇ꯭ꯔꯒ UPI?",
  brx: "काउन्टराव होनो था UPI? जाबाय.",
};

const LATIN_MIX: Array<{ id: LanguageId; words: string[] }> = [
  {
    id: "kanglish",
    words: ["beku", "nange", "kodthira", "onda", "ondhu", "ondu", "eradu", "maata", "matte", "mattu", "yanni", "yenni", "enne", "yenna"],
  },
  { id: "telgish", words: ["kavali", "isthara", "cheppandi", "okati", "okka", "inko", "mariyu", "moodu", "nalugu", "chalu", "namaskaram"] },
  // Keep "oru" off both lists — it is shared Dravidian "one" and ties Malayalish vs Tanglish.
  { id: "malayalish", words: ["venam", "tharamo", "parayu", "pinne", "koode", "kodukku", "onnu", "randu", "moonnu", "anchu", "mathiyayi"] },
  { id: "tanglish", words: ["venum", "venumna", "tharuveengala", "sollunga", "innoru", "rendu", "appuram", "aparam", "illa", "vanakkam", "podhum", "irandu", "moonu", "anju", "mudinjathu"] },
  { id: "marathish", words: ["pahije", "sanga", "dyal"] },
  { id: "banglish", words: ["lagbe", "bolen", "ekta"] },
  { id: "gujlish", words: ["joie", "aapso", "ane"] },
  { id: "punglish", words: ["chahida", "dasso", "ikk"] },
  { id: "odlish", words: ["darkar", "kuhantu", "gotie"] },
  { id: "urdish", words: ["zaroorat", "bataiye"] },
  { id: "nepalish", words: ["chahinchha", "bhannus", "eutaa", "malai"] },
  { id: "kokanish", words: ["zai", "mhaka"] },
];

const DIGIT_ZERO = [
  0x0966, // Devanagari
  0x09e6, // Bengali / Assamese
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Odia
  0x0be6, // Tamil
  0x0c66, // Telugu
  0x0ce6, // Kannada
  0x0d66, // Malayalam
  0x0660, // Arabic-Indic
  0x06f0, // Extended Arabic-Indic
  0x1c50, // Ol Chiki
];

export function isLanguageId(value: string): value is LanguageId {
  return (IDS as readonly string[]).includes(value);
}

export function htmlLang(language: string | null | undefined): string | undefined {
  if (!language || !isLanguageId(language)) return undefined;
  return HTML_LANG[language];
}

export function languageLabel(language: LanguageId): string {
  return LABEL[language];
}

/** Sentence in the customer's language. Empty for Hindi and Hinglish, which have their own copy. */
export function nativeTag(language: LanguageId): string {
  if (language === "en" || language === "hi" || language === "hinglish") return "";
  return NATIVE_TAG[language];
}

/** Right-to-left only when the bubble itself is mostly Arabic script. Mixed Hinglish stays left-to-right. */
export function readingDirection(text: string): "rtl" | undefined {
  const arabic = text.match(/\p{Script=Arabic}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (arabic >= 8 && arabic > latin) return "rtl";
  return undefined;
}

export function detectLanguage(text: string): LanguageId | "unknown" {
  const scripts = scriptCounts(text);
  const ranked = Object.entries(scripts).sort((a, b) => b[1] - a[1]);
  const topCount = ranked[0]?.[1] ?? 0;
  const topScript = ranked[0]?.[0] ?? "";
  if (topCount >= 4) return languageForScript(topScript, text);
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (latin >= 3) return latinMix(text) ?? "hinglish";
  if (topCount > 0) return languageForScript(topScript, text);
  return "unknown";
}

export function toAsciiDigits(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const zero = DIGIT_ZERO.find((start) => code >= start && code <= start + 9);
    out += zero == null ? char : String(code - zero);
  }
  return out;
}

function scriptCounts(text: string): Record<string, number> {
  const counts: Record<string, number> = {};
  const patterns: Array<[string, RegExp]> = [
    ["devanagari", /\p{Script=Devanagari}/gu],
    ["kannada", /\p{Script=Kannada}/gu],
    ["telugu", /\p{Script=Telugu}/gu],
    ["malayalam", /\p{Script=Malayalam}/gu],
    ["tamil", /\p{Script=Tamil}/gu],
    ["gujarati", /\p{Script=Gujarati}/gu],
    ["gurmukhi", /\p{Script=Gurmukhi}/gu],
    ["oriya", /\p{Script=Oriya}/gu],
    ["bengali", /\p{Script=Bengali}/gu],
    ["arabic", /\p{Script=Arabic}/gu],
    ["olchiki", /\p{Script=Ol_Chiki}/gu],
    ["meetei", /\p{Script=Meetei_Mayek}/gu],
  ];
  for (const [name, pattern] of patterns) {
    const count = text.match(pattern)?.length ?? 0;
    if (count > 0) counts[name] = count;
  }
  return counts;
}

function languageForScript(script: string, text: string): LanguageId {
  switch (script) {
    case "kannada":
      return "kn";
    case "telugu":
      return "te";
    case "malayalam":
      return "ml";
    case "tamil":
      return "ta";
    case "gujarati":
      return "gu";
    case "gurmukhi":
      return "pa";
    case "oriya":
      return "or";
    case "olchiki":
      return "sat";
    case "meetei":
      return "mni";
    case "bengali":
      return /[ৰৱ]/.test(text) ? "as" : "bn";
    case "arabic":
      if (/[ڄڃڇڏڌ]/.test(text)) return "sd";
      if (/ۄ/.test(text)) return "ks";
      return "ur";
    default:
      return devanagariLanguage(text);
  }
}

function devanagariLanguage(text: string): LanguageId {
  if (/ळ|पाहिजे|आहे/.test(text)) return "mr";
  if (/चाहिन्छ|मलाई/.test(text)) return "ne";
  if (/जाय|हाका/.test(text)) return "kok";
  if (/अछि|हमरा/.test(text)) return "mai";
  if (/दस्सो/.test(text)) return "doi";
  if (/जाबाय|मोनसे/.test(text)) return "brx";
  const visarga = text.match(/ः/g)?.length ?? 0;
  // Whole words only. कोलगेट and काउण्टर contain these letters and are not Hindi.
  const hindiWord = /(?:^|[^\p{Script=Devanagari}])(?:है|हैं|का|की|को|के)(?=$|[^\p{Script=Devanagari}])/u;
  if (visarga >= 2 && !hindiWord.test(text)) return "sa";
  return "hi";
}

export function latinMix(text: string): LanguageId | null {
  let best: LanguageId | null = null;
  let bestScore = 0;
  for (const mix of LATIN_MIX) {
    const score = mix.words.reduce((sum, word) => sum + (hasWord(text, word) ? mixWordWeight(word) : 0), 0);
    if (score > bestScore) {
      best = mix.id;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : null;
}

/** Desire verbs outweigh shared connectors so "venumna … pinne" stays Tanglish, not Malayalish. */
function mixWordWeight(word: string): number {
  if (
    word === "pinne" ||
    word === "koode" ||
    word === "ane" ||
    word === "te" ||
    word === "ate" ||
    word === "ar" ||
    word === "au" ||
    word === "aar"
  ) {
    return 1;
  }
  return 2;
}

function hasWord(text: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^A-Za-z])${escaped}(?=$|[^A-Za-z])`, "i").test(text);
}
