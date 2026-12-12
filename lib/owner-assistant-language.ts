/**
 * Owner Catalogue AI reply language helpers.
 * Reuses Counter detectLanguage / LanguageId paths; keeps Hinglish + Kannada
 * (and Kanglish) copy for ask/confirm/fallback without changing Counter reply.ts.
 */
import { CHAT_LANGUAGE_PREFERENCE_IDS, type ChatLanguagePreference } from "./chat-language-preference";
import { detectMessageLanguage } from "./reply-language";
import {
  detectLanguage,
  latinMix,
  nativeTag,
  type LanguageId,
} from "./languages";
import type { DraftSku, DraftSkuField } from "./owner-vision-sku";

/** Same list as the Settings select: every language the bot can reply in. */
export type OwnerReplyLanguage = ChatLanguagePreference;

const OWNER_REPLY_IDS = new Set<string>(CHAT_LANGUAGE_PREFERENCE_IDS);

/** Map any detected LanguageId onto the Owner assistant reply set. */
export function toOwnerReplyLanguage(language: LanguageId | "unknown"): OwnerReplyLanguage {
  if (language === "hi") return "hi";
  if (language === "kn") return "kn";
  if (language === "kanglish") return "kanglish";
  if (language === "hinglish") return "hinglish";
  if (language === "en") return "en";
  if (
    language === "ta" ||
    language === "tanglish" ||
    language === "te" ||
    language === "telgish" ||
    language === "ml" ||
    language === "malayalish"
  ) {
    return language;
  }
  // Other Indic scripts → Hindi; Latin mixes → Hinglish (Counter-like default).
  if (language === "unknown") return "hinglish";
  if (
    language === "mr" ||
    language === "ne" ||
    language === "mai" ||
    language === "doi" ||
    language === "brx" ||
    language === "sa" ||
    language === "kok"
  ) {
    return "hi";
  }
  return "hinglish";
}

export function detectOwnerReplyLanguage(text: string): OwnerReplyLanguage {
  return toOwnerReplyLanguage(detectLanguage(text));
}

/**
 * Short English confirm / stock ops ("yes", "make it 50") look like Hinglish to
 * script detection. Treat them as weak so a Kanglish/Kannada/Hindi thread
 * (or Settings preference) is not flipped mid-chat — and never answer Kanglish
 * input with Hindi when the turn itself is clear.
 */
const WEAK_OWNER_OPS =
  /^(yes|y|haan|ha|ok|okay|no|n|nah|cancel|cancelled|confirm|retry|undo|restock(?:\s+it)?|make\s+it\s+\d+)\s*[.!]?$/i;

function isWeakOwnerLatinTurn(text: string, detected: LanguageId | "unknown"): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (WEAK_OWNER_OPS.test(trimmed)) return true;
  // Placeholders such as "[photo]" carry no language.
  if (/^\[[^\]]*\]$/.test(trimmed)) return true;
  if (detected !== "hinglish") return false;
  // Generic Latin without Hinglish markers — keep prior kn/kanglish/hi context.
  return !/\b(hai|hain|chahiye|kitn[ae]|nahi|karo|bhej|dekho|wala|wali|kripya|please)\b/i.test(trimmed) && !hasHinglishGrammar(trimmed);
}

/** Extra plain-English words owners use when asking about the shop (the Counter list is order-oriented). */
const OWNER_ENGLISH_WORDS = new Set([
  "which", "what", "how", "many", "much", "when", "why", "who", "where", "show", "tell", "list", "is", "are", "was",
  "were", "do", "does", "did", "the", "this", "that", "these", "those", "week", "weeks", "month", "today", "yesterday",
  "items", "item", "products", "product", "selling", "sold", "sales", "sale", "slow", "slowly", "fast", "stock",
  "low", "out", "top", "best", "worst", "total", "revenue", "profit", "my", "me", "our", "in", "on", "of", "for",
  "and", "with", "from", "last", "next", "any", "all", "have", "has", "need", "should", "reorder", "restock",
  "price", "change", "update", "add", "give", "please", "can", "you", "i", "to", "a", "an", "it",
]);

/** Plain English wording (Counter word-list detector, plus owner question words): reply in English, not Hinglish. */
function isClearEnglish(text: string): boolean {
  // "saare counter orders approve kar do" has English nouns and a Hinglish verb: it is Hinglish.
  if (hasHinglishGrammar(text)) return false;
  const result = detectMessageLanguage(text);
  if (result.confident) return result.language === "en";
  if (/[^\x00-\x7f]/.test(text)) return false;
  const tokens = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (tokens.length < 3) return false;
  const known = tokens.filter((token) => OWNER_ENGLISH_WORDS.has(token)).length;
  return known >= 3 && known / tokens.length >= 0.6;
}

const OWNER_HINGLISH_MARKERS = new Set([
  "aaj", "kal", "abhi", "kitna", "kitne", "kitni", "kya", "kaun", "kaunsa", "kaunse", "kab", "kahan", "kyun", "kyu", "kaise",
  "hai", "hain", "hui", "hua", "hue", "tha", "thi", "ka", "ki", "ke", "ko", "se", "mein", "nahi", "nhi", "bhi", "aur",
  "tak", "liye", "batao", "bata", "dikhao", "dikha", "dekho", "bhejo", "bhej", "karo", "karna", "karein", "dena", "chahiye",
  "wala", "wale", "wali", "udhaar", "udhar", "baki", "bikri", "hisab", "hisaab", "kharcha", "maal", "dukaan", "paisa",
  "paise", "sab", "sabse", "ye", "yeh", "wo", "woh", "mera", "meri", "mere", "humara", "apna", "apni", "bhai", "rupaye",
  "gaya", "gayi", "raha", "rahi", "rahe", "lao", "mangao", "zyada", "jyada", "thoda", "bahut", "becha", "kharidi", "bik",
]);

/** More English words owners use in short commands ("export udhaar as csv", "nudge Abhi"). */
const OWNER_ENGLISH_COMMAND_WORDS = new Set([
  "export", "as", "csv", "customers", "customer", "pending", "orders", "order", "approve", "reject", "received", "towards",
  "about", "his", "her", "remind", "reminder", "reminders", "nudge", "brief", "pls", "undo", "create", "new", "label",
  "pack", "vendor", "vendors", "bill", "pay", "paid", "send", "report", "balance", "owe", "owes", "more", "than",
  "everyone", "full", "photo", "read", "note", "link", "retire", "cancel", "morning", "mornign", "daily", "weekly",
]);

/**
 * Hinglish nouns an English sentence borrows ("export udhaar as csv", "approve Abhi's order"). They do not make a
 * turn Hinglish alone, but a grammar word (hai, ka, kar, kis...) does.
 */
const OWNER_HINGLISH_LOAN_WORDS = new Set([
  "udhaar", "udhar", "khata", "abhi", "baki", "bikri", "hisab", "hisaab", "kharcha", "maal", "dukaan", "paisa", "paise", "rupaye",
  "bhai",
]);

/** Hinglish grammar and verb words: any one of them means the owner is writing Hinglish. */
const OWNER_HINGLISH_GRAMMAR = new Set([
  ...[...OWNER_HINGLISH_MARKERS].filter((token) => !OWNER_HINGLISH_LOAN_WORDS.has(token)),
  "saare", "sare", "saari", "kar", "kardo", "karde", "lagao", "lagana", "kis", "kisko", "cheez", "pe", "naya", "nayi", "banao",
  "likho", "likh", "chalao", "hatao", "badlo", "dikhana", "kiya", "kiye", "ho", "hoga", "hogi", "kaam", "dedo", "de",
]);

function hasHinglishGrammar(text: string): boolean {
  return (text.toLowerCase().match(/[a-z]+/g) ?? []).some((token) => OWNER_HINGLISH_GRAMMAR.has(token));
}

const OWNER_KANGLISH_MARKERS = new Set([
  "ivattu", "ivatthu", "indu", "nale", "nalle", "estu", "yestu", "aagide", "agide", "aagi", "ide", "idhe", "ittu",
  "ittide", "bandide", "aagilla", "agilla", "beku", "yaake", "yaava", "yaavudu", "enu", "yenu", "hege", "helu",
  "thorisu", "torisu", "kodi", "nodi", "alli", "yestide", "estide", "ellaru", "hatra", "saaku", "sakku",
  "nange", "illa", "ella",
]);

