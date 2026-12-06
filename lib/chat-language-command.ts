/**
 * "/language <name>" for customers (web counter, Telegram, WhatsApp) and the owner (web, Telegram).
 * Pure parsing and copy only. Persistence lives in chat-language-store.ts.
 * A chosen language is locked: it beats per-message detection until "/language auto".
 */
import { CHAT_LANGUAGE_PREFERENCE_IDS, type ChatLanguagePreference } from "./chat-language-preference";

export type LanguageCommand =
  | { kind: "show" }
  | { kind: "auto" }
  | { kind: "set"; language: ChatLanguagePreference }
  | { kind: "unknown"; name: string };

/** Command words: "/language", "/lang", "/bhasha", with an optional "@BotName". */
const COMMAND_RE = /^\/(language|lang|bhasha)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i;

export const LANGUAGE_COMMAND_WORDS: readonly string[] = ["language", "lang", "bhasha"];

export function isLanguageCommandWord(word: string | null | undefined): boolean {
  return Boolean(word) && LANGUAGE_COMMAND_WORDS.includes(String(word).toLowerCase());
}

/** Accepted names, lower case. Native script names are matched after trimming. */
const ALIASES: Record<ChatLanguagePreference, string[]> = {
  en: ["english", "en", "angrezi", "अंग्रेज़ी", "अंग्रेजी", "ಇಂಗ್ಲಿಷ್", "ஆங்கிலம்", "ఇంగ్లీష్", "ഇംഗ്ലീഷ്"],
  hi: ["hindi", "hi", "हिंदी", "हिन्दी"],
  hinglish: ["hinglish", "hindlish"],
  kn: ["kannada", "kn", "ಕನ್ನಡ"],
  kanglish: ["kanglish", "kannadalish"],
  ta: ["tamil", "ta", "தமிழ்"],
  tanglish: ["tanglish", "tamlish"],
  te: ["telugu", "te", "తెలుగు"],
  telgish: ["telgish", "tenglish", "teluglish"],
  ml: ["malayalam", "ml", "മലയാളം"],
  malayalish: ["malayalish", "manglish", "mallish"],
};

const AUTO_WORDS = new Set(["auto", "automatic", "reset", "default", "off", "unlock"]);

const NAME_TO_ID = new Map<string, ChatLanguagePreference>();
for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) {
  for (const alias of ALIASES[id]) NAME_TO_ID.set(alias.normalize("NFC").toLowerCase(), id);
}

export function resolveLanguageName(name: string): ChatLanguagePreference | null {
  const key = name.normalize("NFC").trim().toLowerCase().replace(/[.!?,।]+$/g, "").trim();
  return NAME_TO_ID.get(key) ?? null;
}

/** Returns null when the text is not a language command, so the caller continues unchanged. */
export function parseLanguageCommand(text: string | null | undefined): LanguageCommand | null {
  if (!text) return null;
  const match = COMMAND_RE.exec(text.trim());
  if (!match) return null;
  const arg = (match[2] ?? "").trim();
  if (!arg) return { kind: "show" };
  const lowered = arg.toLowerCase();
  if (AUTO_WORDS.has(lowered)) return { kind: "auto" };
  const language = resolveLanguageName(arg);
  return language ? { kind: "set", language } : { kind: "unknown", name: arg.slice(0, 40) };
}

/** Each language's own name, shown in the confirmation. */
export const OWN_NAME: Record<ChatLanguagePreference, string> = {
  en: "English",
  hinglish: "Hinglish",
  hi: "हिन्दी",
  kn: "ಕನ್ನಡ",
  kanglish: "Kanglish",
  ta: "தமிழ்",
  tanglish: "Tanglish",
  te: "తెలుగు",
  telgish: "Telgish",
  ml: "മലയാളം",
  malayalish: "Malayalish",
};

/** Names listed in "show" and "unknown" replies, typeable in Latin letters. */
export const LANGUAGE_LIST = "english, hindi, hinglish, kannada, kanglish, tamil, tanglish, telugu, telgish, malayalam, malayalish";

const CHANGED: Record<ChatLanguagePreference, string> = {
  en: "Chat language changed to English.",
  hinglish: "Chat ki language ab Hinglish hai.",
  hi: "चैट की भाषा अब हिन्दी है।",
  kn: "ಚಾಟ್ ಭಾಷೆಯನ್ನು ಕನ್ನಡಕ್ಕೆ ಬದಲಾಯಿಸಲಾಗಿದೆ.",
  kanglish: "Chat bhashe Kanglish ge badalaayisalaagide.",
  ta: "அரட்டை மொழி தமிழுக்கு மாற்றப்பட்டது.",
  tanglish: "Chat mozhi Tanglish ku maathiyaachu.",
  te: "చాట్ భాష తెలుగుకు మార్చబడింది.",
  telgish: "Chat bhasha Telgish ki marchaanu.",
  ml: "ചാറ്റ് ഭാഷ മലയാളത്തിലേക്ക് മാറ്റി.",
  malayalish: "Chat bhasha Malayalish ilekku maatti.",
};

