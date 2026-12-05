/**
 * Customer-facing reply templates, one table per language.
 * Product names are never translated: callers pass them in as-is.
 * Hinglish and Hindi strings are the original Counter copy, unchanged.
 */
import type { LanguageId } from "./languages";

export type TemplateLanguage = "en" | "hinglish" | "hi" | "kn" | "kanglish";

export type Templates = {
  needsName: string;
  askListEmpty: string;
  askListHints: (hints: string[]) => string;
  askQty: (phrase: string) => string;
  askRename: (phrase: string) => string;
  askWhich: (phrase: string, options: string[]) => string;
  unreadable: string;
  rejectedStockTail: string;
  total: string;
  confirmUpiNote: string;
  confirmCounterNote: string;
  paymentChoiceNote: string;
  itemFallback: string;
  softEmpty: string;
  softPrefix: (list: string) => string;
  softHold: (qty: string, name: string) => string;
  softPart: (fulfilled: string, name: string, asked: string) => string;
  anythingElse: string;
  lineHold: (qty: string, name: string, alts: string[]) => string;
  linePart: (qty: string, name: string, fulfilled: string, price: string, total: string) => string;
  lineAccept: (qty: string, name: string, price: string, total: string) => string;
  /** Appended after ask_anything_else. */
  addMore: string;
  /** Appended when the customer reopens a bill that is waiting for Counter / UPI. */
  billStillOpen: string;
  /** Appended when a payment-choice turn carried no new items. */
  payAddRemove: string;
  botConfirmingDone: string;
  botPayChoice: string;
  botCancelDone: (count: number) => string;
  botCancelNone: string;
};

