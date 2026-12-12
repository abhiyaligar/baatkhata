/**
 * Counter read-only questions ("maggi hai kya?", "atta ka rate", "mera order kahan hai?") in the 11 chat
 * languages, Latin and native script. Pure rules, no network, no model. A message is a question only when
 * a recognised marker says so; an order, a close phrase, a bare yes/no, a payment claim or a cart edit
 * is never a question. Texts that look like a question but carry no marker are 'maybe' and may go to the
 * model classifier (question-model.ts). The product itself is chosen later by the counter matcher.
 */
import { parseQtyEdit, parseRemoveTargets } from "../cart-edit";
import { toAsciiDigits } from "../languages";
import {
  hasCartEditIntent,
  isBareAffirmative,
  isBareNegation,
  isDoneOrderingText,
  isFinishPhrase,
  isPaymentClaimText,
} from "../payment-choice";
import { parseListByRules, SPLIT, WORD_QTY } from "./rule-parse";

export type QuestionIntent = "stock" | "price" | "order_status" | "bill_total" | "shop_hours" | "udhaar_balance";

export type QuestionVerdict =
  | { verdict: "question"; intent: QuestionIntent; phrase: string | null }
  | { verdict: "maybe" }
  | { verdict: "order" };

export type MixedQuestion = { intent: QuestionIntent; phrase: string | null; fragment: string };

const ORDER: QuestionVerdict = { verdict: "order" };
const MAYBE: QuestionVerdict = { verdict: "maybe" };

/** Markers are space-separated token runs, matched on whole tokens after lower-casing. */
const M = (list: string): string[][] => list.split("|").map((item) => item.trim().split(/\s+/));

const STOCK_STRONG = M(
  [
    // English and Hinglish
    "available|availability|avilable|in stock|instock|stock hai|stock hain|stock mein|stock me|hai kya|hain kya|kya hai|kya hain|milega|milegi|milenge|mil jayega|mil jaega|mil jayegi|milta hai|mil sakta hai|do you have|have you got|is there|are there|any stock",
    // Hindi
    "है क्या|हैं क्या|क्या है|उपलब्ध|स्टॉक में|मिलेगा|मिलेगी|मिल जाएगा|मिल जायेगा",
    // Kannada
    "ಇದೆಯಾ|ಇದೆಯೇ|ide ya|ideya|ideyaa|ide yaa|idyaa|ಸಿಗುತ್ತಾ|ಸಿಗುತ್ತದೆಯಾ|ಸಿಗುತ್ತದೆಯೇ|siguthaa|sigutta|siguthada|sigutthaa|sigtha|sigutaa",
    // Tamil
    "இருக்கா|இருக்கிறதா|இருக்குமா|கிடைக்குமா|irukka|irukkaa|irukkuma|irukkiratha|irukirathaa|kidaikkuma|kidaikuma|iruka",
    // Telugu
    "ఉన్నాయా|ఉందా|దొరుకుతుందా|unnaya|unnaaya|unda|undhaa|dorukutunda|dorukuthunda",
    // Malayalam
    "ഉണ്ടോ|കിട്ടുമോ|undo|undoo|kittumo|kittuma",
  ].join("|"),
);

/** Only a question with a '?' or a "kya": the same word is a plain statement otherwise. */
const STOCK_WEAK = M("hai|hain|है|हैं|ide|ಇದೆ|irukku|irukkum|இருக்கு|இருக்கும்|undi|ఉంది|undu|ഉണ്ട്|stock|स्टॉक|ಸ್ಟಾಕ್|ஸ்டாக்|స్టాక్|സ്റ്റോക്ക്");