const AUTO: Record<ChatLanguagePreference, string> = {
  en: "Chat language is automatic now. I will follow the language you write in.",
  hinglish: "Chat language ab automatic hai. Aap jis language mein likhoge, main usi mein jawab dunga.",
  hi: "चैट की भाषा अब स्वचालित है। आप जिस भाषा में लिखेंगे, मैं उसी में जवाब दूँगा।",
  kn: "ಚಾಟ್ ಭಾಷೆ ಈಗ ಸ್ವಯಂಚಾಲಿತ. ನೀವು ಬರೆಯುವ ಭಾಷೆಯಲ್ಲೇ ಉತ್ತರಿಸುತ್ತೇನೆ.",
  kanglish: "Chat bhashe ivaga automatic. Neevu bareyuva bhasheyallE uttarisuttene.",
  ta: "அரட்டை மொழி இப்போது தானியங்கி. நீங்கள் எழுதும் மொழியிலேயே பதிலளிப்பேன்.",
  tanglish: "Chat mozhi ippo automatic. Neenga ezhudhura mozhiyileye bathil solven.",
  te: "చాట్ భాష ఇప్పుడు ఆటోమేటిక్. మీరు రాసే భాషలోనే సమాధానం ఇస్తాను.",
  telgish: "Chat bhasha ippudu automatic. Meeru raase bhashalone jawaabu istanu.",
  ml: "ചാറ്റ് ഭാഷ ഇപ്പോൾ ഓട്ടോമാറ്റിക്. നിങ്ങൾ എഴുതുന്ന ഭാഷയിൽ തന്നെ മറുപടി നൽകും.",
  malayalish: "Chat bhasha ippol automatic. Ningal ezhuthunna bhashayil thanne marupadi tharum.",
};

const UNKNOWN: Record<ChatLanguagePreference, string> = {
  en: "I do not know that language. Choose one of these",
  hinglish: "Ye language mujhe nahi pata. In mein se chuno",
  hi: "यह भाषा मुझे नहीं पता। इनमें से चुनिए",
  kn: "ಆ ಭಾಷೆ ನನಗೆ ಗೊತ್ತಿಲ್ಲ. ಇವುಗಳಲ್ಲಿ ಆರಿಸಿ",
  kanglish: "Aa bhashe nanage gottilla. Ivugalalli aarisi",
  ta: "அந்த மொழி எனக்குத் தெரியாது. இவற்றில் தேர்ந்தெடுங்கள்",
  tanglish: "Andha mozhi enakku theriyaadhu. Idhula onnu select pannunga",
  te: "ఆ భాష నాకు తెలియదు. వీటిలో ఎంచుకోండి",
  telgish: "Aa bhasha naaku teliyadu. Veetilo okati select cheyandi",
  ml: "ആ ഭാഷ എനിക്കറിയില്ല. ഇവയിൽ നിന്ന് തിരഞ്ഞെടുക്കൂ",
  malayalish: "Aa bhasha enikku ariyilla. Ithil ninnu select cheyyu",
};

