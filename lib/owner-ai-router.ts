/**
 * Owner AI tier router. Pure rules, no I/O, no model.
 *
 * A question gets tier 1 (answered instantly from one read-only owner tool) only when the whole question is
 * understood: every word is either a known keyword for exactly one intent, a period word, or filler. Any
 * leftover word (a product, customer or vendor name, or anything unfamiliar) sends the question to the model
 * unchanged ("gemma"). Writes, multi-part questions, why/how questions and low confidence also go to the model.
 *
 * Keywords cover en, hinglish, hi, kn, kanglish, ta, tanglish, te, telgish, ml, malayalish.
 * NEEDS NATIVE-SPEAKER REVIEW: the non-English keyword lists were written without a native reviewer.
 * A missed keyword only costs speed (the model answers); a wrong keyword could misroute, so lists stay conservative.
 *
 * This module must never be imported by Counter (customer) code. Tests enforce that.
 */

import type { CalendarPeriodKey } from "./shop-calendar";

export type OwnerAiIntent =
  | "sales"
  | "compare_sales"
  | "profit"
  | "best_margin"
  | "low_stock"
  | "udhaar"
  | "vendor_dues"
  | "lena_dena"
  | "top_customers"
  | "busiest_hour"
  | "slow_movers"
  | "clearance"
  | "daily_brief"
  | "sku_count"
  | "orders_waiting"
  | "reorder_cost";

export type OwnerAiPeriod = "today" | "yesterday" | "7d" | "30d";

export type Tier2Kind = "greeting" | "capabilities" | "explain_previous";

export type OwnerAiRoute = {
  /** 1 = instant tier-1 answer. 2 is reserved for a later small-model tier and is never returned yet. */
  tier: 1 | 2 | "gemma";
  intent: OwnerAiIntent | "none";
  /** Period the tool will be asked for. null for intents without a period. */
  period: OwnerAiPeriod | null;
  /** True when the owner gave no period and the default was used. */
  period_defaulted: boolean;
  confidence: number;
  reason: string;
  /** Set when a later tier 2 could answer this (greeting, what can you do, explain). Still served by the model now. */
  would_be_tier2?: Tier2Kind;
};

export type OwnerAiRouteContext = {
  hasImage?: boolean;
  hasConfirmAction?: boolean;
};

/** Below this the question goes to the model. */
export const FAST_PATH_MIN_CONFIDENCE = 0.8;

type Tag =
  | "SALES" | "PROFIT" | "BEST" | "COMPARE" | "STOCK" | "LOW" | "STOCKLOW" | "UDHAAR" | "VENDOR" | "DUE"
  | "LENADENA" | "CUSTOMERS" | "BUSY" | "HOUR" | "BUSYHOUR" | "SLOW" | "CLEARANCE" | "BRIEF" | "HOWMANY"
  | "PRODUCTS" | "ORDERS" | "WAITING" | "REORDER" | "COST" | "TODAY" | "YESTERDAY" | "WEEK" | "MONTH"
  | "PAYABLE" | "OTHERPERIOD" | "FILLER" | "GREET" | "HELP" | "EXPLAIN";

