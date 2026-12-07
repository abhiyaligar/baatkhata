/**
 * "No, check the image once again", "galat hai", "phir se dekho". The customer says the bot read a photo
 * wrongly. That is never an item name: it re-reads the saved photo (or asks what is wrong). Pure rules,
 * no model call. Covers English and the Latin and native spellings of Hindi, Kannada, Tamil, Telugu, Malayalam.
 */

/** Words for a photo or a written list. */
const IMAGE_WORDS = [
  "image", "images", "photo", "photos", "pic", "pics", "picture", "pictures", "chit", "chitti",
  "tasveer", "tasvir", "foto", "chitra", "chitram", "padam", "padham", "seettu", "jabita", "pattiyal",
  "तस्वीर", "फोटो", "फ़ोटो", "इमेज", "लिस्ट", "सूची", "चिट", "चिट्ठी", "पर्ची",
  "ಫೋಟೋ", "ಫೋಟೋವನ್ನು", "ಚಿತ್ರ", "ಚಿತ್ರವನ್ನು", "ಚೀಟಿ", "ಪಟ್ಟಿ", "ಲಿಸ್ಟ್",
  "படம்", "படத்தை", "புகைப்படம்", "புகைப்படத்தை", "பட்டியலை", "போட்டோ", "சீட்டு", "பட்டியல்", "லிஸ்ட்",
  "ఫోటో", "ఫోటోను", "ఫొటో", "చిత్రం", "చీటీ", "జాబితా", "లిస్ట్",
  "ഫോട്ടോ", "ചിത്രം", "ലിസ്റ്റ്", "ചീട്ട്", "പട്ടിക",
];

/**
 * Nouns that also name ordinary products or requests ("paper napkin", "send the list"). They only point at the
 * photo when the message also says the read was wrong or asks for it again.
 */
const AMBIGUOUS_IMAGE_WORDS = ["list", "paper", "snap", "patti"];

/** Explicit "again" words, enough to make an ambiguous noun a complaint. */
const AGAIN_WORDS = [
  "again", "recheck", "re-check", "reread", "re-read", "retry", "phir", "dobara", "dubara", "firse", "phirse", "wapas", "matte", "mathe",
  "thirumba", "marubadi", "malli", "mallee", "veendum", "दोबारा", "दुबारा", "फिर", "फिरसे", "वापस", "ಮತ್ತೆ", "ಮತ್ತೊಮ್ಮೆ",
  "மீண்டும்", "மறுபடியும்", "மறுபடி", "మళ్లీ", "మళ్ళీ", "വീണ്ടും",
];

/** Words that ask for another look. */
const RECHECK_WORDS = [
  "check", "recheck", "re-check", "again", "once", "reread", "re-read", "read", "look", "see", "verify", "review", "retry",
  "phir", "dekho", "dekhiye", "dekhna", "dekh", "dobara", "dubara", "firse", "phirse", "wapas", "padho", "padhiye", "jaancho", "jancho",
  "nodi", "nodu", "matte", "mathe", "thirumba", "marubadi", "paarunga", "paaru", "paar", "malli", "mallee", "chudandi", "chudu",
  "veendum", "nokku", "nokkoo", "nokkuka", "pareekshikku",
  "दोबारा", "दुबारा", "फिर", "फिरसे", "वापस", "देखो", "देखिए", "देखिये", "देखें", "देख", "जांचो", "जाँचो", "चेक", "पढ़ो", "पढ़ें", "पढ़िए",
  "ಮತ್ತೆ", "ಮತ್ತೊಮ್ಮೆ", "ನೋಡಿ", "ನೋಡು", "ಚೆಕ್", "ಪರಿಶೀಲಿಸಿ", "ಓದಿ",
  "மீண்டும்", "மறுபடியும்", "மறுபடி", "பாருங்கள்", "பார்", "பாரு", "செக்", "படியுங்கள்",
  "మళ్లీ", "మళ్ళీ", "చూడండి", "చూడు", "చెక్", "చదవండి",
  "വീണ്ടും", "നോക്കൂ", "നോക്കുക", "നോക്ക്", "ചെക്ക്", "വായിക്കൂ",
];

/** Words that say the read was wrong. */
const WRONG_WORDS = [
  "wrong", "incorrect", "mistake", "mistaken", "galat", "ghalat", "galti", "tappu", "tappi", "thappu", "thappa", "thettu", "thettanu", "thetta", "sariyalla", "sariyilla", "sariyillai",
  "गलत", "गलती", "ತಪ್ಪು", "தவறு", "தப்பு", "தவறானது", "తప్పు", "తప్పుగా", "തെറ്റ്", "തെറ്റാണ്", "തെറ്റായി",
];