/** Unambiguous how-much forms: multi-word phrases, native script and transliterations that are not everyday words. */
const PRICE_STRONG = M(
  [
    "kitne ka|kitne ki|kitne ke|kitne mein|kitne me|kitna|kitni|kitne|how much",
    "कितने का|कितने की|कितना|कितनी|कीमत|क़ीमत|दाम|भाव|रेट",
    "ಎಷ್ಟು|ಎಷ್ಟಕ್ಕೆ|ದರ|ಬೆಲೆ|eshtu|estu|yeshtu",
    "எவ்வளவு|விலை|எத்தனை ரூபாய்|evvalavu|evlo|evvalo|evalavu|vilai|ethana rupai|ethanai rupai|ethana rubai",
    "ఎంత|ధర|enta|entha",
    "എത്ര|വില|ethra|vila",
  ].join("|"),
);

/**
 * Latin single words that are also order words or names: rate wala atta, dam aloo, togari bele (dal),
 * Dara Singh, 2 cost cutter. A price question only with a '?', "kya", or a linking word (atta ka rate, price of atta).
 */
const PRICE_WEAK = M("rate|price|cost|dam|daam|bhav|bhaav|kimat|keemat|bele|dara|dhara");
/** These may also close a short "dove soap price" without a '?'. dam, bele and dara never do: they are dishes, dal and names. */
const PRICE_TRAILING = new Set(["rate", "price", "cost", "bhav", "bhaav", "kimat", "keemat", "daam"]);
const NAME_LIKE_PRICE = new Set(["bele", "dara", "dhara", "dam"]);
const PRICE_LINKERS = new Set(["ka", "ki", "ke", "of", "for", "kya", "what", "whats", "tell", "batao", "bata", "bataiye", "pata"]);

const BILL_WORDS = new Set([
  "bill", "total", "बिल", "टोटल", "ಬಿಲ್", "ಒಟ್ಟು", "பில்", "மொத்தம்", "బిల్", "మొత్తం", "ബിൽ", "മൊത്തം", "bil", "motham", "mottam", "ottu",
]);
const TOTAL_PHRASES = M("kitna hua|kitna hoga|kitna ho gaya|kitna ho gya|कितना हुआ|कितना होगा|कितना हो गया");

const ORDER_WORDS = new Set([
  "order", "orders", "ऑर्डर", "आर्डर", "ऑडर", "ಆರ್ಡರ್", "ஆர்டர்", "ఆర్డర్", "ഓർഡർ", "ഓര്‍ഡര്‍", "ഓർഡര്‍",
]);
const STATUS_LOCATORS = new Set([
  "kahan", "kahaan", "kaha", "kab", "status", "where", "when", "track", "kahan",
  "कहाँ", "कहां", "कब", "स्टेटस",
  "ellige", "elli", "yelli", "yaavaga", "ಎಲ್ಲಿ", "ಯಾವಾಗ", "ಸ್ಟೇಟಸ್",
  "engey", "enge", "engae", "eppo", "eppodhu", "எங்கே", "எங்க", "எப்போது", "ஸ்டேட்டஸ்",
  "ekkada", "eppudu", "ఎక్కడ", "ఎప్పుడు", "స్టేటస్",
  "evide", "eppol", "എവിടെ", "എപ്പോൾ", "സ്റ്റാറ്റസ്",
]);
/** "order ready?" is a status question only with a '?'. */
const STATUS_WEAK = new Set(["ready", "आया", "aaya", "aya", "aayega", "pahuncha"]);