/**
 * Like detectLanguage, but plain Latin text is English unless it carries Hinglish or Kanglish words
 * ("list vendors", "yesterday sales" stay English; "ivattu sale estu aagide?" is Kanglish).
 */
function detectOwnerTurnLanguage(text: string): LanguageId | "unknown" {
  const detected = detectLanguage(text);
  // The Counter word list sees "saare counter orders approve kar do" as English: a Hinglish verb makes it Hinglish.
  if (detected === "en" && !/[^\x00-\x7f]/.test(text) && hasHinglishGrammar(text)) return "hinglish";
  if (
    detected !== "hinglish" ||
    /[^\x00-\x7f]/.test(text) ||
    (text.match(/[A-Za-z]/g) ?? []).length < 3 ||
    latinMix(text) !== null
  ) {
    return detected;
  }
  const tokens = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const hinglish = tokens.filter((token) => OWNER_HINGLISH_GRAMMAR.has(token)).length;
  const loans = tokens.filter((token) => OWNER_HINGLISH_LOAN_WORDS.has(token)).length;
  const kanglish = tokens.filter((token) => OWNER_KANGLISH_MARKERS.has(token)).length;
  if (kanglish > hinglish + loans) return "kanglish";
  if (hinglish > 0) return "hinglish";
  if (loans > 0) {
    // Only loan nouns: English when the rest is English wording ("top 3 udhaar customers"), else Hinglish ("udhaar 300 Ramesh").
    const english = tokens.some((token) => OWNER_ENGLISH_WORDS.has(token) || OWNER_ENGLISH_COMMAND_WORDS.has(token));
    return english ? "en" : "hinglish";
  }
  if (kanglish > 0) return "kanglish";
  // Bare Kannada verbs ("stock 70 maadi") do not settle the language: let the saved preference decide.
  if (tokens.some((token) => token === "maadi" || token === "madi")) return detected;
  return "en";
}

/** Prefer the latest clear user turn; fall back across history, then Settings. */
export function resolveOwnerReplyLanguage(
  userText: string,
  history: Array<{ role: string; content: string }> = [],
  preferred: OwnerReplyLanguage | null | undefined = null,
  /** True when the owner chose `preferred` with "/language": it then beats detection. */
  locked = false,
): OwnerReplyLanguage {
  if (locked && preferred && OWNER_REPLY_IDS.has(preferred)) return preferred;
  if (isClearEnglish(userText)) return "en";
  const fromUser = detectOwnerTurnLanguage(userText);
  if (fromUser !== "unknown" && !isWeakOwnerLatinTurn(userText, fromUser)) {
    return toOwnerReplyLanguage(fromUser);
  }
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const turn = history[i]!;
    if (turn.role !== "user" || !turn.content.trim()) continue;
    if (isClearEnglish(turn.content)) return "en";
    const detected = detectOwnerTurnLanguage(turn.content);
    if (detected !== "unknown" && !isWeakOwnerLatinTurn(turn.content, detected)) {
      return toOwnerReplyLanguage(detected);
    }
  }
  if (preferred && OWNER_REPLY_IDS.has(preferred)) return preferred;
  if (fromUser !== "unknown") return toOwnerReplyLanguage(fromUser);
  return "hinglish";
}

/** Cancel / confirm / empty-pending copy — keep errors in the owner's language. */
export function ownerCancelledMessage(language: OwnerReplyLanguage): string {
  switch (language) {
    case "hi":
      return "रद्द। कुछ बदला नहीं।";
    case "kn":
      return "ರದ್ದು. ಏನೂ ಬದಲಾಗಿಲ್ಲ.";
    case "kanglish":
      return "Cancel aytu. Yenoo change agilla.";
    case "hinglish":
      return "Cancel ho gaya. Kuch change nahi hua.";
    default:
      return "Cancelled. Nothing was changed.";
  }
}

export function ownerNoPendingMessage(language: OwnerReplyLanguage): string {
  switch (language) {
    case "hi":
      return "कन्फ़र्म करने के लिए कोई लंबित बदलाव नहीं है। पहले स्टॉक, रीस्टॉक, दाम, या वेंडर ईमेल कहें।";
    case "kn":
      return "Confirm ಮಾಡಲು pending change ಇಲ್ಲ. ಮೊದಲು stock, restock, price, ಅಥವಾ vendor email ಹೇಳಿ.";
    case "kanglish":
      return "Confirm madoke pending change illa. Mundhe stock, restock, price, athava vendor email heli.";
    case "hinglish":
      return "Confirm karne ke liye koi pending change nahi hai. Pehle stock, restock, price ya vendor email batao.";
    default:
      return "I do not have a pending change to confirm. Ask me to adjust stock, restock, change a price, or send a vendor email first.";
  }
}

export function ownerProductNotFoundMessage(language: OwnerReplyLanguage): string {
  switch (language) {
    case "hi":
      return "मुझे वह प्रोडक्ट नहीं मिला। प्रोडक्ट का नाम या SKU कोड फिर से बताएं।";
    case "kn":
      return "ಆ product ಸಿಗಲಿಲ್ಲ. product ಹೆಸರು ಅಥವಾ SKU code ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ.";
    case "kanglish":
      return "Aa product sigalilla. Product hesaru athava SKU code matte heli.";
    case "hinglish":
      return "Mujhe woh product nahi mila. Product ka naam ya SKU code phir se batao.";
    default:
      return "I could not find that product. Tell me the product name or SKU code again.";
  }
}

export function ownerConfirmHint(language: OwnerReplyLanguage, summary: string): string {
  switch (language) {
    case "hi":
      return `${summary}. UI में Confirm करें या हाँ लिखें।`;
    case "kn":
      return `${summary}. UI ನಲ್ಲಿ Confirm ಮಾಡಿ ಅಥವಾ ಹೌದು ಬರೆಯಿರಿ.`;
    case "kanglish":
      return `${summary}. UI alli Confirm madi athava haan heli.`;
    case "hinglish":
      return `${summary}. UI mein Confirm karo ya haan likho.`;
    default:
      return `${summary}. Confirm in the UI or reply yes to apply it.`;
  }
}

/**
 * Reply when the model asked to confirm a change but no tool prepared one, so there is nothing to confirm.
 * It does not guess the request type: the model asked for confirmation for something no tool covers, so the
 * honest answer is that this cannot be done here yet, and nothing changed.
 */
export function unpreparedConfirmMessage(language: OwnerReplyLanguage): string {
  switch (language) {
    case "hi":
      return "मैं अभी यह नहीं कर सकता, इसलिए कुछ नहीं बदला। आप इसे ऑनर डेस्क से खुद कर सकते हैं, या कोई दूसरा काम बताइए।";
    case "kn":
      return "ಇದನ್ನು ಈಗ ನನ್ನಿಂದ ಮಾಡಲಾಗುವುದಿಲ್ಲ, ಏನೂ ಬದಲಾಗಿಲ್ಲ. ಇದನ್ನು ಓನರ್ ಡೆಸ್ಕ್‌ನಲ್ಲಿ ನೀವೇ ಮಾಡಬಹುದು, ಅಥವಾ ಬೇರೆ ಕೆಲಸ ಹೇಳಿ.";
    case "kanglish":
      return "Idannu eega nanninda madalaguvudilla, yenu badalagilla. Owner desk alli neeve madabahudu, athava bere kelasa heli.";
    case "hinglish":
      return "Main abhi yeh nahi kar sakta, isliye kuch change nahi hua. Aap ise owner desk se khud kar sakte ho, ya koi aur kaam batao.";
    default:
      return "I can't do that yet, so nothing was changed. You can do it from the owner desk, or ask me for something else.";
  }
}

export function ownerGenericHelpMessage(language: OwnerReplyLanguage): string {
  switch (language) {
    case "hi":
      return "SKU विवरण बताइए, बिक्री पूछिए, आवाज़ भेजिए, या प्रोडक्ट फोटो लगाइए।";
    case "kn":
      return "SKU ವಿವರ ಹೇಳಿ, sales ಕೇಳಿ, voice note ಕಳಿಸಿ, ಅಥವಾ product photo ಹಾಕಿ.";
    case "kanglish":
      return "SKU details heli, sales keli, voice note kalisi, athava product photo haki.";
    case "hinglish":
      return "SKU details batao, sales pucho, voice note bhejo, ya product photo lagao.";
    default:
      return "Tell me the SKU details, ask a sales question, send a voice note, or a product photo.";
  }
}