const VOCAB: Record<Tag, string[]> = {
  SALES: [
    "sales", "sale", "sold", "sell", "sells", "revenue", "turnover", "collection", "bikri", "bika", "bik", "becha", "bechna", "bikra",
    "बिक्री", "बेचा", "बिका", "ಮಾರಾಟ", "ಮಾರಾಟಗಳು", "maraata", "maaraata", "marata", "maratha", "விற்பனை", "virpanai", "vitpanai",
    "vyaparam", "అమ్మకాలు", "అమ్మకం", "అమ్మిన", "ammakalu", "ammakam", "ammina", "വിൽപ്പന", "വിൽപന", "വിറ്റു", "vilpana",
    "vilppana", "vittu",
  ],
  PROFIT: [
    "profit", "profits", "margin", "margins", "earning", "earnings", "munafa", "munafaa", "nafa", "laabh", "labh", "मुनाफा", "मुनाफ़ा",
    "नफा", "नफ़ा", "लाभ", "ಲಾಭ", "laabha", "laaba", "லாபம்", "laabam", "labam", "లాభం", "లాభాలు", "laabham", "labham", "ലാഭം", "laabham",
  ],
  BEST: [
    "best", "highest", "top", "most", "biggest", "sabse", "sabse zyada", "sabse jyada", "zyada", "jyada", "ज्यादा", "ज़्यादा", "सबसे",
    "सबसे ज्यादा", "ಹೆಚ್ಚು", "ಅತ್ಯುತ್ತಮ", "hechchu", "hechhu", "athyuttama", "சிறந்த", "அதிக", "sirandha", "athika", "ఎక్కువ", "ఉత్తమ",
    "ekkuva", "uttama", "ഏറ്റവും", "കൂടുതൽ", "ettavum", "koodutal", "kooduthal",
  ],
  COMPARE: [
    "compare", "comparison", "compared", "vs", "versus", "difference", "tulna", "तुलना", "ಹೋಲಿಸಿ", "ಹೋಲಿಕೆ", "holisi", "holike",
    "ஒப்பிடு", "ஒப்பீடு", "oppidu", "oppeedu", "పోల్చి", "పోలిక", "polchi", "polika", "താരതമ്യം", "tharatamyam", "taratamyam",
  ],
  STOCK: [
    "stock", "stocks", "inventory", "स्टॉक", "ಸ್ಟಾಕ್", "stak", "ஸ்டாக்", "స్టాక్", "സ്റ്റോക്ക്", "stokk", "maal", "माल",
  ],
  LOW: [
    "low", "kam", "khatam", "shortage", "alert", "alerts", "कम", "खत्म", "ಕಡಿಮೆ", "ಖಾಲಿ", "kadime", "kadimi", "khaali", "khali",
    "குறைவு", "குறைவான", "கம்மி", "kuraivu", "kuraivana", "kammi", "తక్కువ", "అయిపోయింది", "takkuva", "ayipoyindi",
    "കുറവ്", "കുറഞ്ഞ", "തീർന്നു", "kuravu", "kuranja", "theernnu",
  ],
  STOCKLOW: [
    "low stock", "stock alert", "stock alerts", "running low", "running out", "run out", "out of stock", "what to reorder",
    "what should i reorder", "reorder list", "stock kam", "kam stock", "stock khatam", "kya khatam", "kya reorder",
  ],
  UDHAAR: [
    "udhaar", "udhar", "udhari", "khata", "khaata", "baaki", "baki", "outstanding", "owes", "owe", "owed", "credit", "receivable",
    "receivables", "उधार", "उधारी", "खाता", "बाकी", "ಉದ್ರಿ", "ಬಾಕಿ", "ಸಾಲ", "udri", "udhri", "baaki", "saala", "saal", "கடன்", "பாக்கி",
    "kadan", "paakki", "baakki", "అప్పు", "అప్పులు", "బాకీ", "appu", "appulu", "baki", "കടം", "ബാക്കി", "kadam", "baakki",
  ],
  VENDOR: [
    "vendor", "vendors", "supplier", "suppliers", "wholesaler", "वेंडर", "विक्रेता", "सप्लायर", "आपूर्तिकर्ता", "ವೆಂಡರ್", "ಪೂರೈಕೆದಾರ",
    "ಸರಬರಾಜುದಾರ", "vendaru", "purekedara", "sarabarajudara", "சப்ளையர்", "வெண்டர்", "விநியோகஸ்தர்", "suppliyar", "vendar", "సరఫరాదారు",
    "వెండర్", "sarapharadaru", "vendor", "വെണ്ടർ", "വിതരണക്കാരൻ", "vendor", "vitharanakkaran",
  ],
  DUE: [
    "due", "dues", "bill", "bills", "dena", "dene", "dena hai", "देना", "देने", "ಕೊಡಬೇಕು", "kodabeku", "கொடுக்க",
    "கொடுக்கணும்", "kodukkanum", "ఇవ్వాలి", "ivvali", "കൊടുക്കാൻ", "kodukkanam", "kodukkaan",
  ],
  PAYABLE: ["payable", "payables", "vendor payables", "vendor payable"],
  LENADENA: [
    "lena dena", "lena-dena", "lenadena", "payables vs receivables", "payables and receivables", "receivables vs payables",
    "net position", "लेना देना", "लेना-देना", "ಕೊಡು ತೆಗೆದುಕೊ", "kodu tegedukollu", "கொடுக்கல் வாங்கல்", "kodukkal vaangal", "ఇవ్వడం తీసుకోవడం",
    "ivvadam teesukovadam", "കൊടുക്കൽ വാങ്ങൽ", "kodukkal vaangal",
  ],
  CUSTOMERS: [
    "customer", "customers", "grahak", "grahakon", "ग्राहक", "ग्राहकों", "ಗ್ರಾಹಕ", "ಗ್ರಾಹಕರು", "graahaka", "graahakaru", "grahaka",
    "வாடிக்கையாளர்", "வாடிக்கையாளர்கள்", "vaadikkaiyaalar", "vadikkaiyalar", "కస్టమర్", "కస్టమర్లు", "customerlu", "ഉപഭോക്താവ്",
    "ഉപഭോക്താക്കൾ", "customermar", "upabhokthakkal",
  ],
  BUSY: [
    "busiest", "busy", "peak", "rush", "crowded", "bheed", "सबसे व्यस्त", "व्यस्त", "भीड़", "ಬ್ಯುಸಿ", "ಗದ್ದಲ", "ರಶ್", "rush", "பிஸி",
    "கூட்டம்", "koottam", "బిజీ", "రద్దీ", "raddi", "ബിസി", "തിരക്ക്", "thirakku",
  ],
  HOUR: [
    "hour", "hours", "time", "ghanta", "ghante", "baje", "samay", "घंटा", "घंटे", "समय", "बजे", "ಗಂಟೆ", "ಸಮಯ", "gante", "samaya",
    "மணி", "நேரம்", "mani", "neram", "గంట", "సమయం", "ganta", "samayam", "മണിക്കൂർ", "സമയം", "manikkoor", "samayam",
  ],
  BUSYHOUR: ["peak hours", "peak hour", "busiest hour", "busiest time", "rush hour", "busy hour"],
  SLOW: [
    "slow movers", "slow mover", "slow moving", "slow selling", "not selling", "nahi bik raha", "nahi bikta", "nahi bikne wale",
    "dhima bikne wale", "kam bikne wale", "कम बिकने वाले", "नहीं बिक रहा", "ಮಾರಾಟವಾಗದ", "marataagada", "விற்காத", "virkaatha",
    "అమ్ముడుపోని", "ammuduponi", "വിൽക്കാത്ത", "vilkkatha",
  ],
  CLEARANCE: [
    "clearance", "dead stock", "deadstock", "clear stock", "stock clear", "liquidate", "क्लियरेंस", "क्लीयरेंस", "ಕ್ಲಿಯರೆನ್ಸ್", "கிளியரன்ஸ்",
    "క్లియరెన్స్", "ക്ലിയറൻസ്", "clearence",
  ],
  BRIEF: [
    "brief", "daily brief", "morning brief", "daily summary", "morning summary", "summary", "hisaab", "hisab", "hisaabu", "हिसाब",
    "ब्रीफ", "सारांश", "ಲೆಕ್ಕ", "ಬ್ರೀಫ್", "lekka", "lekkachaara", "கணக்கு", "பிரீப்", "kanakku", "లెక్క", "బ్రీఫ్", "കണക്ക്", "ബ്രീഫ്",
  ],
  HOWMANY: [
    "how many", "kitne", "kitni", "kitna", "कितने", "कितनी", "ಎಷ್ಟು", "eshtu", "yeshtu", "எத்தனை", "ethanai", "ఎన్ని", "enni", "എത്ര",
    "ethra", "count", "total", "number of",
  ],
  PRODUCTS: [
    "sku", "skus", "product", "products", "item", "items", "saaman", "samaan", "सामान", "प्रोडक्ट", "ಉತ್ಪನ್ನ", "ಉತ್ಪನ್ನಗಳು", "ವಸ್ತುಗಳು",
    "utpanna", "vastugalu", "பொருட்கள்", "பொருள்", "porutkal", "porul", "వస్తువులు", "ఉత్పత్తులు", "vastuvulu", "utpattulu",
    "ഉൽപ്പന്നങ്ങൾ", "സാധനങ്ങൾ", "ulpannangal", "saadhanangal", "sadhanangal",
  ],
  ORDERS: [
    "order", "orders", "ऑर्डर", "ऑर्डरें", "ऑर्डर्स", "ಆರ್ಡರ್", "ಆರ್ಡರ್‌ಗಳು", "ಆರ್ಡರ್ಗಳು", "ஆர்டர்", "ஆர்டர்கள்", "ఆర్డర్", "ఆర్డర్లు",
    "ഓർഡർ", "ഓർഡറുകൾ",
  ],
  WAITING: [
    "waiting", "pending", "awaiting", "unpaid", "payment pending", "waiting for payment", "waiting payment", "awaiting payment",
    "intezaar", "intezar", "payment baaki", "इंतज़ार", "इंतजार", "लंबित", "पेंडिंग", "ಬಾಕಿ ಇರುವ", "ಕಾಯುತ್ತಿರುವ", "pending", "kaayuttiruva", "நிலுவை",
    "காத்திருக்கும்", "kaathirukkum", "నిలిచిన", "పెండింగ్", "ఎదురుచూస్తున్న", "pending", "വെയിറ്റിംഗ്", "കാത്തിരിക്കുന്ന", "പെൻഡിംഗ്",
    "kaathirikkunna",
  ],
  REORDER: [
    "reorder", "re-order", "reordering", "dobara order", "दोबारा ऑर्डर", "ರೀಆರ್ಡರ್", "ரீஆர்டர்", "రీఆర్డర్", "റീഓർഡർ",
  ],
  COST: [
    "cost", "costs", "kharcha", "kharch", "kitna lagega", "budget", "estimate", "खर्चा", "खर्च", "लागत", "ಖರ್ಚು", "ವೆಚ್ಚ", "kharchu", "vechcha",
    "செலவு", "selavu", "ఖర్చు", "kharchu", "ചെലവ്", "chilavu",
  ],
  TODAY: [
    "today", "todays", "aaj", "aj", "aaj ka", "aaj ki", "आज", "आज का", "आज की", "ಇಂದು", "ಇಂದಿನ", "indu", "indina", "இன்று", "இன்றைய",
    "indru", "indraya", "ఈరోజు", "ఈ రోజు", "నేటి", "eroju", "ee roju", "neti", "ഇന്ന്", "ഇന്നത്തെ", "innu", "innathe",
  ],
  YESTERDAY: [
    "yesterday", "yesterdays", "kal", "kal ka", "kal ki", "कल", "कल का", "कल की", "ನಿನ್ನೆ", "ನಿನ್ನೆಯ", "ninne", "ninneya", "நேற்று", "நேற்றைய",
    "netru", "netraya", "నిన్న", "నిన్నటి", "ninna", "ninnati", "ഇന്നലെ", "ഇന്നലത്തെ", "innale", "innalathe",
  ],
  // WEEK and MONTH hold only periods the tools compute exactly: rolling 7 days and rolling 30 days.
  // Everything else (last week, this month, a date, a range, a year, a quarter) is OTHERPERIOD and goes to the model.
  WEEK: [
    "this week", "last 7 days", "past 7 days", "7 days", "7 din", "7 dino", "7 dinon", "pichhle 7 din", "pichle 7 din",
    "is hafte", "इस हफ्ते", "7 दिन", "7 दिनों", "ಈ ವಾರ", "7 ದಿನ", "ee vaara", "7 dina", "7 dinagala", "இந்த வாரம்", "7 நாள்", "7 நாட்கள்",
    "intha vaaram", "7 naal", "7 naatkal", "ఈ వారం", "7 రోజుల", "7 రోజులు", "ee vaaram", "7 rojula", "7 rojulu", "ഈ ആഴ്ച", "7 ദിവസം",
    "7 ദിവസത്തെ", "ee azhcha", "7 divasam", "7 divasathe",
  ],
  MONTH: [
    "last 30 days", "past 30 days", "30 days", "30 din", "30 dino", "30 dinon", "30 दिन", "30 दिनों", "30 ದಿನ", "30 dina", "30 dinagala",
    "30 நாள்", "30 நாட்கள்", "30 naal", "30 naatkal", "30 రోజుల", "30 రోజులు", "30 rojula", "30 rojulu", "30 ദിവസം", "30 ദിവസത്തെ",
    "30 divasam", "30 divasathe",
  ],
  OTHERPERIOD: [
    // week and month words (last/previous/this month, weekly, monthly, "weeks ago"), in all 11 languages
    "week", "weeks", "weekly", "last week", "previous week", "prev week", "month", "months", "monthly", "last month", "previous month",
    "this month", "fortnight", "hafta", "hafte", "haftah", "mahina", "mahine", "mahina", "pichla mahina", "pichhle mahine", "pichle hafte",
    "pichhle hafte", "is mahine", "हफ्ते", "हफ्ता", "सप्ताह", "हफ्ते पहले", "पिछले हफ्ते", "महीने", "महीना", "पिछले महीने", "इस महीने",
    "ವಾರ", "ಕಳೆದ ವಾರ", "ತಿಂಗಳು", "ಕಳೆದ ತಿಂಗಳು", "ಈ ತಿಂಗಳು", "vaara", "kalida vaara", "kaleda vaara", "tingalu", "thingalu", "kalida tingalu",
    "kaleda tingalu", "ee tingalu", "வாரம்", "கடந்த வாரம்", "மாதம்", "கடந்த மாதம்", "இந்த மாதம்", "vaaram", "kadantha vaaram", "maadham",
    "kadantha maadham", "intha maadham", "వారం", "గత వారం", "నెల", "గత నెల", "ఈ నెల", "gata vaaram", "gatha vaaram", "nela", "gata nela",
    "gatha nela", "ee nela", "ആഴ്ച", "കഴിഞ്ഞ ആഴ്ച", "മാസം", "കഴിഞ്ഞ മാസം", "ഈ മാസം", "azhcha", "aazhcha", "kazhinja aazhcha", "maasam",
    "kazhinja maasam", "ee maasam",
    // other relative days
    "kal se pehle", "parso", "parson", "day before yesterday", "day before", "कल से पहले", "परसों", "ಮೊನ್ನೆ", "monne", "நேற்று முன்தினம்",
    "మొన్న", "monna", "മിനിഞ്ഞാന്ന്", "ago", "pehle", "पहले", "since", "tomorrow", "kal subah", "parso tak",
    // specific dates and ranges
    "tarikh", "tareekh", "tarik", "date", "dates", "तारीख", "तारिख", "तारीख से", "ತಾರೀಖು", "ದಿನಾಂಕ", "தேதி", "తేదీ", "തീയതി",
    "january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december", "jan", "feb", "mar", "apr",
    "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec", "जनवरी", "फरवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर",
    "अक्टूबर", "नवंबर", "दिसंबर",
    // years and quarters
    "year", "yearly", "annual", "this year", "last year", "is saal", "pichle saal", "pichhle saal", "saal bhar", "varsh", "साल", "वर्ष", "ವರ್ಷ",
    "வருடம்", "ஆண்டு", "సంవత్సరం", "ఏడాది", "വർഷം", "quarter", "quarterly", "q1", "q2", "q3", "q4", "तिमाही",
  ],
  FILLER: [
    "the", "a", "an", "my", "me", "i", "we", "our", "us", "show", "tell", "give", "get", "see", "check", "what", "whats", "what's", "is", "are",
    "was", "were", "did", "do", "does", "of", "in", "for", "on", "to", "please", "pls", "plz", "how", "much", "so", "far", "shop", "store",
    "list", "report", "status", "who", "whom", "money", "paisa", "paise", "amount", "rupees", "kitna paisa", "कितना", "कितनी", "पैसा", "पैसे", "now", "full", "latest", "last", "this", "past", "any", "all", "have", "has", "had", "there", "it", "that",
    "kya", "hai", "hain", "ka", "ki", "ke", "ko", "mujhe", "mera", "meri", "mere", "humara", "hamara", "batao", "bata", "bataiye", "dikhao",
    "dikha", "dikhaiye", "dikha do", "bol", "boliye", "ho", "hua", "hui", "huye", "tha", "thi", "se", "mein", "me", "abhi", "pichle", "pichhle",
    "is", "wala", "wali", "kitna", "kitni", "के", "का", "की", "को", "है", "हैं", "क्या", "मुझे", "मेरा", "मेरी", "बताओ", "बताइए", "दिखाओ", "दिखाइए",
    "हुआ", "था", "थी", "में", "से", "अभी", "पिछले", "ಏನು", "ಎಷ್ಟು", "ಇದೆ", "ಇವೆ", "ತೋರಿಸಿ", "ಹೇಳಿ", "ನನ್ನ", "ನಮ್ಮ", "ಆಗಿದೆ", "ಎಷ್ಟಾಗಿದೆ", "enu", "ide",
    "ive", "toorisi", "heli", "nanna", "namma", "aagide", "eshtaagide", "yestu", "எவ்வளவு", "என்ன", "காட்டு", "சொல்லு", "சொல்லுங்கள்",
    "எனது", "என்", "எங்கள்", "உள்ளது", "இருக்கு", "evlo", "evvalavu", "enna", "kaattu", "sollu", "sollunga", "ennoda", "irukku", "ulladhu",
    "ఎంత", "ఏమిటి", "ఏంటి", "చూపించు", "చెప్పు", "చెప్పండి", "నా", "మా", "ఉంది", "ఉన్నాయి", "entha", "enti", "chupinchu", "cheppu", "cheppandi",
    "naa", "maa", "undi", "unnayi", "എത്ര", "എന്താണ്", "കാണിക്കൂ", "പറയൂ", "പറയൂ", "എന്റെ", "ഞങ്ങളുടെ", "ഉണ്ട്", "ethra", "enthaanu", "kaanikku",
    "parayu", "ente", "njangalude", "undu", "aanu", "ano",
  ],
  GREET: [
    "hi", "hii", "hello", "hey", "namaste", "namaskar", "namaskara", "namaskaram", "vanakkam", "thanks", "thank you", "thankyou",
    "dhanyavad", "shukriya", "ok", "okay", "good morning", "good evening", "good night", "नमस्ते", "धन्यवाद", "शुक्रिया", "ನಮಸ್ಕಾರ", "ಧನ್ಯವಾದ",
    "வணக்கம்", "நன்றி", "నమస్కారం", "ధన్యవాదాలు", "നമസ്കാരം", "നന്ദി", "halo",
  ],
  HELP: [
    "help", "what can you do", "what do you do", "who are you", "kya kar sakte ho", "kya kar sakta hai", "tum kya kar sakte ho", "aap kya kar sakte ho",
    "आप क्या कर सकते हैं", "तुम क्या कर सकते हो", "ನೀನು ಏನು ಮಾಡಬಹುದು", "neenu enu madabahudu", "நீ என்ன செய்ய முடியும்", "nee enna seyya mudiyum",
    "నువ్వు ఏమి చేయగలవు", "nuvvu emi cheyagalavu", "നിനക്ക് എന്ത് ചെയ്യാൻ കഴിയും", "ninakku enthu cheyyan kazhiyum",
  ],
  EXPLAIN: [
    "explain", "explain that", "explain this", "what does that mean", "what does this mean", "meaning", "samjhao", "samjhaiye", "matlab",
    "समझाओ", "समझाइए", "मतलब", "ವಿವರಿಸಿ", "ಅರ್ಥ", "vivarisi", "artha", "விளக்கு", "விளக்குங்கள்", "அர்த்தம்", "vilakku", "arththam", "వివరించు",
    "అర్థం", "vivarinchu", "artham", "വിശദീകരിക്കൂ", "അർത്ഥം", "vishadeekarikku",
  ],
};