const CURRENT: Record<ChatLanguagePreference, [string, string, string]> = {
  en: ["Chat language", "automatic", "To change it, send /language kannada (or another name). Send /language auto to follow what you write"],
  hinglish: ["Chat language", "automatic", "Badalne ke liye /language kannada (ya koi aur naam) bhejo. /language auto se aapki language ka follow hoga"],
  hi: ["चैट की भाषा", "स्वचालित", "बदलने के लिए /language kannada (या कोई और नाम) भेजिए। /language auto से आपकी भाषा का अनुसरण होगा"],
  kn: ["ಚಾಟ್ ಭಾಷೆ", "ಸ್ವಯಂಚಾಲಿತ", "ಬದಲಾಯಿಸಲು /language kannada (ಅಥವಾ ಬೇರೆ ಹೆಸರು) ಕಳುಹಿಸಿ. /language auto ಕಳುಹಿಸಿದರೆ ನೀವು ಬರೆಯುವ ಭಾಷೆ ಅನುಸರಿಸುತ್ತೇನೆ"],
  kanglish: ["Chat bhashe", "automatic", "Badalaayisalu /language kannada (athava bere hesaru) kalisi. /language auto kalisidre neevu bareyuva bhashe follow maaduttene"],
  ta: ["அரட்டை மொழி", "தானியங்கி", "மாற்ற /language kannada (அல்லது வேறு பெயர்) அனுப்புங்கள். /language auto அனுப்பினால் நீங்கள் எழுதும் மொழியைப் பின்பற்றுவேன்"],
  tanglish: ["Chat mozhi", "automatic", "Maatha /language kannada (illa vera peyar) anuppunga. /language auto na neenga ezhudhura mozhiya follow pannuven"],
  te: ["చాట్ భాష", "ఆటోమేటిక్", "మార్చడానికి /language kannada (లేదా మరో పేరు) పంపండి. /language auto పంపితే మీరు రాసే భాషను అనుసరిస్తాను"],
  telgish: ["Chat bhasha", "automatic", "Marchadaniki /language kannada (leda inko peru) pampandi. /language auto pamptae meeru raase bhasha follow chestanu"],
  ml: ["ചാറ്റ് ഭാഷ", "ഓട്ടോമാറ്റിക്", "മാറ്റാൻ /language kannada (അല്ലെങ്കിൽ മറ്റൊരു പേര്) അയക്കൂ. /language auto അയച്ചാൽ നിങ്ങൾ എഴുതുന്ന ഭാഷ പിന്തുടരും"],
  malayalish: ["Chat bhasha", "automatic", "Maattaan /language kannada (allenkil mattoru peru) ayakku. /language auto ayacchaal ningal ezhuthunna bhasha follow cheyyum"],
};

const NOT_SAVED: Record<ChatLanguagePreference, string> = {
  en: "Log in to save your chat language.",
  hinglish: "Chat language save karne ke liye login karo.",
  hi: "चैट की भाषा सहेजने के लिए लॉग इन कीजिए।",
  kn: "ಚಾಟ್ ಭಾಷೆ ಉಳಿಸಲು ಲಾಗಿನ್ ಮಾಡಿ.",
  kanglish: "Chat bhashe ulisalu login maadi.",
  ta: "அரட்டை மொழியைச் சேமிக்க உள்நுழையுங்கள்.",
  tanglish: "Chat mozhiya save panna login pannunga.",
  te: "చాట్ భాషను సేవ్ చేయడానికి లాగిన్ అవ్వండి.",
  telgish: "Chat bhasha save cheyadaniki login avvandi.",
  ml: "ചാറ്റ് ഭാഷ സേവ് ചെയ്യാൻ ലോഗിൻ ചെയ്യൂ.",
  malayalish: "Chat bhasha save cheyyaan login cheyyu.",
};

export type LanguageCommandState = { language: ChatLanguagePreference; locked: boolean };

/** Reply text for a parsed command. `current` is the state before the command; `saved` is false when nothing could be stored. */
export function languageCommandReply(
  command: LanguageCommand,
  current: LanguageCommandState,
  saved = true,
): string {
  if (command.kind === "set") {
    const base = CHANGED[command.language];
    return saved ? base : `${base} ${NOT_SAVED[command.language]}`;
  }
  if (command.kind === "auto") return AUTO[current.language];
  if (command.kind === "unknown") return `${UNKNOWN[current.language]}: ${LANGUAGE_LIST}.`;
  const [label, autoWord, how] = CURRENT[current.language];
  const name = current.locked ? OWN_NAME[current.language] : autoWord;
  return `${label}: ${name}. ${how}.\n${LANGUAGE_LIST}`;
}

/** Model-prompt line naming the reply language. Product names stay as the catalogue spells them. */
const PROMPT_NAME: Record<ChatLanguagePreference, string> = {
  en: "English",
  hinglish: "Hinglish (Hindi in English letters)",
  hi: "Hindi (Devanagari script)",
  kn: "Kannada (Kannada script)",
  kanglish: "Kanglish (Kannada in English letters)",
  ta: "Tamil (Tamil script)",
  tanglish: "Tanglish (Tamil in English letters)",
  te: "Telugu (Telugu script)",
  telgish: "Telgish (Telugu in English letters)",
  ml: "Malayalam (Malayalam script)",
  malayalish: "Malayalish (Malayalam in English letters)",
};

export function replyLanguageInstruction(language: ChatLanguagePreference): string {
  return `Reply language: ${PROMPT_NAME[language]}. Write every reply in this language even if the user writes in another. Keep product names, SKU codes, prices and numbers exactly as given.`;
}