/**
 * Words owners use for the report tools, per reply language, so the model picks margin_report, top_customers,
 * sales_by_hour, slow_movers, get_vendor, send_owner_summary, estimate_reorder_cost, the udhaar tools and the vendor payables tools.
 * NEEDS NATIVE-SPEAKER REVIEW for every non-English line.
 */
const OWNER_TOOL_TRIGGERS: Record<OwnerReplyLanguage, string> = {
  en: "Tool triggers: profit, margin -> margin_report; best customer -> top_customers; busiest time -> sales_by_hour; slow movers, dead stock -> slow_movers; lead time -> get_vendor; send summary -> send_owner_summary; reorder cost -> estimate_reorder_cost; udhaar, credit, khata, who owes me -> udhaar_balances / customer_udhaar; add udhaar -> add_udhaar; paid back -> record_udhaar_payment; remind -> send_udhaar_reminder. vendor dues, who do I owe, payables -> vendor_dues / vendor_account; vendor bill -> add_vendor_bill; paid vendor -> record_vendor_payment; payables vs udhaar -> payables_vs_receivables. best margin, which items earn most -> best_margin_items; what price should I set, price suggestion -> suggest_price; clearance, sale, discount, dead stock offer -> clearance_suggestions. expense, spent on tea, rent, transport -> add_expense; expenses this month -> expense_report; profit questions give Counter profit and Actual profit. bought at counter, purchased from supplier -> record_counter_purchase ('10 atta for 230' is the line total). sold at the counter, rang up a sale -> create_counter_order (ask cash, UPI, COD or udhaar if not said).",
  hinglish:
    "Tool triggers: profit, margin, kamaai, munafa -> margin_report; best customer, sabse bada customer -> top_customers; kis time, kab sabse zyada bikri -> sales_by_hour; slow movers, 30 din se nahi bike -> slow_movers; lead time -> get_vendor; summary bhejo -> send_owner_summary; reorder mein kitna lagega -> estimate_reorder_cost; udhaar, udhar, khata, baaki, dena hai, paisa lena hai -> udhaar_balances / customer_udhaar; udhaar likho -> add_udhaar; ne paise diye -> record_udhaar_payment; reminder bhejo -> send_udhaar_reminder. vendor ko dena hai, vendor ka baaki, kis vendor ko kitna dena hai -> vendor_dues / vendor_account; vendor ka bill likho -> add_vendor_bill; vendor ko paise diye -> record_vendor_payment; dena hai vs lena hai -> payables_vs_receivables. best margin, zyada munafa kisme -> best_margin_items; kitne mein bechu, rate kya rakhu, price suggest -> suggest_price; clearance, sale lagao, discount, dead stock offer -> clearance_suggestions. kharcha, aaj chai pe 50 kharcha, bijli bill diya -> add_expense; is mahine kitna kharcha hua -> expense_report; profit ke jawab mein Counter profit aur Actual profit dono batao. counter pe kharida, supplier se liya -> record_counter_purchase ('10 atta 230 mein' ka matlab 230 total). counter pe becha, Ravi ko ... becha, bill banao -> create_counter_order (cash, UPI, COD ya udhaar na bataye to poochho).",
  hi: "Tool triggers: मुनाफ़ा, कमाई, मार्जिन -> margin_report; सबसे अच्छा ग्राहक -> top_customers; किस समय सबसे ज़्यादा बिक्री -> sales_by_hour; धीमे बिकने वाले, 30 दिन से नहीं बिके -> slow_movers; लीड टाइम -> get_vendor; समरी भेजो -> send_owner_summary; रीऑर्डर में कितना लगेगा -> estimate_reorder_cost; उधार, खाता, बाकी, देना है, पैसा लेना है -> udhaar_balances / customer_udhaar; उधार लिखो -> add_udhaar; ने पैसे दिए -> record_udhaar_payment; रिमाइंडर भेजो -> send_udhaar_reminder. वेंडर को देना है, वेंडर का बाकी, किस वेंडर को कितना देना है -> vendor_dues / vendor_account; वेंडर का बिल लिखो -> add_vendor_bill; वेंडर को पैसे दिए -> record_vendor_payment; देना है बनाम लेना है -> payables_vs_receivables. बेस्ट मार्जिन, ज़्यादा मुनाफ़ा किसमें -> best_margin_items; कितने में बेचूँ, रेट क्या रखूँ, भाव सुझाओ -> suggest_price; क्लीयरेंस, सेल लगाओ, डिस्काउंट, डेड स्टॉक ऑफर -> clearance_suggestions. खर्च, आज चाय पर 50 खर्च, बिजली बिल दिया -> add_expense; इस महीने कितना खर्च हुआ -> expense_report; मुनाफ़े के जवाब में Counter profit और Actual profit दोनों बताओ। काउंटर पर खरीदा, सप्लायर से लिया -> record_counter_purchase ('10 आटा 230 में' यानी कुल 230)। काउंटर पर बेचा, रवि को ... बेचा -> create_counter_order (नकद, UPI, COD या उधार न बताया हो तो पूछें)।",
  kn: "Tool triggers: ಲಾಭ, ಗಳಿಕೆ, ಮಾರ್ಜಿನ್ -> margin_report; ಉತ್ತಮ ಗ್ರಾಹಕ -> top_customers; ಯಾವ ಸಮಯ ಹೆಚ್ಚು ಮಾರಾಟ -> sales_by_hour; ನಿಧಾನ ಮಾರಾಟ, 30 ದಿನದಿಂದ ಮಾರಾಟವಾಗಿಲ್ಲ -> slow_movers; ಲೀಡ್ ಟೈಮ್ -> get_vendor; ಸಾರಾಂಶ ಕಳಿಸಿ -> send_owner_summary; ರೀಆರ್ಡರ್ ವೆಚ್ಚ -> estimate_reorder_cost; ಉದಾರಿ, ಸಾಲ, ಖಾತೆ, ಬಾಕಿ -> udhaar_balances / customer_udhaar; ಉದಾರಿ ಬರೆಯಿರಿ -> add_udhaar; ಹಣ ಕೊಟ್ಟರು -> record_udhaar_payment; ರಿಮೈಂಡರ್ ಕಳಿಸಿ -> send_udhaar_reminder. ವೆಂಡರ್‌ಗೆ ಕೊಡಬೇಕು, ವೆಂಡರ್ ಬಾಕಿ -> vendor_dues / vendor_account; ವೆಂಡರ್ ಬಿಲ್ ಬರೆಯಿರಿ -> add_vendor_bill; ವೆಂಡರ್‌ಗೆ ಹಣ ಕೊಟ್ಟೆ -> record_vendor_payment; ಕೊಡಬೇಕಾದದ್ದು ಮತ್ತು ಬರಬೇಕಾದದ್ದು -> payables_vs_receivables. ಬೆಸ್ಟ್ ಮಾರ್ಜಿನ್, ಹೆಚ್ಚು ಲಾಭ ಯಾವುದರಲ್ಲಿ -> best_margin_items; ಎಷ್ಟಕ್ಕೆ ಮಾರಲಿ, ರೇಟ್ ಎಷ್ಟು ಇಡಲಿ, ಬೆಲೆ ಸಲಹೆ -> suggest_price; ಕ್ಲಿಯರೆನ್ಸ್, ಸೇಲ್ ಹಾಕಿ, ರಿಯಾಯಿತಿ, ಡೆಡ್ ಸ್ಟಾಕ್ ಆಫರ್ -> clearance_suggestions. ಖರ್ಚು, ಇವತ್ತು ಚಹಾಕ್ಕೆ 50 ಖರ್ಚು, ಕರೆಂಟ್ ಬಿಲ್ ಕೊಟ್ಟೆ -> add_expense; ಈ ತಿಂಗಳು ಎಷ್ಟು ಖರ್ಚಾಯಿತು -> expense_report; ಲಾಭದ ಉತ್ತರದಲ್ಲಿ Counter profit ಮತ್ತು Actual profit ಎರಡೂ ಹೇಳಿ. ಕೌಂಟರ್‌ನಲ್ಲಿ ಖರೀದಿಸಿದೆ, ಪೂರೈಕೆದಾರರಿಂದ ತಂದೆ -> record_counter_purchase ('10 ಅಟ್ಟಾ 230 ಕ್ಕೆ' ಎಂದರೆ ಒಟ್ಟು 230). ಕೌಂಟರ್ನಲ್ಲಿ ಮಾರಿದೆ, ರವಿಗೆ ... ಮಾರಿದೆ -> create_counter_order (ನಗದು, UPI, COD ಅಥವಾ ಉದಾರಿ ಹೇಳದಿದ್ದರೆ ಕೇಳಿ).",
  kanglish:
    "Tool triggers: profit, margin, labha -> margin_report; best customer -> top_customers; yaava time jasti sales -> sales_by_hour; slow movers, 30 dina inda maaragilla -> slow_movers; lead time -> get_vendor; summary kalisi -> send_owner_summary; reorder cost eshtu -> estimate_reorder_cost; udhaar, saala, khata, baaki -> udhaar_balances / customer_udhaar; udhaar bareyiri -> add_udhaar; haana kottaru -> record_udhaar_payment; reminder kalisi -> send_udhaar_reminder. vendor ge kodabeku, vendor baaki -> vendor_dues / vendor_account; vendor bill bareyiri -> add_vendor_bill; vendor ge haana kotte -> record_vendor_payment; kodabekaddu vs barabekaddu -> payables_vs_receivables. best margin, jasti labha yaavudralli -> best_margin_items; eshtakke maarali, rate eshtu idali, price suggest -> suggest_price; clearance, sale haaki, discount, dead stock offer -> clearance_suggestions. kharchu, ivattu chahakke 50 kharchu, current bill kotte -> add_expense; ee tingalu eshtu kharchu aaytu -> expense_report; labha uttaradalli Counter profit mattu Actual profit eradu heli. counter alli kharidi maadide, supplier inda tande -> record_counter_purchase ('10 atta 230 ge' andre ottu 230). counter alli maaride, Ravi ge ... maaride -> create_counter_order (cash, UPI, COD athava saala heliralli andre keli).",
  ta: "Tool triggers: லாபம், மார்ஜின் -> margin_report; சிறந்த வாடிக்கையாளர் -> top_customers; எந்த நேரம் அதிக விற்பனை -> sales_by_hour; மெதுவாக விற்கும் பொருட்கள், 30 நாளாக விற்கவில்லை -> slow_movers; லீட் டைம் -> get_vendor; சுருக்கம் அனுப்பு -> send_owner_summary; மறுஆர்டர் செலவு -> estimate_reorder_cost; கடன், கணக்கு, பாக்கி -> udhaar_balances / customer_udhaar; கடன் எழுது -> add_udhaar; பணம் கொடுத்தார் -> record_udhaar_payment; நினைவூட்டல் அனுப்பு -> send_udhaar_reminder. வெண்டருக்கு கொடுக்க வேண்டும், வெண்டர் பாக்கி -> vendor_dues / vendor_account; வெண்டர் பில் எழுது -> add_vendor_bill; வெண்டருக்கு பணம் கொடுத்தேன் -> record_vendor_payment; கொடுக்க வேண்டியது மற்றும் வாங்க வேண்டியது -> payables_vs_receivables. பெஸ்ட் மார்ஜின், அதிக லாபம் எதில் -> best_margin_items; எவ்வளவுக்கு விற்கலாம், ரேட் என்ன வைக்கலாம், விலை பரிந்துரை -> suggest_price; கிளியரன்ஸ், சேல் போடு, தள்ளுபடி, டெட் ஸ்டாக் ஆஃபர் -> clearance_suggestions. செலவு, இன்று டீக்கு 50 செலவு, மின் கட்டணம் கட்டினேன் -> add_expense; இந்த மாதம் எவ்வளவு செலவு -> expense_report; லாபம் கேட்டால் Counter profit மற்றும் Actual profit இரண்டையும் சொல்லுங்கள். கவுண்டரில் வாங்கினேன், சப்ளையரிடம் வாங்கினேன் -> record_counter_purchase ('10 ஆட்டா 230க்கு' என்றால் மொத்தம் 230). கவுண்டரில் விற்றேன், ரவிக்கு ... விற்றேன் -> create_counter_order (பணம், UPI, COD அல்லது கடன் சொல்லவில்லை என்றால் கேளுங்கள்).",
  tanglish:
    "Tool triggers: profit, margin, laabam -> margin_report; best customer -> top_customers; enna time adhigam sales -> sales_by_hour; slow movers, 30 naala vikkala -> slow_movers; lead time -> get_vendor; summary anuppu -> send_owner_summary; reorder cost evlo -> estimate_reorder_cost; kadan, udhaar, khata, baaki -> udhaar_balances / customer_udhaar; kadan ezhudhu -> add_udhaar; panam kuduthaanga -> record_udhaar_payment; reminder anuppu -> send_udhaar_reminder. vendor-ku kodukkanum, vendor baaki -> vendor_dues / vendor_account; vendor bill ezhudhu -> add_vendor_bill; vendor-ku panam kuduthen -> record_vendor_payment; kodukkanum vs vaangnum -> payables_vs_receivables. best margin, adhiga laabam edhula -> best_margin_items; evlo-ku vikkalam, rate enna vekkalam, price suggest -> suggest_price; clearance, sale podu, discount, dead stock offer -> clearance_suggestions. selavu, inniku tea ku 50 selavu, current bill kattinen -> add_expense; indha maasam evlo selavu -> expense_report; laabam kettaal Counter profit, Actual profit rendaiyum sollunga. counter-la vaangninen, supplier kitta vaangninen -> record_counter_purchase ('10 atta 230-ku' na motham 230). counter-la vitten, Ravi-kku ... vitten -> create_counter_order (cash, UPI, COD illa kadan sollala-na kelunga).",
  te: "Tool triggers: లాభం, మార్జిన్ -> margin_report; ఉత్తమ కస్టమర్ -> top_customers; ఏ సమయంలో ఎక్కువ అమ్మకాలు -> sales_by_hour; నెమ్మదిగా అమ్మే వస్తువులు, 30 రోజులుగా అమ్ముడవలేదు -> slow_movers; లీడ్ టైమ్ -> get_vendor; సారాంశం పంపు -> send_owner_summary; రీఆర్డర్ ఖర్చు -> estimate_reorder_cost; అప్పు, ఖాతా, బాకీ -> udhaar_balances / customer_udhaar; అప్పు రాయి -> add_udhaar; డబ్బులు ఇచ్చారు -> record_udhaar_payment; రిమైండర్ పంపు -> send_udhaar_reminder. వెండర్‌కు ఇవ్వాలి, వెండర్ బాకీ -> vendor_dues / vendor_account; వెండర్ బిల్లు రాయి -> add_vendor_bill; వెండర్‌కు డబ్బులు ఇచ్చాను -> record_vendor_payment; ఇవ్వాల్సినవి మరియు రావాల్సినవి -> payables_vs_receivables. బెస్ట్ మార్జిన్, ఎక్కువ లాభం ఏదిలో -> best_margin_items; ఎంతకు అమ్మాలి, రేటు ఎంత పెట్టాలి, ధర సూచన -> suggest_price; క్లియరెన్స్, సేల్ పెట్టు, డిస్కౌంట్, డెడ్ స్టాక్ ఆఫర్ -> clearance_suggestions. ఖర్చు, ఈరోజు టీకి 50 ఖర్చు, కరెంట్ బిల్లు కట్టాను -> add_expense; ఈ నెల ఎంత ఖర్చు అయింది -> expense_report; లాభం అడిగితే Counter profit, Actual profit రెండూ చెప్పండి. కౌంటర్‌లో కొన్నాను, సప్లయర్ దగ్గర కొన్నాను -> record_counter_purchase ('10 ఆటా 230కి' అంటే మొత్తం 230). కౌంటర్లో అమ్మాను, రవికి ... అమ్మాను -> create_counter_order (నగదు, UPI, COD లేదా అప్పు చెప్పకపోతే అడగండి).",
  telgish:
    "Tool triggers: profit, margin, laabham -> margin_report; best customer -> top_customers; e time ekkuva sales -> sales_by_hour; slow movers, 30 rojulu ammaledu -> slow_movers; lead time -> get_vendor; summary pampu -> send_owner_summary; reorder cost entha -> estimate_reorder_cost; appu, udhaar, khata, baaki -> udhaar_balances / customer_udhaar; appu raayi -> add_udhaar; dabbulu ichharu -> record_udhaar_payment; reminder pampu -> send_udhaar_reminder. vendor ki ivvali, vendor baaki -> vendor_dues / vendor_account; vendor bill raayi -> add_vendor_bill; vendor ki dabbulu ichhanu -> record_vendor_payment; ivvalsinavi vs ravalsinavi -> payables_vs_receivables. best margin, ekkuva laabham edi lo -> best_margin_items; enthaku ammali, rate entha pettali, price suggest -> suggest_price; clearance, sale pettu, discount, dead stock offer -> clearance_suggestions. kharchu, ee roju teaki 50 kharchu, current bill kattanu -> add_expense; ee nela entha kharchu ayindi -> expense_report; laabham adigithe Counter profit, Actual profit rendu cheppandi. counter lo konnanu, supplier daggara konnanu -> record_counter_purchase ('10 atta 230ki' ante motham 230). counter lo ammanu, Ravi ki ... ammanu -> create_counter_order (cash, UPI, COD leda appu cheppakapote adagandi).",
  ml: "Tool triggers: ലാഭം, മാർജിൻ -> margin_report; മികച്ച ഉപഭോക്താവ് -> top_customers; ഏത് സമയത്താണ് കൂടുതൽ വിൽപ്പന -> sales_by_hour; പതുക്കെ വിൽക്കുന്നവ, 30 ദിവസമായി വിറ്റിട്ടില്ല -> slow_movers; ലീഡ് ടൈം -> get_vendor; സംഗ്രഹം അയക്കൂ -> send_owner_summary; റീഓർഡർ ചെലവ് -> estimate_reorder_cost; കടം, ഉധാർ, കണക്ക്, ബാക്കി -> udhaar_balances / customer_udhaar; കടം എഴുതുക -> add_udhaar; പണം തന്നു -> record_udhaar_payment; ഓർമ്മപ്പെടുത്തൽ അയക്കൂ -> send_udhaar_reminder. വെണ്ടർക്ക് കൊടുക്കാനുണ്ട്, വെണ്ടർ ബാക്കി -> vendor_dues / vendor_account; വെണ്ടർ ബിൽ എഴുതുക -> add_vendor_bill; വെണ്ടർക്ക് പണം കൊടുത്തു -> record_vendor_payment; കൊടുക്കാനുള്ളത് vs കിട്ടാനുള്ളത് -> payables_vs_receivables. ബെസ്റ്റ് മാർജിൻ, കൂടുതൽ ലാഭം ഏതിൽ -> best_margin_items; എത്രയ്ക്ക് വിൽക്കണം, റേറ്റ് എത്ര വെക്കണം, വില നിർദ്ദേശം -> suggest_price; ക്ലിയറൻസ്, സെയിൽ ഇടൂ, ഡിസ്കൗണ്ട്, ഡെഡ് സ്റ്റോക്ക് ഓഫർ -> clearance_suggestions. ചെലവ്, ഇന്ന് ചായയ്ക്ക് 50 ചെലവ്, കറന്റ് ബിൽ അടച്ചു -> add_expense; ഈ മാസം എത്ര ചെലവായി -> expense_report; ലാഭം ചോദിച്ചാൽ Counter profit, Actual profit രണ്ടും പറയൂ. കൗണ്ടറിൽ വാങ്ങി, സപ്ലയറിൽ നിന്ന് വാങ്ങി -> record_counter_purchase ('10 ആട്ട 230-ന്' എന്നാൽ ആകെ 230). കൗണ്ടറിൽ വിറ്റു, രവിക്ക് ... വിറ്റു -> create_counter_order (പണം, UPI, COD അല്ലെങ്കിൽ കടം പറഞ്ഞില്ലെങ്കിൽ ചോദിക്കൂ).",
  malayalish:
    "Tool triggers: profit, margin, laabham -> margin_report; best customer -> top_customers; ethu time kooduthal sales -> sales_by_hour; slow movers, 30 divasam aayi vittilla -> slow_movers; lead time -> get_vendor; summary ayakku -> send_owner_summary; reorder cost ethra -> estimate_reorder_cost; kadam, udhaar, khata, baakki -> udhaar_balances / customer_udhaar; kadam ezhuthuka -> add_udhaar; panam thannu -> record_udhaar_payment; reminder ayakku -> send_udhaar_reminder. vendor-nu kodukkanund, vendor baakki -> vendor_dues / vendor_account; vendor bill ezhuthuka -> add_vendor_bill; vendor-nu panam koduthu -> record_vendor_payment; kodukkanullathu vs kittanullathu -> payables_vs_receivables. best margin, kooduthal laabham ethil -> best_margin_items; ethrakku vilkkanam, rate ethra vekkanam, price suggest -> suggest_price; clearance, sale idu, discount, dead stock offer -> clearance_suggestions. chelavu, innu chayakku 50 chelavu, current bill adachu -> add_expense; ee maasam ethra chelavayi -> expense_report; laabham chodichaal Counter profit, Actual profit randum parayu. counter-il vaangi, supplier-ninnu vaangi -> record_counter_purchase ('10 atta 230-nu' ennaal aake 230). counter-il vittu, Ravi-kku ... vittu -> create_counter_order (cash, UPI, COD allenkil kadam parannilla enkil chodikku).",
};