const WRITE_LATIN = [
  "add", "create", "record", "send", "remind", "reminder", "update", "change", "set", "delete", "remove", "retire", "restock", "order",
  "mark", "pay", "apply", "adjust", "increase", "decrease", "reduce", "raise", "cancel", "confirm", "undo", "save", "make",
  "bhej", "bhejo", "bhejna", "karo", "kardo", "kar do", "kar de", "kar dena", "kijiye", "badha", "badhao", "ghata", "ghatao", "jodo", "jod do",
  "hata", "hatao", "likho", "dalo", "daal", "lagao", "laga do", "banao", "bana do", "mangwa", "mangao", "mangwao",
  "maadi", "madi", "kalisi", "serisi", "haaki", "badalisi", "hechchisi", "seyyu", "seyyunga", "anuppu", "anuppunga", "serkka", "serunga",
  "maathu", "cheyyi", "cheyandi", "pampu", "pampandi", "cherchu", "maarchu", "cheyyuka", "cheyyu", "ayakku", "cherkku", "maattu",
];
const WRITE_NATIVE = [
  "करो", "कर दो", "कर दें", "कीजिए", "भेज", "जोड़", "बढ़ा", "घटा", "हटा", "लिख", "लगा", "बना", "मंगा", "ಮಾಡಿ", "ಕಳುಹಿಸಿ", "ಸೇರಿಸಿ", "ಹಾಕಿ",
  "ಬದಲಿಸಿ", "ಹೆಚ್ಚಿಸಿ", "செய்", "அனுப்பு", "சேர்க்க", "சேர்", "மாற்று", "చేయి", "చేయండి", "పంపు", "పంపండి", "చేర్చు", "మార్చు", "ചെയ്യൂ",
  "ചെയ്യുക", "അയയ്ക്കൂ", "അയക്കൂ", "ചേർക്കൂ", "മാറ്റൂ",
];
const WHY_LATIN = [
  "why", "kyun", "kyu", "kyon", "kaise", "kaisa", "how come", "how to", "how do", "how can", "how should", "reason", "reasons", "because",
  "yake", "yaake", "eke", "hege", "yen", "eppadi", "enduku", "ela", "enthukond", "enthinu", "engane", "kaaran", "karan", "karana",
];
const WHY_NATIVE = [
  "क्यों", "क्यूं", "क्यो", "कैसे", "कारण", "ಯಾಕೆ", "ಯಾಕ", "ಏಕೆ", "ಹೇಗೆ", "ಕಾರಣ", "ஏன்", "எப்படி", "காரணம்", "ఎందుకు", "ఎలా", "కారణం",
  "എന്തുകൊണ്ട്", "എന്തിന്", "എങ്ങനെ", "കാരണം",
];
const MULTI_LATIN = ["and", "aur", "also", "plus", "then", "along with", "mattu", "matrum", "mariyu", "tatha", "ani"];
const MULTI_NATIVE = ["और", "तथा", "ಮತ್ತು", "மற்றும்", "మరియు", "ഒപ്പം", "പിന്നെ"];