/** "sahi nahi" / "not right": spelled out as a phrase because "sahi" alone means right. */
const WRONG_PHRASES: RegExp[] = [
  /\b(?:sahi|sahee|sari|sariyalla|sariyilla|correct)\s+(?:nahi|nahin|nhi|illa|ledu|alla)\b/g,
  /\bnot\s+(?:right|correct|what\s+i\s+(?:sent|ordered|wrote|asked))\b/g,
  /\b(?:ye|yeh|ee|idhu)\s+(?:sab\s+)?(?:nahi|nahin|nhi)\b/g,
  /सही\s+नहीं/g,
  /ಸರಿಯಿಲ್ಲ|ಸರಿ\s+ಇಲ್ಲ/g,
  /சரியில்லை|சரி\s+இல்லை/g,
  /సరిగా\s+లేదు|సరి\s+కాదు/g,
  /ശരിയല്ല|ശരിയില്ല/g,
];

/** Glue words allowed in a bare "this is wrong, check again". */
const GLUE = new Set([
  "this", "that", "it", "is", "are", "was", "the", "a", "an", "all", "please", "pls", "plz", "ji", "bhai", "bhaiya", "sir", "madam",
  "no", "nahi", "nahin", "nhi", "nope", "haan", "ha", "ok", "okay", "hai", "hain", "ye", "yeh", "sab", "bilkul", "very", "kuch", "you", "your",
  "se", "once", "more", "time", "ek", "baar", "bar", "sari", "me", "my", "one", "i", "to", "do", "karo", "kijiye", "kindly", "so", "again",
  "ee", "idhu", "ide", "alla", "illa", "ledu", "kadu", "undi", "irukku", "aanu", "aan", "ond", "onnu", "oru", "ondu", "ಇದು", "ಒಮ್ಮೆ", "ఇది", "ఒకసారి", "இது", "ஒரு", "முறை", "ഇത്", "ഒരു", "തവണ",
  "यह", "ये", "एक", "बार", "कृपया", "जी", "है", "हैं", "सब", "नहीं", "नही", "हाँ", "हां", "ದಯವಿಟ್ಟು", "தயவுசெய்து", "దయచేసి", "ദയവായി",
]);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s'-]/gu, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^[-']+|[-']+$/g, ""))
    .filter(Boolean);
}

const IMAGE_SET = new Set(IMAGE_WORDS);
const RECHECK_SET = new Set(RECHECK_WORDS);
const WRONG_SET = new Set(WRONG_WORDS);
const AMBIGUOUS_SET = new Set(AMBIGUOUS_IMAGE_WORDS);
const AGAIN_SET = new Set(AGAIN_WORDS);

export type RecheckIntent = "image" | "generic";

/**
 * "image": the message points at the photo or list and asks for another look, or says it is wrong.
 * "generic": a short message that is only "wrong / check again" with no item in it.
 * null: anything else, including any message with a product and quantity in it.
 */
export function detectRecheckRequest(text: string): RecheckIntent | null {
  let lowered = text.toLowerCase().trim();
  if (!lowered || lowered.length > 160) return null;
  let phraseWrong = false;
  for (const pattern of WRONG_PHRASES) {
    if (pattern.test(lowered)) phraseWrong = true;
    pattern.lastIndex = 0;
    lowered = lowered.replace(pattern, " ");
  }
  const words = tokens(lowered);
  if (words.length === 0 && !phraseWrong) return null;
  if (words.length > 16) return null;
  const hasRecheck = words.some((word) => RECHECK_SET.has(word));
  const hasWrong = phraseWrong || words.some((word) => WRONG_SET.has(word));
  const hasAgain = words.some((word) => AGAIN_SET.has(word));
  const hasImage = words.some((word) => IMAGE_SET.has(word) || (AMBIGUOUS_SET.has(word) && (hasWrong || hasAgain)));
  if (hasImage && (hasRecheck || hasWrong)) {
    // "photo bhejo" / "list" alone is not a complaint, but "check the list again" is. A digit means an order line.
    if (!/\d/.test(lowered) || words.length <= 6) return "image";
    return null;
  }
  if (!hasRecheck && !hasWrong) return null;
  // Bare complaint: every word is wrong / recheck / glue.
  const bare = words.every((word) => WRONG_SET.has(word) || RECHECK_SET.has(word) || GLUE.has(word));
  if (!bare) return null;
  // "look", "see", "read", "once" alone are too common ("see you"): need a wrong word or a clear recheck word.
  const strong = hasWrong || words.some((word) => RECHECK_SET.has(word) && !["look", "see", "read", "once"].includes(word));
  return strong ? "generic" : null;
}