/**
 * Words owners use to ask for a file, per reply language, so the model picks export_data or export_tally.
 * NEEDS NATIVE-SPEAKER REVIEW for every non-English line.
 */
const OWNER_EXPORT_TRIGGERS: Record<OwnerReplyLanguage, string> = {
  en: "Export triggers: excel, sheet, spreadsheet, csv, download, export, send me the report -> export_data; tally -> export_tally.",
  hinglish: "Export triggers: excel, sheet, csv, download, export, report bhejo, stock ka excel, sales ki sheet, udhaar ka csv -> export_data; tally, tally ke liye -> export_tally.",
  hi: "Export triggers: एक्सेल, शीट, सीएसवी, डाउनलोड, रिपोर्ट भेजो, excel, csv -> export_data; टैली, tally -> export_tally.",
  kn: "Export triggers: ಎಕ್ಸೆಲ್, ಶೀಟ್, ಡೌನ್‌ಲೋಡ್, ರಿಪೋರ್ಟ್ ಕಳಿಸಿ, excel, csv -> export_data; ಟ್ಯಾಲಿ, tally -> export_tally.",
  kanglish: "Export triggers: excel, sheet, csv, download, report kalisi -> export_data; tally -> export_tally.",
  ta: "Export triggers: எக்செல், ஷீட், டவுன்லோட், ரிப்போர்ட் அனுப்பு, excel, csv -> export_data; டாலி, tally -> export_tally.",
  tanglish: "Export triggers: excel, sheet, csv, download, report anuppu -> export_data; tally -> export_tally.",
  te: "Export triggers: ఎక్సెల్, షీట్, డౌన్‌లోడ్, రిపోర్ట్ పంపండి, excel, csv -> export_data; టాలీ, tally -> export_tally.",
  telgish: "Export triggers: excel, sheet, csv, download, report pampu -> export_data; tally -> export_tally.",
  ml: "Export triggers: എക്സൽ, ഷീറ്റ്, ഡൗൺലോഡ്, റിപ്പോർട്ട് അയക്കൂ, excel, csv -> export_data; ടാലി, tally -> export_tally.",
  malayalish: "Export triggers: excel, sheet, csv, download, report ayakku -> export_data; tally -> export_tally.",
};