function normalize(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u200c\u200d'\u2019]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isLatin(phrase: string): boolean {
  return /^[a-z0-9 ]+$/.test(phrase);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Latin words need a boundary on both sides. Indic words need one at the start only, so inflected forms still match. */
function phraseRegex(phrase: string): RegExp {
  const body = escapeRegex(normalize(phrase)).replace(/ /g, "\\s+");
  return isLatin(normalize(phrase))
    ? new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${body}(?![\\p{L}\\p{M}\\p{N}])`, "u")
    : new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${body}`, "u");
}

type Entry = { tag: Tag; re: RegExp; length: number };

const ENTRIES: Entry[] = (Object.entries(VOCAB) as Array<[Tag, string[]]>)
  .flatMap(([tag, words]) =>
    [...new Set(words.map(normalize))].filter(Boolean).map((word) => ({ tag, re: phraseRegex(word), length: word.length })),
  )
  .sort((a, b) => b.length - a.length);

function compileList(words: string[]): RegExp[] {
  return [...new Set(words.map(normalize))].filter(Boolean).map(phraseRegex);
}

const WRITE_RES = compileList([...WRITE_LATIN, ...WRITE_NATIVE]);
const WHY_RES = compileList([...WHY_LATIN, ...WHY_NATIVE]);
const MULTI_RES = compileList([...MULTI_LATIN, ...MULTI_NATIVE]);