const hinglish: Templates = {
  needsName: "Namaste! Order ke liye aapko kya naam se bulaun?",
  askListEmpty: "What would you like to order today? Type a list, send a voice note, or a photo of the chit.",
  askListHints: (hints) => `What would you like to order today? We have ${hints.join(", ")} — just say how many.`,
  askQty: (phrase) => `"${phrase}" kitne chahiye?`,
  askRename: (phrase) => `"${phrase}" ka doosra naam kya hai?`,
  askWhich: (phrase, options) => `"${phrase}" ke liye ${options.join(" ya ")}? Kaunsa chahiye?`,
  unreadable: "Dukaan yeh message padh nahi payi. Kripya phir se bhejein.",
  rejectedStockTail: "Catalogue mein mil gaya, lekin abhi stock mein nahi hai — order hold pe hai.",
  total: "Total",
  confirmUpiNote: "UPI draft ready (payment not collected yet):",
  confirmCounterNote: "Order counter pe hold hai — pay when you pick up.",
  paymentChoiceNote:
    'Counter pe doge ya UPI? Add/remove, qty change, OOS skip, ya "uske jagah …" substitute likh do.',
  itemFallback: "item",
  softEmpty: "Theek hai.",
  softPrefix: (list) => `Theek hai — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (out of stock)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (asked ${asked})`,
  anythingElse: "Aur kuch chahiye, ya bill banaun?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` Try ${alts.join(" / ")} instead — bolo "uske jagah …".` : "";
    return `${qty} ${name} matched, lekin out of stock hai.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `Aapne ${qty} ${name} maange, ${fulfilled} denge. ${price} each, line ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} ${price} each, line ${total}.`,
  addMore: "Add more items, or say “no / make the bill”.",
  billStillOpen: "Got it — bill is still open. Remove an item, change qty, skip OOS, or choose Counter / UPI.",
  payAddRemove: "Add/remove items, change qty, or reply Counter / UPI.",
  botConfirmingDone: "Aur kuch chahiye, ya bill banaun? Say no / done, or add more items.",
  botPayChoice: "Counter pe doge ya UPI? You can also add more items.",
  botCancelDone: (count) => `Theek hai — ${count} open order cancel ho gaya. Nayi list bhejo jab ready ho.`,
  botCancelNone: "Koi open order nahi tha. Shopping list bhejo jab ready ho.",
};

const hindi: Templates = {
  needsName: "नमस्ते! ऑर्डर के लिए आपको किस नाम से बुलाएँ?",
  askListEmpty: "आज क्या ऑर्डर करना चाहेंगे? सूची लिखिए, आवाज़ भेजिए, या चिट की फोटो लगाइए।",
  askListHints: (hints) => `आज क्या ऑर्डर करना चाहेंगे? जैसे ${hints.join(", ")} — मात्रा के साथ भेज दीजिए।`,
  askQty: (phrase) => `"${phrase}" कितने चाहिए?`,
  askRename: (phrase) => `"${phrase}" का दूसरा नाम क्या है?`,
  askWhich: (phrase, options) => `"${phrase}" के लिए ${options.join(" या ")}? कौन सा चाहिए?`,
  unreadable: "दुकान यह संदेश पढ़ नहीं पाई। कृपया फिर से भेजें।",
  rejectedStockTail: "कैटलॉग में मिल गया, लेकिन अभी स्टॉक में नहीं है — ऑर्डर होल्ड पर है।",
  total: "कुल",
  confirmUpiNote: "यह UPI लिंक भुगतान का वादा नहीं है:",
  confirmCounterNote: "ऑर्डर काउंटर पर रखा है।",
  paymentChoiceNote:
    "काउंटर पर देंगे या UPI? जोड़ें/हटाएँ, मात्रा बदलें, आउट-ऑफ़-स्टॉक छोड़ें, या “उसके जगह …” लिख दें।",
  itemFallback: "सामान",
  softEmpty: "ठीक है।",
  softPrefix: (list) => `ठीक है — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (स्टॉक में नहीं)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (माँगे ${asked})`,
  anythingElse: "और कुछ चाहिए, या बिल बनाऊँ?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` विकल्प: ${alts.join(" / ")} — “उसके जगह …” लिख सकते हैं।` : "";
    return `${qty} ${name} मैच हो गया, लेकिन स्टॉक में नहीं / out of stock है।${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `${qty} ${name} माँगे, ${fulfilled} मिलेंगे। ${price} प्रति, लाइन ${total}।`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} ${price} प्रति, लाइन ${total}।`,
  addMore: "और सामान जोड़ें, या “नहीं / बिल बनाओ” कहें।",
  billStillOpen: "ठीक है — बिल अभी खुला है। सामान हटाएँ, मात्रा बदलें, आउट-ऑफ़-स्टॉक छोड़ें, या काउंटर/UPI चुनें।",
  payAddRemove: "सामान जोड़ें/हटाएँ, मात्रा बदलें, या काउंटर/UPI बताएँ।",
  botConfirmingDone: "और कुछ चाहिए, या बिल बनाऊँ? “नहीं / हो गया” कहें, या और सामान जोड़ें।",
  botPayChoice: "काउंटर पर देंगे या UPI? आप और सामान भी जोड़ सकते हैं।",
  botCancelDone: (count) => `ठीक है — ${count} खुला ऑर्डर रद्द हो गया। तैयार होने पर नई सूची भेजिए।`,
  botCancelNone: "कोई खुला ऑर्डर नहीं था। तैयार होने पर सूची भेजिए।",
};

const english: Templates = {
  needsName: "Hi! What name should I use for your order?",
  askListEmpty: "What would you like to order today? Type a list, send a voice note, or a photo of the chit.",
  askListHints: (hints) => `What would you like to order today? We have ${hints.join(", ")}. Just say how many.`,
  askQty: (phrase) => `How many "${phrase}" would you like?`,
  askRename: (phrase) => `What else do you call "${phrase}"?`,
  askWhich: (phrase, options) => `For "${phrase}": ${options.join(" or ")}? Which one would you like?`,
  unreadable: "The shop could not read this message. Please send it again.",
  rejectedStockTail: "Found in the catalogue, but it is out of stock right now. Your order is on hold.",
  total: "Total",
  confirmUpiNote: "UPI draft ready (payment not collected yet):",
  confirmCounterNote: "Your order is held at the counter. Pay when you pick up.",
  paymentChoiceNote:
    'Pay at the counter or UPI? You can add or remove items, change qty, skip out-of-stock, or say "instead of …".',
  itemFallback: "item",
  softEmpty: "Okay.",
  softPrefix: (list) => `Okay — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (out of stock)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (asked ${asked})`,
  anythingElse: "Anything else, or shall I make the bill?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` Try ${alts.join(" / ")} instead. Say "instead of …".` : "";
    return `${qty} ${name} matched, but it is out of stock.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `You asked for ${qty} ${name}, we can give ${fulfilled}. ${price} each, line ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} ${price} each, line ${total}.`,
  addMore: "Add more items, or say “no / make the bill”.",
  billStillOpen: "Got it, the bill is still open. Remove an item, change qty, skip out-of-stock, or choose Counter / UPI.",
  payAddRemove: "Add or remove items, change qty, or reply Counter / UPI.",
  botConfirmingDone: "Anything else, or shall I make the bill? Say no / done, or add more items.",
  botPayChoice: "Pay at the counter or UPI? You can also add more items.",
  botCancelDone: (count) => `Okay, ${count} open order cancelled. Send a new list when you are ready.`,
  botCancelNone: "There was no open order. Send your list when you are ready.",
};