/**
 * Words owners use for the daily brief, per reply language, so the model picks get_daily_brief (preview only).
 * NEEDS NATIVE-SPEAKER REVIEW for every non-English line.
 */
const OWNER_BRIEF_TRIGGERS: Record<OwnerReplyLanguage, string> = {
  en: "daily brief, morning brief, today's brief",
  hinglish: "daily brief, aaj ka brief, subah ka summary, kal ka hisaab",
  hi: "डेली ब्रीफ, आज का ब्रीफ, सुबह का समरी, कल का हिसाब",
  kn: "ಡೈಲಿ ಬ್ರೀಫ್, ಇಂದಿನ ಬ್ರೀಫ್, ಬೆಳಗಿನ ಸಾರಾಂಶ, ನಿನ್ನೆಯ ಲೆಕ್ಕ",
  kanglish: "daily brief, indina brief, beligge summary, ninne lekka",
  ta: "டெய்லி பிரீஃப், இன்றைய பிரீஃப், காலை சுருக்கம், நேற்றைய கணக்கு",
  tanglish: "daily brief, inniku brief, kaalai summary, netru kanakku",
  te: "డైలీ బ్రీఫ్, ఈ రోజు బ్రీఫ్, ఉదయం సారాంశం, నిన్నటి లెక్క",
  telgish: "daily brief, ee roju brief, udayam summary, ninna lekka",
  ml: "ഡെയിലി ബ്രീഫ്, ഇന്നത്തെ ബ്രീഫ്, രാവിലത്തെ സംഗ്രഹം, ഇന്നലത്തെ കണക്ക്",
  malayalish: "daily brief, innathe brief, raavile summary, innale kanakku"
};