function anyMatch(res: RegExp[], text: string): boolean {
  return res.some((re) => re.test(text));
}

export function hasWriteVerb(text: string): boolean {
  return anyMatch(WRITE_RES, normalize(text));
}

const EXPORT_RES = compileList([
  "excel", "xlsx", "spreadsheet", "sheet", "csv", "download", "export", "tally", "report bhejo", "report bhej do", "report do",
  "एक्सेल", "शीट", "सीएसवी", "डाउनलोड", "टैली", "ಎಕ್ಸೆಲ್", "ಶೀಟ್", "ಟ್ಯಾಲಿ", "எக்செல்", "ஷீட்", "டாலி", "ఎక్సెల్", "షీట్", "టాలీ", "എക്സൽ", "ഷീറ്റ്", "ടാലി",
]);

/** A request for a file (excel, csv, tally...). Always goes to the model, which has the export tools. */
export function hasExportWord(text: string): boolean {
  return anyMatch(EXPORT_RES, normalize(text));
}

export function hasWhyWord(text: string): boolean {
  return anyMatch(WHY_RES, normalize(text));
}

const CALENDAR_PHRASES: Array<[CalendarPeriodKey, string[]]> = [
  ["day_before_yesterday", [
    "day before yesterday", "kal se pehle", "parso", "parson", "परसों", "कल से पहले", "ಮೊನ್ನೆ", "monne", "நேற்று முன்தினம்", "మొన్న", "monna", "മിനിഞ്ഞാന്ന്",
  ]],
  ["last_week", [
    "last week", "previous week", "prev week", "pichle hafte", "pichhle hafte", "pichla hafta", "pichle hafta", "पिछले हफ्ते", "पिछले सप्ताह",
    "ಕಳೆದ ವಾರ", "kalida vaara", "kaleda vaara", "கடந்த வாரம்", "kadantha vaaram", "గత వారం", "gata vaaram", "gatha vaaram", "കഴിഞ്ഞ ആഴ്ച",
    "kazhinja aazhcha", "kazhinja azhcha",
  ]],
  ["last_month", [
    "last month", "previous month", "pichle mahine", "pichhle mahine", "pichla mahina", "pichle mahina", "पिछले महीने", "ಕಳೆದ ತಿಂಗಳು",
    "kalida tingalu", "kaleda tingalu", "கடந்த மாதம்", "kadantha maadham", "గత నెల", "gata nela", "gatha nela", "കഴിഞ്ഞ മാസം", "kazhinja maasam",
  ]],
  ["this_month", [
    "this month", "is mahine", "इस महीने", "ಈ ತಿಂಗಳು", "ee tingalu", "இந்த மாதம்", "intha maadham", "ఈ నెల", "ee nela", "ഈ മാസം", "ee maasam",
  ]],
];
const CALENDAR_RES = CALENDAR_PHRASES.map(([key, words]) => [key, compileList(words)] as const);
const EXPLICIT_ROLLING_RE = /\b(7|30)\s*(din|dino|dinon|days?)\b|7 दिन|30 दिन/iu;