const HOURS_STRONG = M(
  [
    "kab tak khula|kab tak khule|kab tak khulta|kab tak khulti|kab tak open|kab band|band kab|kab khulega|kab khulta|khula hai|khule hain|open till|open until|opening hours|opening time|closing time|closing hours|shop hours|store hours|working hours|timing|timings|hours|open hai|are you open|what time",
    "कब तक खुला|कब तक खुले|कब खुलेगा|कब बंद|खुला है|खुले हैं|टाइमिंग|टाइमिंग्स",
    "ತೆರೆದಿದೆ|ತೆರೆದಿರುತ್ತದೆ|ತೆರೆಯುತ್ತದೆ|ಟೈಮಿಂಗ್|ಯಾವಾಗ ತನಕ",
    "திறந்திருக்கும்|திறந்திருக்கிறதா|திறக்கும்|டைமிங்",
    "తెరిచి ఉంటుంది|తెరుస్తారు|టైమింగ్",
    "തുറന്നിരിക്കും|തുറക്കും|ടൈമിംഗ്",
  ].join("|"),
);
const SHOP_WORDS = new Set([
  "dukan", "dukaan", "shop", "store", "kadai", "kade", "angadi", "dukanam", "dukanu", "kada",
  "दुकान", "दूकान", "ದುಕಾನ್", "ಅಂಗಡಿ", "ಅಂಗಡಿಯ", "கடை", "கடையின்", "దుకాణం", "షాప్", "కడ", "കട", "കടയുടെ", "ದುಕಾನಿನ",
]);
const TIME_WORDS = new Set([
  "time", "timing", "timings", "hours", "samay", "samaya", "neram", "samayam", "sama",
  "समय", "टाइम", "ಸಮಯ", "ಟೈಮ್", "நேரம்", "సమయం", "టైమ్", "സമയം", "നേരം", "ടൈം",
]);

/**
 * Own-balance questions ("mera udhaar kitna hai", "my balance", "khata"). Strong words name the ledger itself;
 * weak ones are everyday words (baaki, kadan, appu) and count only with a how-much word or '?' plus "mine".
 * The text never picks whose balance it is: the answer always uses the signed-in customer.
 */
const UDHAAR_STRONG = new Set([
  "udhaar", "udhar", "udhari", "udhaari", "uddhar", "khata", "khaata", "khate", "balance", "ledger", "outstanding",
  "उधार", "उधारी", "खाता", "बैलेंस", "बकाया",
  "ಉದ್ದಾರ್", "ಉದ್ದಾರ", "ಉದ್ರಿ", "ಉದಾರಿ", "ಖಾತೆ", "ಬ್ಯಾಲೆನ್ಸ್", "ಬಾಕಿ",
  "கணக்கு", "பேலன்ஸ்", "பாக்கி",
  "ఖాతా", "బ్యాలెన్స్", "బాకీ",
  "കണക്ക്", "ബാലൻസ്", "ബാക്കി",
  "udri", "kanakku", "kanaku", "baaki", "baki", "baakki", "bakki", "pakki", "paakki",
]);
const UDHAAR_WEAK = new Set(["dues", "due", "kadan", "kadam", "appu", "கடன்", "అప్పు", "കടം", "dena", "देना", "देनां"]);
const SELF_WORDS = new Set([
  "mera", "meri", "mere", "my", "mine", "mujhe", "mujhpe", "mujh", "hamara", "hamari",
  "मेरा", "मेरी", "मेरे", "मुझे", "मुझ",
  "ನನ್ನ", "ನನಗೆ", "nanna", "nanage",
  "என்", "எனக்கு", "en", "enaku", "enakku",
  "నా", "నాకు", "naa", "naaku", "naku",
  "എന്റെ", "എനിക്ക്", "ente", "enikku",
]);
const SHOW_WORDS = new Set(["show", "tell", "check", "batao", "bata", "bataiye", "dikhao", "dikha", "pata", "dekho", "what", "whats"]);
const ORDER_ASK = new Set(["chahiye", "chaiye", "de", "do", "dedo", "dena", "milega", "milegi", "diya", "dijiye", "doge", "dogi"]);

const INTERROGATIVES = new Set([
  "kya", "kyun", "kyu", "kaise", "kaun", "kon", "kab", "kahan", "kitna", "kitne", "kitni", "what", "whats", "how", "when", "where", "which", "why", "who",
  "क्या", "ಏನು", "ಯಾವ", "என்ன", "ఏమి", "ఏంటి", "എന്ത്",
]);