export function ownerLanguageSystemAddon(language: OwnerReplyLanguage): string {
  const factsRule =
    language === "en"
      ? ""
      : " Tool summary_sentence text is English and is for facts, not wording: never paste it into the reply. Restate the facts in the reply language, keeping every number, date, rupee amount, name and SKU code exactly as the tool gave it, and keep a tool's labelled sources apart (sales value from units x price versus recorded orders).";
  return `${ownerReplyInstruction(language)}${factsRule} ${OWNER_TOOL_TRIGGERS[language] ?? OWNER_TOOL_TRIGGERS.hinglish} ${OWNER_EXPORT_TRIGGERS[language] ?? OWNER_EXPORT_TRIGGERS.hinglish} Brief triggers: ${OWNER_BRIEF_TRIGGERS[language] ?? OWNER_BRIEF_TRIGGERS.hinglish} -> get_daily_brief.`;
}

function ownerReplyInstruction(language: OwnerReplyLanguage): string {
  switch (language) {
    case "hi":
      return "Reply to the owner in Hindi (Devanagari). Keep SKU codes, prices, and tool field names in Latin/digits.";
    case "kn":
      return "Reply to the owner in Kannada (Kannada script). Keep SKU codes, prices, and tool field names in Latin/digits.";
    case "kanglish":
      return "Reply to the owner in Kanglish (Kannada mixed with English, Latin script). Keep SKU codes and prices as-is.";
    case "en":
      return "Reply to the owner in plain English. Keep SKU codes and prices as-is.";
    case "ta":
      return "Reply to the owner in Tamil (Tamil script). Keep SKU codes, prices, and tool field names in Latin/digits.";
    case "tanglish":
      return "Reply to the owner in Tanglish (Tamil mixed with English, Latin script). Keep SKU codes and prices as-is.";
    case "te":
      return "Reply to the owner in Telugu (Telugu script). Keep SKU codes, prices, and tool field names in Latin/digits.";
    case "telgish":
      return "Reply to the owner in Telgish (Telugu mixed with English, Latin script). Keep SKU codes and prices as-is.";
    case "ml":
      return "Reply to the owner in Malayalam (Malayalam script). Keep SKU codes, prices, and tool field names in Latin/digits.";
    case "malayalish":
      return "Reply to the owner in Manglish (Malayalam mixed with English, Latin script). Keep SKU codes and prices as-is.";
    default:
      return "Reply to the owner in Hinglish (Latin script). Keep SKU codes and prices as-is.";
  }
}

const FIELD_LABEL: Partial<Record<OwnerReplyLanguage, Record<DraftSkuField, string>>> = {
  hinglish: { name: "name", pack: "pack size", mrp: "MRP", barcode: "barcode" },
  hi: { name: "नाम", pack: "पैक साइज़", mrp: "MRP", barcode: "बारकोड" },
  kn: { name: "ಹೆಸರು", pack: "ಪ್ಯಾಕ್ ಗಾತ್ರ", mrp: "MRP", barcode: "ಬಾರ್‌ಕೋಡ್" },
  kanglish: { name: "name", pack: "pack size", mrp: "MRP", barcode: "barcode" },
  en: { name: "name", pack: "pack size", mrp: "MRP", barcode: "barcode" },
};

export function askMissingDraftFields(
  missing: DraftSkuField[],
  language: OwnerReplyLanguage,
  draft?: DraftSku,
): string {
  if (missing.length === 0) {
    return confirmDraftReady(draft ?? null, language);
  }
  const labels = missing.map((field) => (FIELD_LABEL[language] ?? FIELD_LABEL.en!)[field]);
  const andWord =
    language === "hi"
      ? "और"
      : language === "kn"
        ? "ಮತ್ತು"
        : language === "kanglish"
          ? "mattu"
          : language === "hinglish"
            ? "aur"
            : "and";
  const joined =
    labels.length === 1
      ? labels[0]!
      : `${labels.slice(0, -1).join(", ")} ${andWord} ${labels[labels.length - 1]}`;

  const known = draft ? shortKnown(draft, language) : "";

  const marker = draft ? ` ${encodeDraftMarker(draft)}` : "";
  switch (language) {
    case "hi":
      return `${known}पैक से ${joined} साफ़ नहीं दिखा। सिर्फ़ यही भेज दीजिए — बाकी से SKU बनाऊँगा.${marker}`;
    case "kn":
      return `${known}ಪ್ಯಾಕ್‌ನಲ್ಲಿ ${joined} ಸ್ಪಷ್ಟವಿಲ್ಲ. ಅದನ್ನಷ್ಟೇ ಕಳಿಸಿ — ಉಳಿದಿದ್ದರಿಂದ SKU ಮಾಡುತ್ತೇನೆ.${marker}`;
    case "kanglish":
      return `${known}Pack nalli ${joined} clear agilla. Adanna maatra heli — rest inda SKU create madtini.${marker}`;
    case "hinglish":
      return `${known}Pack se ${joined} clear nahi dikha. Bas yeh bhej do — baaki se SKU banaunga.${marker}`;
    default:
      return `${known}I could not read the ${joined} clearly from the pack. Send just that and I will build the SKU from the rest.${marker}`;
  }
}

/** The reply with the internal "[draft ...]" marker removed. The stored history keeps it for recoverDraftFromHistory. */
export function stripDraftMarker(text: string): string {
  return text.replace(/[ \t]*\[draft[^\]]*\]/gi, "").replace(/[ \t]+$/gm, "").trim();
}