/** True when the question names a period the tools do not compute as a rolling 7 or 30 days (the router's OTHERPERIOD). */
export function hasOtherPeriod(text: string): boolean {
  return scan(typeof text === "string" ? text : "").tags.has("OTHERPERIOD");
}

/**
 * The calendar period the owner asked for, when it is one we can compute exactly (last week, last month, this month,
 * day before yesterday). null for anything else, and when the owner explicitly says 7 or 30 days.
 */
export function detectCalendarPeriod(text: string): CalendarPeriodKey | null {
  const raw = typeof text === "string" ? text : "";
  if (!hasOtherPeriod(raw) || EXPLICIT_ROLLING_RE.test(raw)) return null;
  const norm = normalize(raw);
  for (const [key, res] of CALENDAR_RES) if (anyMatch(res, norm)) return key;
  return null;
}

/** More than one question or clause: "and"/"aur", commas, several question marks, "+" or "&". */
export function isMultiPart(raw: string): boolean {
  if ((raw.match(/\?|？/g) ?? []).length > 1) return true;
  if (/[,;\n&+]/.test(raw)) return true;
  return anyMatch(MULTI_RES, normalize(raw));
}

type Scan = { tags: Set<Tag>; residual: string[] };

/** Strip every known phrase (longest first) and report which tags were seen and which words are left. */
function scan(text: string): Scan {
  let rest = ` ${normalize(text)} `;
  const tags = new Set<Tag>();
  for (const entry of ENTRIES) {
    if (entry.re.test(rest)) {
      tags.add(entry.tag);
      rest = rest.replace(new RegExp(entry.re.source, "gu"), " ");
    }
  }
  const residual = rest.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  return { tags, residual };
}

/** Tier 2 hook. Greetings, "what can you do" and "explain that" will go to a small model later; the model still answers them today. */
export function classifyTier2(text: string): Tier2Kind | null {
  const { tags, residual } = scan(text);
  if (residual.length > 0) return null;
  const tier2Tags: Tag[] = ["GREET", "HELP", "EXPLAIN"];
  const hits = tier2Tags.filter((tag) => tags.has(tag));
  const others = [...tags].filter((tag) => !tier2Tags.includes(tag) && tag !== "FILLER");
  if (hits.length !== 1 || others.length > 0) return null;
  if (hits[0] === "GREET") return "greeting";
  if (hits[0] === "HELP") return "capabilities";
  return "explain_previous";
}

const EXACT_PERIOD_TAGS: Tag[] = ["TODAY", "YESTERDAY", "WEEK", "MONTH"];
/** Every period word an intent may contain. OTHERPERIOD is allowed here only so the exactness check can name it. */
const PERIOD_TAGS: Tag[] = [...EXACT_PERIOD_TAGS, "OTHERPERIOD"];

/**
 * The single place that decides whether the fast path answers a (intent, period) pair EXACTLY, with the period
 * the owner asked for and the label the reply shows. Anything not listed here goes to the model. A new intent
 * is unsupported until it is added to this table. The fast path calls this too, as a second guard.
 *
 * Tool facts behind the table (resolvePeriod in owner-assistant-reports.ts): period is today, yesterday, rolling
 * 7d (today and the 6 days before), rolling 30d, or a custom from/to. An omitted period silently means 7d, so
 * the fast path must always pass one. Calendar week, calendar month to date, "currently waiting regardless of
 * date" and open-ended ranges are not computed by any fast-path tool call.
 */