const FILLER = new Set([
  "bhaiya", "bhai", "bhaisahab", "yaar", "ji", "please", "pls", "plz", "kindly", "sir", "madam", "uncle", "aunty", "anna", "akka", "chetta", "amma",
  "kya", "hai", "hain", "h", "ka", "ki", "ke", "ko", "me", "mein", "se", "is", "are", "the", "a", "an", "there", "any", "do", "you", "have", "got",
  "what", "whats", "much", "how", "of", "for", "my", "mera", "meri", "mere", "aap", "aapke", "yeh", "ye", "tell", "show", "batao", "bata", "bataiye",
  "dikhao", "can", "could", "stock", "available", "wala", "wali", "ek",
  "है", "हैं", "क्या", "का", "की", "के", "में", "को", "जी", "भैया", "भाई", "कृपया",
  "ದಯವಿಟ್ಟು", "ಅಣ್ಣ", "ಸರ್", "சார்", "அண்ணா", "தயவுசெய்து", "సార్", "అన్నా", "దయచేసి", "ചേട്ടാ", "ദയവായി", "സർ",
]);

/** Same container words as rule-parse: "pack of maggi" names maggi. */
const CONTAINER = new Set([
  "pack", "packs", "packet", "packets", "pkt", "pkts", "piece", "pieces", "pc", "pcs", "bottle", "bottles",
  "box", "boxes", "bag", "bags", "pouch", "pouches", "tin", "tins", "jar", "jars",
]);

const DOOSRA_NAAM =
  /(?:doosra|dusra|doosre|dusre|dusri|doosri)\s+(?:naam|name|nam)|(?:other|another|alternate|alternative)\s+name|दूसरा\s+नाम|दूसरे\s+नाम/i;