/** Strings for a stock-list photo reply. */
export function ownerStockListText(language: OwnerReplyLanguage): {
  notFound: (names: string[]) => string;
  which: (name: string, qty: number) => string;
  moreToAsk: (names: string[]) => string;
  noneFound: string;
  /** Lines with a minus or decimal quantity, left out of the plan. */
  unclear: (lines: string[]) => string;
  /** The photo could not be read just now. */
  ocrRetry: string;
  /** A number that is not on the which-one list. */
  badPick: string;
  /** The photo is a written list, but not clearly a stock list or a product pack. */
  askKind: string;
} {
  switch (language) {
    case "hi":
      return {
        notFound: (names) => `ये नहीं मिले: ${names.join(", ")}`,
        which: (name, qty) => `“${name}” (+${qty}) कौन सा है? नंबर भेजें:`,
        moreToAsk: (names) => `इन्हें बाद में नाम से भेजें: ${names.join(", ")}`,
        noneFound: "लिस्ट पढ़ी, पर कोई प्रोडक्ट नहीं मिला। नाम या SKU कोड भेजें।",
        unclear: (lines) => `इन्हें नहीं जोड़ा (सिर्फ पूरी संख्या का + चलता है): ${lines.join("; ")}`,
        ocrRetry: "फोटो अभी पढ़ नहीं पाई। कृपया थोड़ी देर में फिर भेजें।",
        badPick: "यह नंबर लिस्ट में नहीं है। लिस्ट का कोई नंबर भेजें।",
        askKind: "यह स्टॉक की लिस्ट है या नए प्रोडक्ट की फोटो? बताइए।",
      };
    case "kn":
      return {
        notFound: (names) => `ಸಿಗಲಿಲ್ಲ: ${names.join(", ")}`,
        which: (name, qty) => `“${name}” (+${qty}) ಯಾವುದು? ಸಂಖ್ಯೆ ಕಳಿಸಿ:`,
        moreToAsk: (names) => `ಇವನ್ನು ಆಮೇಲೆ ಹೆಸರಿನಿಂದ ಕಳಿಸಿ: ${names.join(", ")}`,
        noneFound: "ಪಟ್ಟಿ ಓದಿದೆ, ಆದರೆ ಯಾವುದೇ product ಸಿಗಲಿಲ್ಲ. ಹೆಸರು ಅಥವಾ SKU code ಕಳಿಸಿ.",
        unclear: (lines) => `ಇವನ್ನು ಸೇರಿಸಿಲ್ಲ (ಪೂರ್ಣ ಸಂಖ್ಯೆಯ + ಮಾತ್ರ): ${lines.join("; ")}`,
        ocrRetry: "ಫೋಟೋ ಈಗ ಓದಲಾಗಲಿಲ್ಲ. ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಕಳಿಸಿ.",
        badPick: "ಈ ಸಂಖ್ಯೆ ಪಟ್ಟಿಯಲ್ಲಿ ಇಲ್ಲ. ಪಟ್ಟಿಯ ಒಂದು ಸಂಖ್ಯೆ ಕಳಿಸಿ.",
        askKind: "ಇದು ಸ್ಟಾಕ್ ಪಟ್ಟಿಯೇ ಅಥವಾ ಹೊಸ product ಫೋಟೋವೇ? ತಿಳಿಸಿ.",
      };
    case "kanglish":
      return {
        notFound: (names) => `Sigalilla: ${names.join(", ")}`,
        which: (name, qty) => `“${name}” (+${qty}) yavudu? Number kalisi:`,
        moreToAsk: (names) => `Ivannu aamele hesarinda kalisi: ${names.join(", ")}`,
        noneFound: "List odide, aadre yavudu product sigalilla. Hesaru athava SKU code kalisi.",
        unclear: (lines) => `Ivannu serisilla (poorna number + maatra): ${lines.join("; ")}`,
        ocrRetry: "Photo ippo odalaagalilla. Swalpa time nantara matte kalisi.",
        badPick: "Ee number list alli illa. List nalli ond number kalisi.",
        askKind: "Idu stock list ah athava hosa product photo ah? Heli.",
      };
    case "hinglish":
      return {
        notFound: (names) => `Nahi mile: ${names.join(", ")}`,
        which: (name, qty) => `“${name}” (+${qty}) kaun sa hai? Number bhejo:`,
        moreToAsk: (names) => `Inhe baad mein naam se bhejo: ${names.join(", ")}`,
        noneFound: "List padh li, par koi product nahi mila. Naam ya SKU code bhejo.",
        unclear: (lines) => `Inhe nahi joda (sirf poore number ka + chalta hai): ${lines.join("; ")}`,
        ocrRetry: "Photo abhi padh nahi paayi. Thodi der mein phir bhejo.",
        badPick: "Yeh number list mein nahi hai. List ka koi number bhejo.",
        askKind: "Yeh stock list hai ya naye product ki photo? Batao.",
      };
    default:
      return {
        notFound: (names) => `Not found: ${names.join(", ")}`,
        which: (name, qty) => `Which one is “${name}” (+${qty})? Reply with its number:`,
        moreToAsk: (names) => `Send these again by name: ${names.join(", ")}`,
        noneFound: "I read the list but found no matching product. Send the product name or SKU code.",
        unclear: (lines) => `Left out (only whole-number + lines are added): ${lines.join("; ")}`,
        ocrRetry: "I could not read the photo just now. Please send it again in a moment.",
        badPick: "That number is not on the list. Reply with a number from the list.",
        askKind: "Is this a stock list or a new product photo?",
      };
  }
}