type Support = { periods: readonly OwnerAiPeriod[] | null; defaultOk: boolean; reason: string };
const ROLLING: readonly OwnerAiPeriod[] = ["today", "yesterday", "7d", "30d"];
const EXACT_SUPPORT: Record<OwnerAiIntent, Support> = {
  // Period intents: default is labelled in the reply ("Today" / "Last 7 days"), so a defaulted period is still exact.
  sales: { periods: ROLLING, defaultOk: true, reason: "period_not_exact" },
  profit: { periods: ROLLING, defaultOk: true, reason: "period_not_exact" },
  best_margin: { periods: ROLLING, defaultOk: true, reason: "period_not_exact" },
  top_customers: { periods: ROLLING, defaultOk: true, reason: "period_not_exact" },
  busiest_hour: { periods: ROLLING, defaultOk: true, reason: "period_not_exact" },
  // list_orders needs a window. "Orders waiting" with no period means all currently waiting orders, which the tool
  // cannot return (no period = last 7 days), so an explicit period is required.
  orders_waiting: { periods: ROLLING, defaultOk: false, reason: "period_not_exact" },
  // Fixed-window or no-period intents: the reply states the window the tool used (slow movers and clearance say 30 days).
  compare_sales: { periods: null, defaultOk: true, reason: "period_not_exact" },
  daily_brief: { periods: null, defaultOk: true, reason: "period_not_exact" },
  low_stock: { periods: null, defaultOk: true, reason: "period_not_exact" },
  udhaar: { periods: null, defaultOk: true, reason: "period_not_exact" },
  vendor_dues: { periods: null, defaultOk: true, reason: "period_not_exact" },
  lena_dena: { periods: null, defaultOk: true, reason: "period_not_exact" },
  slow_movers: { periods: null, defaultOk: true, reason: "period_not_exact" },
  clearance: { periods: null, defaultOk: true, reason: "period_not_exact" },
  sku_count: { periods: null, defaultOk: true, reason: "period_not_exact" },
  // The tool prices "open drafts" or "alerts". A bare "reorder cost" does not say which, so it is not exact.
  reorder_cost: { periods: [], defaultOk: false, reason: "scope_not_exact" },
};

export function exactSupport(
  intent: OwnerAiIntent | "none",
  period: OwnerAiPeriod | null,
  defaulted: boolean,
): { exact: boolean; reason: string } {
  const rule = intent === "none" ? undefined : EXACT_SUPPORT[intent];
  if (!rule) return { exact: false, reason: "period_not_exact" };
  if (rule.periods === null) return { exact: period === null || intent === "compare_sales", reason: rule.reason };
  if (defaulted && !rule.defaultOk) return { exact: false, reason: rule.reason };
  if (period === null || !rule.periods.includes(period)) return { exact: false, reason: rule.reason };
  return { exact: true, reason: "" };
}

/** Dates, ranges and counts of days other than 7 and 30 ("15 din", "1 se 15", "5 Dec"): any digit left after scanning. */
function hasUnscannedNumber(residual: string[]): boolean {
  return residual.some((word) => /\p{N}/u.test(word));
}

type Rule = {
  intent: OwnerAiIntent;
  when: (tags: Set<Tag>) => boolean;
  /** Tags this intent may contain besides FILLER. Any other tag lowers confidence (a word was seen that the intent does not use). */
  allowed: Tag[];
  /** Default period when none is said. null = the intent has no period. */
  defaultPeriod: OwnerAiPeriod | null;
};

const RULES: Rule[] = [
  { intent: "lena_dena", when: (t) => t.has("LENADENA"), allowed: ["LENADENA"], defaultPeriod: null },
  {
    intent: "compare_sales",
    when: (t) => t.has("COMPARE") && t.has("SALES") && t.has("TODAY") && t.has("YESTERDAY"),
    allowed: ["COMPARE", "SALES", "TODAY", "YESTERDAY"],
    defaultPeriod: null,
  },
  {
    intent: "best_margin",
    when: (t) => t.has("PROFIT") && t.has("BEST") && !t.has("COMPARE"),
    allowed: ["PROFIT", "BEST", "PRODUCTS", ...PERIOD_TAGS],
    defaultPeriod: "7d",
  },
  {
    intent: "profit",
    when: (t) => t.has("PROFIT") && !t.has("BEST") && !t.has("SALES") && !t.has("COMPARE"),
    allowed: ["PROFIT", ...PERIOD_TAGS],
    defaultPeriod: "today",
  },
  {
    intent: "sales",
    when: (t) => t.has("SALES") && !t.has("PROFIT") && !t.has("COMPARE") && !t.has("BEST"),
    allowed: ["SALES", ...PERIOD_TAGS],
    defaultPeriod: "today",
  },
  {
    intent: "low_stock",
    when: (t) => t.has("STOCKLOW") || (t.has("STOCK") && t.has("LOW")),
    allowed: ["STOCK", "LOW", "STOCKLOW"],
    defaultPeriod: null,
  },
  {
    intent: "vendor_dues",
    when: (t) => t.has("PAYABLE") || (t.has("VENDOR") && (t.has("DUE") || t.has("UDHAAR"))),
    allowed: ["VENDOR", "DUE", "UDHAAR", "PAYABLE"],
    defaultPeriod: null,
  },
  {
    intent: "udhaar",
    when: (t) => t.has("UDHAAR") && !t.has("VENDOR") && !t.has("LENADENA") && !t.has("ORDERS"),
    allowed: ["UDHAAR", "CUSTOMERS"],
    defaultPeriod: null,
  },
  {
    intent: "top_customers",
    when: (t) => t.has("CUSTOMERS") && t.has("BEST") && !t.has("UDHAAR"),
    allowed: ["CUSTOMERS", "BEST", ...PERIOD_TAGS],
    defaultPeriod: "7d",
  },
  {
    intent: "busiest_hour",
    when: (t) => t.has("BUSYHOUR") || (t.has("BUSY") && t.has("HOUR")),
    allowed: ["BUSY", "HOUR", "BUSYHOUR", ...PERIOD_TAGS],
    defaultPeriod: "7d",
  },
  { intent: "slow_movers", when: (t) => t.has("SLOW"), allowed: ["SLOW"], defaultPeriod: null },
  { intent: "clearance", when: (t) => t.has("CLEARANCE"), allowed: ["CLEARANCE"], defaultPeriod: null },
  {
    intent: "daily_brief",
    when: (t) => t.has("BRIEF") && !t.has("SALES") && !t.has("PROFIT"),
    allowed: ["BRIEF", "TODAY", "YESTERDAY"],
    defaultPeriod: null,
  },
  {
    intent: "sku_count",
    when: (t) => t.has("PRODUCTS") && t.has("HOWMANY"),
    allowed: ["PRODUCTS", "HOWMANY"],
    defaultPeriod: null,
  },
  {
    intent: "orders_waiting",
    when: (t) => t.has("ORDERS") && t.has("WAITING"),
    allowed: ["ORDERS", "WAITING", ...PERIOD_TAGS],
    defaultPeriod: "today",
  },
  {
    intent: "reorder_cost",
    when: (t) => t.has("REORDER") && t.has("COST"),
    allowed: ["REORDER", "COST"],
    defaultPeriod: null,
  },
];