function tokenize(text: string): string[] {
  return toAsciiDigits(text)
    .toLowerCase()
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .replace(/['\u2018\u2019`]/g, "")
    .replace(/[?\uff1f]/g, " ? ")
    .replace(/[^\p{L}\p{N}\p{M}?]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

type Found = { start: number; length: number };

/** Longest marker that appears as a contiguous token run, earliest first. */
function findMarker(tokens: string[], markers: string[][]): Found | null {
  let best: Found | null = null;
  for (const marker of markers) {
    for (let start = 0; start + marker.length <= tokens.length; start += 1) {
      if (marker.every((word, offset) => tokens[start + offset] === word)) {
        if (!best || marker.length > best.length || (marker.length === best.length && start < best.start)) {
          best = { start, length: marker.length };
        }
        break;
      }
    }
  }
  return best;
}

function startsWithQty(tokens: string[]): boolean {
  const first = tokens[0];
  if (!first) return false;
  if (/^\d{1,3}$/.test(first)) return true;
  // "do you have maggi" is English, not the count 2.
  if (first === "do" && tokens[1] === "you") return false;
  return WORD_QTY[first] != null && tokens.length > 1;
}

function isCartEdit(text: string): boolean {
  return parseQtyEdit(text) !== null || parseRemoveTargets(text) !== null || hasCartEditIntent(text);
}

/** The words left after the marker, fillers and a leading count are removed. Native script stays as typed. */
function extractPhrase(tokens: string[], consumed: Set<number>): string | null {
  let words = tokens.filter((word, index) => !consumed.has(index) && word !== "?");
  // "pack of maggi" / "bottle of oil": the container belongs to the count, not the product.
  words = words.filter((word, index) => !(CONTAINER.has(word) && words[index + 1] === "of"));
  words = words.filter((word) => !FILLER.has(word));
  if (words.length > 1 && startsWithQty(words)) words = words.slice(1);
  const phrase = words.join(" ").trim();
  if (!phrase || !/\p{L}/u.test(phrase)) return null;
  return phrase.slice(0, 120);
}

function consume(found: Found | null, set: Set<number>): void {
  if (!found) return;
  for (let index = found.start; index < found.start + found.length; index += 1) set.add(index);
}

type Detected = { intent: QuestionIntent; strong: boolean; consumed: Set<number> };

/** True for an own-balance question. A product, quantity or cart edit next to the word makes it an order. */
function isUdhaarQuestion(tokens: string[], hasQ: boolean): boolean {
  if (tokens.some((token) => /^\d/.test(token))) return false;
  // "how much do I owe", "what do I owe the shop": English has no ledger word here, "owe" is the signal.
  if (tokens.includes("owe") && (tokens.includes("i") || tokens.includes("we")) && (hasQ || tokens.some((token) => INTERROGATIVES.has(token)))) return true;
  const strong = tokens.some((token) => UDHAAR_STRONG.has(token));
  const weak = tokens.some((token) => UDHAAR_WEAK.has(token));
  if (!strong && !weak) return false;
  if (findMarker(tokens, STOCK_STRONG)) return false;
  const howMuch = findMarker(tokens, PRICE_STRONG) !== null;
  const asks = hasQ || howMuch || tokens.some((token) => INTERROGATIVES.has(token) || SHOW_WORDS.has(token));
  const mine = tokens.some((token) => SELF_WORDS.has(token));
  // "dena hai" is a plain verb in "bhaiya ek dena": it needs a how-much word and "mine" or a question mark.
  if (!strong) return (howMuch || hasQ) && (mine || hasQ) && !tokens.some((token) => ORDER_ASK.has(token) && token !== "dena");
  if (tokens.some((token) => ORDER_ASK.has(token) && token !== "dena" && token !== "do")) return false;
  if (asks || mine) return true;
  // A bare "khata" / "my balance" / "udhaar balance" is a short lookup request.
  return tokens.length <= 2 && tokens.some((token) => ["khata", "khaata", "balance", "ledger", "खाता", "बैलेंस", "ಖಾತೆ", "ఖాతా", "kanakku", "கணக்கு", "കണക്ക്"].includes(token));
}

function detectIntent(tokens: string[], hasQ: boolean): Detected | null {
  const consumed = new Set<number>();
  if (isUdhaarQuestion(tokens, hasQ)) return { intent: "udhaar_balance", strong: true, consumed };
  const has = (set: Set<string>) => tokens.some((token) => set.has(token));
  const weakPriceOk = !startsWithQty(tokens) && (hasQ || tokens.some((token) => PRICE_LINKERS.has(token)) || (tokens.length > 1 && PRICE_TRAILING.has(tokens[tokens.length - 1]!)));
  let price = findMarker(tokens, PRICE_STRONG) ?? (weakPriceOk ? findMarker(tokens, PRICE_WEAK) : null);
  // "bele hai kya?" asks for dal: bele / dara / dam are product or name words, not how-much words, next to a stock marker.
  if (price && price.length === 1 && NAME_LIKE_PRICE.has(tokens[price.start]!) && findMarker(tokens, STOCK_STRONG)) price = null;

  // 1. Order status: an order word plus where / when / status.
  if (has(ORDER_WORDS)) {
    const locator = tokens.findIndex((token) => STATUS_LOCATORS.has(token));
    if (locator >= 0) {
      tokens.forEach((token, index) => {
        if (ORDER_WORDS.has(token) || STATUS_LOCATORS.has(token)) consumed.add(index);
      });
      return { intent: "order_status", strong: true, consumed };
    }
    if (hasQ && tokens.some((token) => STATUS_WEAK.has(token))) {
      return { intent: "order_status", strong: false, consumed };
    }
  }
  // "status?" alone.
  if (tokens.length <= 2 && tokens[0] && ["status", "स्टेटस"].includes(tokens[0])) {
    return { intent: "order_status", strong: true, consumed };
  }

  // 2. Bill total: a bill / total word with a how-much word, or "kitna hua".
  const totalPhrase = findMarker(tokens, TOTAL_PHRASES);
  if ((has(BILL_WORDS) && price) || totalPhrase) {
    consume(price, consumed);
    consume(totalPhrase, consumed);
    return { intent: "bill_total", strong: true, consumed };
  }

  // 3. Shop hours.
  if (!tokens.includes("delivery") && !tokens.includes("pickup")) {
    const hours = findMarker(tokens, HOURS_STRONG);
    if (hours) {
      consume(hours, consumed);
      return { intent: "shop_hours", strong: true, consumed };
    }
    if (has(SHOP_WORDS) && has(TIME_WORDS)) {
      return { intent: "shop_hours", strong: true, consumed };
    }
  }

  // 4. Price.
  if (price) {
    consume(price, consumed);
    return { intent: "price", strong: true, consumed };
  }

  // 5. Stock.
  const strong = findMarker(tokens, STOCK_STRONG);
  if (strong) {
    consume(strong, consumed);
    return { intent: "stock", strong: true, consumed };
  }
  const weak = findMarker(tokens, STOCK_WEAK);
  if (weak && (hasQ || tokens.includes("kya") || tokens.includes("क्या"))) {
    consume(weak, consumed);
    return { intent: "stock", strong: false, consumed };
  }
  return null;
}

function classify(text: string): QuestionVerdict {
  const trimmed = text.trim();
  if (!trimmed) return ORDER;
  // Never a question: payment claims, bare yes/no, close phrases, "x ka doosra naam" answers.
  if (
    isPaymentClaimText(trimmed) ||
    isBareAffirmative(trimmed) ||
    isBareNegation(trimmed) ||
    isFinishPhrase(trimmed) ||
    isDoneOrderingText(trimmed) ||
    DOOSRA_NAAM.test(trimmed)
  ) {
    return ORDER;
  }
  const tokens = tokenize(trimmed);
  if (tokens.length === 0) return ORDER;
  const hasQ = tokens.includes("?");
  const found = detectIntent(tokens, hasQ);

  if (found) {
    // A strong marker is a question even inside a list ("maggi aur dove hai kya"). Weak ones, and
    // anything that reads as a cart edit, stay orders.
    if (!found.strong && isCartEdit(trimmed)) return ORDER;
    if (found.intent === "udhaar_balance" && isCartEdit(trimmed)) return ORDER;
    if (found.intent === "stock" && startsWithQty(tokens)) return ORDER;
    if (found.intent === "stock" || found.intent === "price") {
      const phrase = extractPhrase(tokens, found.consumed);
      return phrase ? { verdict: "question", intent: found.intent, phrase } : MAYBE;
    }
    return { verdict: "question", intent: found.intent, phrase: null };
  }

  const interrogative = hasQ || tokens.some((token) => INTERROGATIVES.has(token));
  if (!interrogative) return ORDER;
  if (isCartEdit(trimmed)) return ORDER;
  // A bare '?' after something that reads like a plain list ("2 maggi?", "atta?") is still an order.
  if (parseListByRules(trimmed.replace(/[?？]/g, " ")).confident && !tokens.some((token) => INTERROGATIVES.has(token))) {
    return ORDER;
  }
  return MAYBE;
}

function fragments(text: string): string[] {
  return text
    .split(SPLIT)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Classify one customer message. For a message that joins several parts with aur / and / commas, 'question'
 * is returned only when every part is a question; a mix of order and question returns 'order' so the caller
 * can use splitMixed to take the question parts out of the order.
 */
export function detectQuestion(text: string): QuestionVerdict {
  const parts = fragments(text);
  if (parts.length <= 1) return classify(text);
  const results = parts.map(classify);
  const questions = results.filter((row) => row.verdict === "question");
  if (questions.length === parts.length) return questions[0]!;
  if (questions.length > 0) return ORDER;
  return classify(text).verdict === "maybe" ? MAYBE : ORDER;
}

/**
 * Cut on the same conjunctions as the rule parser, classify each fragment and separate the question
 * fragments from the order text. A 'maybe' fragment stays in the order text.
 */
export function splitMixed(text: string): { orderText: string; questions: MixedQuestion[] } {
  const orderParts: string[] = [];
  const questions: MixedQuestion[] = [];
  for (const part of fragments(text)) {
    const verdict = classify(part);
    if (verdict.verdict === "question") {
      questions.push({ intent: verdict.intent, phrase: verdict.phrase, fragment: part });
    } else {
      orderParts.push(part);
    }
  }
  return { orderText: orderParts.join(", "), questions };
}