/** Compact machine-readable draft for history round-trips. */
export function encodeDraftMarker(draft: DraftSku): string {
  const parts = [
    draft.name ? `name=${JSON.stringify(draft.name)}` : null,
    draft.pack ? `pack=${JSON.stringify(draft.pack)}` : null,
    draft.mrp_rupees != null ? `mrp=${draft.mrp_rupees}` : null,
    draft.barcode ? `barcode=${JSON.stringify(draft.barcode)}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? `[draft ${parts.join("; ")}]` : "[draft]";
}

export function parseDraftMarker(text: string): DraftSku | null {
  const match = text.match(/\[draft\s*([^\]]*)\]/i);
  if (!match) return null;
  const body = match[1] ?? "";
  const name = body.match(/name=("(?:\\.|[^"])*"|[^\s;]+)/i)?.[1];
  const pack = body.match(/pack=("(?:\\.|[^"])*"|[^\s;]+)/i)?.[1];
  const mrp = body.match(/mrp=([0-9]+(?:\.[0-9]+)?)/i)?.[1];
  const barcode = body.match(/barcode=("(?:\\.|[^"])*"|[^\s;]+)/i)?.[1];
  const unquote = (value: string | undefined): string | null => {
    if (!value) return null;
    if (value.startsWith('"')) {
      try {
        return JSON.parse(value) as string;
      } catch {
        return value.replace(/^"|"$/g, "");
      }
    }
    return value;
  };
  return {
    name: unquote(name),
    pack: unquote(pack),
    mrp_rupees: mrp != null ? Number(mrp) : null,
    barcode: unquote(barcode),
    aliases: [],
  };
}

function shortKnown(draft: DraftSku, language: OwnerReplyLanguage): string {
  const bits: string[] = [];
  if (draft.name) bits.push(draft.name);
  if (draft.pack) bits.push(draft.pack);
  if (draft.mrp_rupees != null) bits.push(`₹${draft.mrp_rupees}`);
  if (draft.barcode) bits.push(draft.barcode);
  if (bits.length === 0) return "";
  switch (language) {
    case "hi":
      return `पढ़ा: ${bits.join(" · ")}. `;
    case "kn":
      return `ಓದಿದ್ದು: ${bits.join(" · ")}. `;
    case "kanglish":
      return `Odiddu: ${bits.join(" · ")}. `;
    case "hinglish":
      return `Padha: ${bits.join(" · ")}. `;
    default:
      return `Read: ${bits.join(" · ")}. `;
  }
}

export function confirmDraftReady(draft: DraftSku | null, language: OwnerReplyLanguage): string {
  const summary = draft ? shortKnown(draft, language).trim() : "";
  switch (language) {
    case "hi":
      return summary
        ? `${summary} सब मिल गया — create करूँ?`
        : "फ़ील्ड मिल गईं — create करूँ?";
    case "kn":
      return summary
        ? `${summary} ಎಲ್ಲಾ ಸಿಕ್ಕಿದೆ — create ಮಾಡೋಣವೇ?`
        : "ಫೀಲ್ಡ್‌ಗಳು ಸಿಕ್ಕಿವೆ — create ಮಾಡೋಣವೇ?";
    case "kanglish":
      return summary
        ? `${summary} Ella sikkide — create madona?`
        : "Fields ready — create madona?";
    case "hinglish":
      return summary
        ? `${summary} Sab mil gaya — create karun?`
        : "Fields ready — create karun?";
    default:
      return summary
        ? `${summary} I have everything. Should I create it?`
        : "I have all the fields. Should I create it?";
  }
}

export function honestNoWriteMessage(language: OwnerReplyLanguage): string {
  switch (language) {
    case "hi":
      return "अभी SKU सेव नहीं हुआ। sku कोड, नाम और दाम (और स्टॉक चाहें तो on hand) कन्फ़र्म कीजिए — फिर कैटलॉग टूल चलाऊँगा।";
    case "kn":
      return "ಇನ್ನೂ SKU save ಆಗಿಲ್ಲ. sku ಕೋಡ್, ಹೆಸರು ಮತ್ತು ಬೆಲೆ (stock ಬೇಕಾದರೆ on hand) confirm ಮಾಡಿ — ನಂತರ catalogue tool ಕರೆಯುತ್ತೇನೆ.";
    case "kanglish":
      return "Innu SKU save agilla. sku code, name mattu price (stock bekidre on hand) confirm madi — nantara catalogue tool call madtini.";
    case "hinglish":
      return "Abhi SKU save nahi hua. sku code, name aur price (aur on hand chahiye to woh) confirm karo — phir catalogue tools chalunga.";
    default:
      return "The SKU is not saved yet. Confirm the SKU code, name and price (and on-hand stock if you want it), then I will run the catalogue tools.";
  }
}

export function photoPromptFallback(language: OwnerReplyLanguage): string {
  switch (language) {
    case "hi":
      return "यह प्रोडक्ट फोटो है। पैक पढ़कर नाम, पैक, MRP, बारकोड निकालो; जो गायब हो सिर्फ़ वही पूछो, फिर create_sku चलाओ।";
    case "kn":
      return "ಇದು ಪ್ರಾಡಕ್ಟ್ ಫೋಟೋ. ಪ್ಯಾಕ್ ಓದಿ name, pack, MRP, barcode ತೆಗೆಯಿರಿ; ಕಾಣದಿದ್ದನ್ನು ಮಾತ್ರ ಕೇಳಿ, ನಂತರ create_sku ಕರೆಯಿರಿ.";
    case "kanglish":
      return "Idhu product photo. Pack odi name, pack, MRP, barcode tegi; illaddu maatra keli, nantara create_sku call madi.";
    case "hinglish":
      return "Yeh product photo hai. Pack padh ke name, pack, MRP, barcode nikaalo; jo missing ho sirf woh poochho, phir create_sku chalao.";
    default:
      return "This is a product photo. Read the pack for name, pack size, MRP and barcode, ask only for what is missing, then run create_sku.";
  }
}

/**
 * The assistant supports no Bengali, Gurmukhi, Gujarati or Odia, so a word in those scripts is a model slip
 * (a Kannada reply with the Bengali "তুলনায়"). Drop the stray word rather than show a script the owner cannot read.
 */
export function stripUnsupportedScripts(text: string): string {
  const stray = /[\u0980-\u0B7F]/;
  if (!stray.test(text)) return text;
  return text
    .split("\n")
    .map((line) =>
      line
        .split(/(\s+)/)
        .filter((part) => !stray.test(part))
        .join("")
        .replace(/[ \t]{2,}/g, " ")
        .trimEnd(),
    )
    .join("\n");
}

export function replyLimitMessage(language: OwnerReplyLanguage, wrote: boolean): string {
  if (wrote) {
    switch (language) {
      case "hi":
        return "कैटलॉग टूल से सेव हो गया, लेकिन जवाब लिमिट आ गई। Stock टैब रिफ़्रेश करके कन्फ़र्म करें।";
      case "kn":
        return "Catalogue tool ನಿಂದ save ಆಯ್ತು, ಆದರೆ reply limit ಮುಟ್ಟಿತು. Stock tab refresh ಮಾಡಿ confirm ಮಾಡಿ.";
      case "kanglish":
        return "Catalogue tool inda save aytu, but reply limit hit aytu. Stock tab refresh madi confirm madi.";
      case "hinglish":
        return "Catalogue tools se save ho gaya, lekin reply limit aa gayi. Stock tab refresh karke confirm karo.";
      default:
        return "The catalogue tools saved it, but the reply limit was reached. Refresh the Stock tab and confirm.";
    }
  }
  // Neutral wording: this fires for any long tool loop (orders, udhaar, stock), so it must not mention catalogue fields.
  switch (language) {
    case "hi":
      return "यह काम पूरा नहीं हो पाया और कुछ बदला नहीं गया। कृपया फिर से कोशिश कीजिए, या थोड़ा साफ़ बताइए।";
    case "kn":
      return "ಈ ಕೆಲಸ ಮುಗಿಯಲಿಲ್ಲ, ಯಾವುದೂ ಬದಲಾಗಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಸ್ವಲ್ಪ ಸ್ಪಷ್ಟವಾಗಿ ಹೇಳಿ.";
    case "kanglish":
      return "Ee kelasa mugiyilla, yaavudu badalagilla. Dayavittu matte try madi athava swalpa spashtavagi heli.";
    case "hinglish":
      return "Yeh kaam poora nahi ho paaya aur kuch change nahi hua. Dobara try karo ya thoda saaf batao.";
    default:
      return "I couldn't finish that, and nothing was changed. Please try again or say it a little more specifically.";
  }
}

/** Optional native payment-style tag unused for Owner; kept for Counter parity hooks. */
export function ownerNativeHint(language: LanguageId): string {
  return nativeTag(language);
}

const NATIVE_SCRIPT: Partial<Record<OwnerReplyLanguage, RegExp>> = {
  hi: /[\u0900-\u097f]/,
  kn: /[\u0c80-\u0cff]/,
  ta: /[\u0b80-\u0bff]/,
  te: /[\u0c00-\u0c7f]/,
  ml: /[\u0d00-\u0d7f]/,
};

const ANY_INDIC_SCRIPT = /[\u0900-\u0d7f]/;

/** English function words a reply in another language should not be built from. */
const ENGLISH_FUNCTION_WORDS = new Set([
  "the", "of", "is", "are", "was", "were", "for", "your", "you", "with", "on", "in", "from", "to", "and", "or", "not", "this",
  "that", "have", "has", "had", "be", "been", "will", "would", "can", "could", "should", "hand", "seen", "last", "waiting",
  "approval", "there", "currently", "at", "but", "also", "please", "note", "yet", "all", "any", "no", "if", "it", "its",
  "which", "these", "those", "as", "by", "an", "a", "than", "more", "so", "because",
]);

/** Hinglish grammar words an English reply should not contain. "do", "to", "per" are English too, so they are left out. */
const HINGLISH_REPLY_WORDS = new Set([
  "hai", "hain", "ka", "ki", "ke", "ko", "se", "mein", "nahi", "nhi", "kar", "karo", "karna", "karein", "kiya", "hua", "hue",
  "liye", "aur", "ye", "yeh", "woh", "bhi", "tak", "kaam", "kya", "kaun", "kaunse", "jo", "par", "baaki", "diya", "gaya", "gayi",
  "raha", "rahi", "chahiye", "sakta", "sakte", "hoga", "kitna", "kitne", "kitni", "zyada", "isliye", "lekin", "toh",
]);

function latinWords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]+/g) ?? []).filter((token) => token.length > 0);
}

function nativeScriptOf(language: OwnerReplyLanguage): RegExp | null {
  return NATIVE_SCRIPT[language] ?? null;
}

/**
 * True when a model reply is in a different language or script than the one the owner is set to:
 * English reply full of Hinglish grammar, Hinglish reply written as plain English, a native-script reply
 * with English phrases or camelCase leaks, or a Roman-script reply carrying Indic script or mostly English wording.
 * Product names, SKU codes, numbers and a few borrowed nouns do not count.
 */
export function replyLanguageMismatch(text: string, language: OwnerReplyLanguage): boolean {
  const body = text.replace(/\[[^\]]*\]/g, " ");
  const words = latinWords(body.replace(/\b[A-Z0-9][A-Z0-9-]*\d[A-Z0-9-]*\b/g, " "));
  const english = words.filter((word) => ENGLISH_FUNCTION_WORDS.has(word)).length;
  const hinglish = words.filter((word) => HINGLISH_REPLY_WORDS.has(word)).length;
  const native = nativeScriptOf(language);
  if (native) {
    // Native-script reply: another Indic script, an English clause, or a camelCase leak ("toDate") is a mix.
    const otherScripts = [...Object.entries(NATIVE_SCRIPT)].some(([id, re]) => id !== language && re!.test(body));
    if (otherScripts) return true;
    if (/\b[a-z]+[A-Z][a-z]+\b/.test(body)) return true;
    if (english >= 3) return true;
    return !native.test(body) && words.length >= 4 && english >= 1;
  }
  if (language === "en") {
    if (ANY_INDIC_SCRIPT.test(body)) return true;
    return hinglish >= 2 && hinglish / Math.max(words.length, 1) >= 0.1;
  }
  if (ANY_INDIC_SCRIPT.test(body)) return true;
  if (words.length < 5) return false;
  if (language === "hinglish") return hinglish === 0 && english >= 3 && english / words.length >= 0.2;
  // kanglish, tanglish, telgish, malayalish: the reply must not be mostly English or Hinglish.
  const mostlyEnglish = english >= 3 && english / words.length >= 0.2;
  return mostlyEnglish || (hinglish >= 3 && hinglish / words.length >= 0.15);
}

const LANGUAGE_NAME: Record<OwnerReplyLanguage, string> = {
  en: "plain English (Latin letters, no Hindi or Hinglish words)",
  hinglish: "Hinglish (Hindi written in Latin letters, not English sentences)",
  hi: "Hindi in Devanagari script only",
  kn: "Kannada in Kannada script only",
  kanglish: "Kanglish (Kannada written in Latin letters, no Kannada or Devanagari script, not English sentences)",
  ta: "Tamil in Tamil script only",
  tanglish: "Tanglish (Tamil written in Latin letters, no Tamil script, not English sentences)",
  te: "Telugu in Telugu script only",
  telgish: "Telgish (Telugu written in Latin letters, no Telugu script, not English sentences)",
  ml: "Malayalam in Malayalam script only",
  malayalish: "Manglish (Malayalam written in Latin letters, no Malayalam script, not English sentences)",
};

/** The follow-up message that makes the model redo a reply that came out in the wrong language or a mixed script. */
export function languageRewriteNudge(language: OwnerReplyLanguage): string {
  return `Your last reply was in the wrong language or mixed scripts. Write the same answer again entirely in ${LANGUAGE_NAME[language]}. Keep every number, date, rupee amount, name and SKU code exactly as it was. Do not call tools. Do not mention this correction.`;
}