function periodFromTags(tags: Set<Tag>): { period: OwnerAiPeriod | null; conflict: boolean } {
  const found = EXACT_PERIOD_TAGS.filter((tag) => tags.has(tag));
  if (found.length === 0) return { period: null, conflict: false };
  if (found.length > 1) return { period: null, conflict: true };
  const tag = found[0]!;
  return { period: tag === "TODAY" ? "today" : tag === "YESTERDAY" ? "yesterday" : tag === "WEEK" ? "7d" : "30d", conflict: false };
}

function toModel(reason: string, confidence: number, extra: Partial<OwnerAiRoute> = {}): OwnerAiRoute {
  return { tier: "gemma", intent: "none", period: null, period_defaulted: false, confidence, reason, ...extra };
}

export function routeOwnerQuestion(text: string, ctx: OwnerAiRouteContext = {}): OwnerAiRoute {
  if (ctx.hasImage) return toModel("image attached", 0);
  if (ctx.hasConfirmAction) return toModel("pending confirm action", 0);
  const raw = typeof text === "string" ? text.trim() : "";
  if (!raw) return toModel("empty question", 0);
  if (raw.length > 160) return toModel("long question", 0.2);

  const tier2 = classifyTier2(raw);
  if (tier2) return toModel(`tier2 candidate: ${tier2}`, 0.9, { would_be_tier2: tier2 });
  if (hasExportWord(raw)) return toModel("export request", 0.1);
  if (hasWriteVerb(raw)) return toModel("write verb", 0.1);
  if (hasWhyWord(raw)) return toModel("why or how question", 0.1);
  if (isMultiPart(raw)) return toModel("multi-part question", 0.2);

  // "abhi" is the Hindi word for "now" and is skipped as filler below, but "udhaar of Abhi" / "Abhi ka udhaar" names a customer.
  if (/\b(?:of|for|about)\s+abhi\b/i.test(raw) || /\bAbhi\s+(?:ka|ke|ki)\b/.test(raw)) return toModel("customer named", 0.4);

  const { tags, residual } = scan(raw);
  const matched = RULES.filter((rule) => rule.when(tags));
  if (matched.length === 0) return toModel("no known intent", 0);
  if (matched.length > 1) return toModel(`ambiguous intents: ${matched.map((rule) => rule.intent).join(", ")}`, 0.3);
  const rule = matched[0]!;

  if (tags.has("OTHERPERIOD") || hasUnscannedNumber(residual)) {
    return toModel("period_not_exact", 0.4, { intent: rule.intent });
  }
  if (residual.length > 0) {
    return toModel(`unknown words (possible product, customer or vendor name) after ${rule.intent}`, 0.4, { intent: rule.intent });
  }
  const unused = [...tags].filter((tag) => tag !== "FILLER" && (tag !== "HOWMANY" || rule.intent === "sku_count") && !rule.allowed.includes(tag));
  if (unused.length > 0) {
    return toModel(`words the ${rule.intent} answer does not cover: ${unused.join(", ")}`, 0.4, { intent: rule.intent });
  }
  const { period, conflict } = periodFromTags(tags);
  if (rule.intent !== "compare_sales" && rule.intent !== "daily_brief" && conflict) {
    return toModel("more than one period", 0.3, { intent: rule.intent });
  }
  if (rule.defaultPeriod === null && period !== null && !["compare_sales", "daily_brief"].includes(rule.intent)) {
    return toModel("period not supported for this answer", 0.4, { intent: rule.intent });
  }

  const defaulted = rule.defaultPeriod !== null && period === null;
  const resolved = rule.defaultPeriod === null && rule.intent !== "compare_sales" ? null : (period ?? rule.defaultPeriod);
  const support = exactSupport(rule.intent, resolved, defaulted);
  if (!support.exact) return toModel(support.reason, 0.4, { intent: rule.intent });

  let confidence = 0.95;
  if (defaulted) confidence = 0.9;
  if (tags.size === 1 && tags.has("FILLER")) confidence = 0;

  const route: OwnerAiRoute = {
    tier: confidence >= FAST_PATH_MIN_CONFIDENCE ? 1 : "gemma",
    intent: rule.intent,
    period: resolved,
    period_defaulted: defaulted,
    confidence,
    reason: defaulted ? `${rule.intent}, period defaulted to ${rule.defaultPeriod}` : `${rule.intent} matched`,
  };
  if (route.tier !== 1) route.reason = `low confidence for ${rule.intent}`;
  return route;
}