const kannada: Templates = {
  needsName: "ನಮಸ್ಕಾರ! ಆರ್ಡರ್‌ಗಾಗಿ ನಿಮ್ಮನ್ನು ಯಾವ ಹೆಸರಿನಿಂದ ಕರೆಯೋಣ?",
  askListEmpty: "ಇವತ್ತು ಏನು ಬೇಕು? ಪಟ್ಟಿ ಬರೆಯಿರಿ, ಧ್ವನಿ ಸಂದೇಶ ಕಳುಹಿಸಿ, ಅಥವಾ ಚೀಟಿಯ ಫೋಟೋ ಹಾಕಿ.",
  askListHints: (hints) => `ಇವತ್ತು ಏನು ಬೇಕು? ಉದಾಹರಣೆಗೆ ${hints.join(", ")} — ಎಷ್ಟು ಬೇಕು ಅಂತ ಹೇಳಿ.`,
  askQty: (phrase) => `"${phrase}" ಎಷ್ಟು ಬೇಕು?`,
  askRename: (phrase) => `"${phrase}" ಗೆ ಬೇರೆ ಹೆಸರು ಏನು?`,
  askWhich: (phrase, options) => `"${phrase}" ಗೆ ${options.join(" ಅಥವಾ ")}? ಯಾವುದು ಬೇಕು?`,
  unreadable: "ದುಕಾನ ಈ ಸಂದೇಶ ಓದಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಕಳುಹಿಸಿ.",
  rejectedStockTail: "ಕ್ಯಾಟಲಾಗ್‌ನಲ್ಲಿ ಸಿಕ್ಕಿತು, ಆದರೆ ಈಗ ಸ್ಟಾಕ್ ಇಲ್ಲ — ಆರ್ಡರ್ ಹೋಲ್ಡ್‌ನಲ್ಲಿದೆ.",
  total: "ಒಟ್ಟು",
  confirmUpiNote: "UPI ಡ್ರಾಫ್ಟ್ ಸಿದ್ಧ (ಹಣ ಇನ್ನೂ ಪಡೆದಿಲ್ಲ):",
  confirmCounterNote: "ಆರ್ಡರ್ ಕೌಂಟರ್‌ನಲ್ಲಿ ಹೋಲ್ಡ್ ಆಗಿದೆ. ತೆಗೆದುಕೊಳ್ಳುವಾಗ ಹಣ ಕೊಡಿ.",
  // The native Counter / UPI question is appended by fallbackBody for payment_choice.
  paymentChoiceNote: "ಸೇರಿಸಿ/ತೆಗೆಯಿರಿ, ಪ್ರಮಾಣ ಬದಲಿಸಿ, ಸ್ಟಾಕ್ ಇಲ್ಲದ್ದು ಬಿಡಿ, ಅಥವಾ “ಅದರ ಬದಲು …” ಅಂತ ಬರೆಯಿರಿ.",
  itemFallback: "ಸಾಮಾನು",
  softEmpty: "ಸರಿ.",
  softPrefix: (list) => `ಸರಿ — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (ಸ್ಟಾಕ್ ಇಲ್ಲ)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (ಕೇಳಿದ್ದು ${asked})`,
  anythingElse: "ಇನ್ನೇನಾದರೂ ಬೇಕಾ, ಅಥವಾ ಬಿಲ್ ಮಾಡಲಾ?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` ಬೇರೆ ಆಯ್ಕೆ: ${alts.join(" / ")} — “ಅದರ ಬದಲು …” ಅಂತ ಬರೆಯಿರಿ.` : "";
    return `${qty} ${name} ಸಿಕ್ಕಿತು, ಆದರೆ ಸ್ಟಾಕ್ ಇಲ್ಲ.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `ನೀವು ${qty} ${name} ಕೇಳಿದ್ದೀರಿ, ${fulfilled} ಕೊಡಬಹುದು. ಒಂದಕ್ಕೆ ${price}, ಲೈನ್ ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} ಒಂದಕ್ಕೆ ${price}, ಲೈನ್ ${total}.`,
  addMore: "ಇನ್ನೂ ಸಾಮಾನು ಬೇಕಾದರೆ ಹೇಳಿ, ಅಥವಾ “ಸಾಕು / ಬಿಲ್ ಮಾಡಿ” ಅನ್ನಿ.",
  billStillOpen: "ಸರಿ, ಬಿಲ್ ಇನ್ನೂ ತೆರೆದಿದೆ. ಸಾಮಾನು ತೆಗೆಯಿರಿ, ಪ್ರಮಾಣ ಬದಲಿಸಿ, ಅಥವಾ ಕೌಂಟರ್ / UPI ಆರಿಸಿ.",
  payAddRemove: "ಸಾಮಾನು ಸೇರಿಸಿ/ತೆಗೆಯಿರಿ, ಪ್ರಮಾಣ ಬದಲಿಸಿ, ಅಥವಾ ಕೌಂಟರ್ / UPI ಹೇಳಿ.",
  botConfirmingDone: "ಇನ್ನೇನಾದರೂ ಬೇಕಾ, ಅಥವಾ ಬಿಲ್ ಮಾಡಲಾ? “ಸಾಕು / ಬಿಲ್” ಅನ್ನಿ, ಅಥವಾ ಇನ್ನೂ ಸಾಮಾನು ಸೇರಿಸಿ.",
  botPayChoice: "ಕೌಂಟರ್‌ನಲ್ಲಿ ಕೊಡುವಿರಾ ಅಥವಾ UPI? ಇನ್ನೂ ಸಾಮಾನು ಸೇರಿಸಬಹುದು.",
  botCancelDone: (count) => `ಸರಿ — ${count} ಆರ್ಡರ್ ರದ್ದಾಯಿತು. ಸಿದ್ಧವಾದಾಗ ಹೊಸ ಪಟ್ಟಿ ಕಳುಹಿಸಿ.`,
  botCancelNone: "ಯಾವುದೇ ಆರ್ಡರ್ ತೆರೆದಿರಲಿಲ್ಲ. ಸಿದ್ಧವಾದಾಗ ಪಟ್ಟಿ ಕಳುಹಿಸಿ.",
};

const kanglish: Templates = {
  needsName: "Namaskara! Order ge nimmannu yaava hesru inda kareyali?",
  askListEmpty: "Indu enu beku? List type madi, voice note kalisi, athava chit photo haaki.",
  askListHints: (hints) => `Indu enu beku? Nam alli ${hints.join(", ")} ide. Eshtu beku antha heli.`,
  askQty: (phrase) => `"${phrase}" eshtu beku?`,
  askRename: (phrase) => `"${phrase}" ge nimma bere hesru enu? Nange heli.`,
  askWhich: (phrase, options) => `"${phrase}" ge ${options.join(" athava ")}? Yaavudu beku?`,
  unreadable: "Dukaan ee message oodakke agilla. Dayavittu matte kalisi.",
  rejectedStockTail: "Catalogue alli sikkide, aadre ega stock illa. Order hold alli ide, beku andre bere item heli.",
  total: "Total",
  confirmUpiNote: "UPI draft ready (hana innu togondilla, matte beku andre heli):",
  confirmCounterNote: "Order counter alli hold ide, togoloppaga pay madi. Matte beku andre heli.",
  // The native Counter / UPI question is appended by fallbackBody for payment_choice.
  paymentChoiceNote: 'Add/remove, qty change, stock illadiddu bidi, athava "adara badalu …" antha bareyiri.',
  itemFallback: "item",
  softEmpty: "Sari.",
  softPrefix: (list) => `Sari — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (stock illa)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (kelididdu ${asked})`,
  anythingElse: "Innu enadru beku, athava bill madana?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` Bere option: ${alts.join(" / ")} — "adara badalu …" antha bareyiri.` : "";
    return `${qty} ${name} sikkide, aadre stock illa.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `Neevu ${qty} ${name} kelidri, ${fulfilled} kodthivi. Ondakke ${price}, line ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} ondakke ${price}, line ${total}.`,
  addMore: "Innu beku andre heli, athava “saaku / bill madi” anni.",
  billStillOpen: "Sari, bill innu open ide. Item tegiri, qty badalisi, athava Counter / UPI aarisi.",
  payAddRemove: "Item add/remove madi, qty badalisi, athava Counter / UPI heli.",
  botConfirmingDone: "Innu enadru beku, athava bill madana? “Saaku / bill” anni, athava innu items serisi.",
  botPayChoice: "Counter alli kodthira athava UPI? Innu items kooda serisabahudu.",
  botCancelDone: (count) => `Sari — ${count} open order cancel aaytu. Ready aadaga hosa list kalisi.`,
  botCancelNone: "Yaavude open order irlilla. Ready aadaga list kalisi, beku andre heli.",
};

const TABLE: Record<TemplateLanguage, Templates> = {
  en: english,
  hinglish,
  hi: hindi,
  kn: kannada,
  kanglish,
};

export function isTemplateLanguage(language: LanguageId): language is TemplateLanguage {
  return language in TABLE;
}

/** Table for a language. Languages without their own copy get Hinglish. */
export function templatesFor(language: LanguageId): Templates {
  return isTemplateLanguage(language) ? TABLE[language] : hinglish;
}
