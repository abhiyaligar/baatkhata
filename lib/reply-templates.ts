/**
 * Customer-facing reply templates, one table per language.
 * Product names are never translated: callers pass them in as-is.
 * Every table stays in one language. English-origin loanwords the shop already uses (bill, counter, UPI, qty,
 * stock, item, list, total, line, pack, order) are fine in any table; whole English phrases are not.
 * The bill line is "qty name × unit price = line total" in every language so it reads the same everywhere.
 */
import type { LanguageId } from "./languages";

export type TemplateLanguage = "en" | "hinglish" | "hi" | "kn" | "kanglish" | "ta" | "tanglish" | "te" | "telgish" | "ml" | "malayalish";

/** Order state as a customer sees it. open = still being built, bill = waiting for Counter / UPI. */
export type QuestionOrderStatus = "open" | "bill" | "held" | "upi" | "confirmed" | "paid" | "rejected" | "cancelled";

export type Templates = {
  needsName: string;
  askListEmpty: string;
  askListHints: (hints: string[]) => string;
  askQty: (phrase: string) => string;
  askRename: (phrase: string) => string;
  askWhich: (phrase: string, options: string[]) => string;
  /** Single suggested product: a yes/no question, not a which-one question. */
  askConfirm: (phrase: string, option: string) => string;
  unreadable: string;
  /** The customer said the photo read was wrong and there is no saved photo to read again: ask what is wrong. */
  recheckAsk: string;
  /** The photo was read again and still gave nothing readable: never guess items, ask for a straight photo or a typed list. */
  recheckUnclear: string;
  recheckRebuilt: string;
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
  /** Appended when a finish phrase dropped a still-unresolved line. */
  skippedLine: (phrase: string) => string;
  /** Reply to a bare "yes" at the anything-else prompt: asks which item, adds nothing. */
  askWhatElse: string;
  /** Appended when the customer reopens a bill that is waiting for Counter / UPI. */
  billStillOpen: string;
  /** Appended when a payment-choice turn carried no new items. */
  payAddRemove: string;
  /** Reply when the customer says they paid but the bill is held for counter payment. */
  paymentHeld: string;
  /** Reply when the customer says they paid a UPI draft: the shop confirms it, never the chat. */
  paymentUpiPending: string;
  /** Reply when the customer says they paid but there is no held or UPI bill to attach it to. */
  paymentNoBill: string;
  botConfirmingDone: string;
  botPayChoice: string;
  botCancelDone: (count: number) => string;
  botCancelNone: string;
  /** Customer Telegram bot account commands (/new, /login, /logout). Phone numbers are always masked. */
  tgShareButton: string;
  tgAskPhone: string;
  tgContactForeign: string;
  tgContactBad: string;
  tgPhoneLinked: (name: string, masked: string) => string;
  tgPhoneSaved: (masked: string) => string;
  tgAlreadyIn: string;
  tgBusy: string;
  tgPrivateOnly: string;
  tgLogoutDone: string;
  tgNotLoggedIn: string;
  tgNewDone: string;
  tgNewOpen: string;
  tgHelp: string;
  /** Counter read-only questions: facts come from code, this copy is fixed. qty and price are preformatted. */
  qStockIn: (name: string, qty: string, price: string) => string;
  qStockOut: (name: string, subs: string[]) => string;
  qNotFound: (phrase: string) => string;
  qPrice: (name: string, price: string, unit?: string) => string;
  /** Heading plus one preformatted row per product. */
  qOptions: (kind: "stock" | "price", rows: string[]) => string;
  qOfferAdd: string;
  qOrderStatus: (status: QuestionOrderStatus, total: string) => string;
  qNoOrder: string;
  qHours: (hours: string) => string;
  qHoursUnknown: string;
  /** Customer's own udhaar balance (read-only). NEEDS NATIVE-SPEAKER REVIEW for non-English copy. */
  qUdhaar: (amount: string) => string;
  qUdhaarClear: string;
  qUdhaarLogin: string;
  /** Header for the last few ledger lines, then the pay link or the shop-will-share line. */
  qUdhaarRecent: string;
  qUdhaarPay: (link: string) => string;
  qUdhaarPayLater: string;
  /** Reply to "I paid my udhaar": the owner is told and confirms. The balance is not changed. */
  qUdhaarPaid: (amount: string | null) => string;
  /** Bot message after the customer saves pickup or delivery. NEEDS NATIVE-SPEAKER REVIEW for non-English copy. */
  fulfilPickup: string;
  fulfilDelivery: (address: string) => string;
};

const hinglish: Templates = {
  needsName: "Namaste! Order ke liye aapko kya naam se bulaun?",
  askListEmpty: "Aaj kya order karna hai? List type karo, voice note bhejo, ya chit ki photo bhejo.",
  askListHints: (hints) => `Aaj kya order karna hai? Hamare paas ${hints.join(", ")} hai. Kitna chahiye, bata do.`,
  askQty: (phrase) => `"${phrase}" kitne chahiye?`,
  askRename: (phrase) => `"${phrase}" ka doosra naam kya hai?`,
  askWhich: (phrase, options) => `"${phrase}" ke liye ${options.join(" ya ")}? Kaunsa chahiye?`,
  askConfirm: (phrase, option) => `"${phrase}" ke liye ${option}? Yehi chahiye?`,
  unreadable: "Dukaan yeh message padh nahi payi. Kripya phir se bhejein.",
  recheckAsk: "Kaunsa item galat hai? Item aur kitna chahiye bata do, ya photo seedhi pakad ke phir se bhejo.",
  recheckUnclear: "Photo saaf padh nahi payi. Photo seedhi pakad ke phir se bhejo, ya list type kar do.",
  recheckRebuilt: "Cart photo se dobara bana diya. Photo ke baad jo item jode ya badle, woh dobara bata do.",
  rejectedStockTail: "Catalogue mein mil gaya, lekin abhi stock mein nahi hai — order hold pe hai.",
  total: "Total",
  confirmUpiNote: "UPI draft ready hai (paisa abhi liya nahi):",
  confirmCounterNote: "Order cash on delivery pe hold hai. Delivery ya pickup ke time pay kar dena.",
  paymentChoiceNote: 'Cash on delivery ya UPI? Item add/remove, qty badalna, ya "uske jagah …" likh do.',
  itemFallback: "item",
  softEmpty: "Theek hai.",
  softPrefix: (list) => `Theek hai — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (stock mein nahi)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (maange ${asked})`,
  anythingElse: "Aur kuch chahiye, ya bill banaun?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` Iske badle ${alts.join(" / ")} le sakte ho, bolo "uske jagah …".` : "";
    return `${qty} ${name} mil gaya, lekin stock mein nahi hai.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `Aapne ${qty} ${name} maange, ${fulfilled} denge: ${fulfilled} × ${price} = ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}.`,
  addMore: "Aur items chahiye to batao, ya “nahi / bill banao” bolo.",
  skippedLine: (phrase) => `Note: ${phrase} add nahi hua. Chahiye to dobara bolo.`,
  askWhatElse: "Theek hai, aur kya chahiye? Item aur kitna batao, ya “nahi / bill banao” bolo.",
  billStillOpen: "Theek hai, bill abhi open hai. Item hatao, qty badlo, ya Cash on delivery / UPI chuno.",
  payAddRemove: "Item add/remove karo, qty badlo, ya Cash on delivery / UPI bolo.",
  // NEEDS NATIVE-SPEAKER REVIEW: payment-claim copy below was drafted without a native-speaker check.
  paymentHeld: "Aapka bill cash on delivery pe hold hai. Payment delivery ya pickup ke time hota hai, yahan kuch pay karne ki zaroorat nahi.",
  paymentUpiPending: "Shukriya. Dukaan aapka UPI payment confirm karke bill paid mark karegi.",
  paymentNoBill: "Abhi koi open bill nahi hai. Ready hone pe nayi list bhejo.",
  botConfirmingDone: "Aur kuch chahiye, ya bill banaun? “Nahi / ho gaya” bolo, ya aur items add karo.",
  botPayChoice: "Cash on delivery ya UPI? Aur items bhi add kar sakte ho.",
  botCancelDone: (count) => `Theek hai — ${count} open order cancel ho gaya. Nayi list bhejo jab ready ho.`,
  botCancelNone: "Koi open order nahi tha. Shopping list bhejo jab ready ho.",
  tgShareButton: "Mera phone number share karo",
  tgAskPhone: "Login ke liye neeche button dabakar apna phone number share karo. Sirf apna number chalega.",
  tgContactForeign: "Ye number aapka apna nahi hai. Neeche wale button se apna hi number share karo.",
  tgContactBad: "Ye number padh nahi paya. /login bhejkar dobara koshish karo.",
  tgPhoneLinked: (name, masked) => `Login ho gaya, ${name}. Number ${masked} se juda. Ab is chat ke orders aapke account mein jayenge.`,
  tgPhoneSaved: (masked) => `Number ${masked} save ho gaya. Is number se pehle ka account mila nahi, to is chat ke orders isi number ke saath jayenge.`,
  tgAlreadyIn: "Aap pehle se login ho. Hatana ho to /logout bhejo.",
  tgBusy: "Aapka ek order abhi open hai. Pehle use poora karo ya /cancel bhejo, phir dobara koshish karo.",
  tgPrivateOnly: "Login sirf private chat mein hota hai. Bot ke saath alag se chat kholkar /login bhejo.",
  tgLogoutDone: "Logout ho gaya. Order karna ab bhi chalega, bas account se juda nahi rahega.",
  tgNotLoggedIn: "Abhi koi login nahi hai. Order karna chalega, aur account se judne ke liye /login bhejo.",
  tgNewDone: "Nayi baatcheet shuru ho gayi. Shopping list bhejo.",
  tgNewOpen: "Nayi baatcheet shuru ho gayi. Aapka pichhla order abhi open hai, use hatane ke liye /cancel bhejo.",
  tgHelp: "BaatKhata Counter ready hai. Shopping list bhejo, jaise Maggi 2 ya doodh 1L.\n\n/new nayi baatcheet\n/login phone number se judo\n/logout account hatao\n/language bhasha badlo, jaise /language kannada\n/cancel open order hatao\n/help ye message",
  qStockIn: (name, qty, price) => `${name} hai, stock mein ${qty} hai, ${price}.`,
  qStockOut: (name, subs) => `${name} abhi stock mein nahi hai.${subs.length > 0 ? ` Iske badle ${subs.join(" / ")} le sakte ho.` : ""}`,
  qNotFound: (phrase) => `"${phrase}" hamari list mein nahi mila.`,
  qPrice: (name, price, unit) => `${name} ka rate ${price}${unit ? ` / ${unit}` : ""} hai.`,
  qOptions: (kind, rows) => `${kind === "stock" ? "Ye mil rahe hain:" : "Ye rate hain:"}\n${rows.join("\n")}`,
  qOfferAdd: "Order mein add karun?",
  qOrderStatus: (status, total) =>
    ({
      open: `Aapka order abhi open hai, bill nahi bana. Ab tak ${total}.`,
      bill: `Aapka ${total} ka bill ready hai. Cash on delivery ya UPI chuno.`,
      held: `Aapka ${total} ka order cash on delivery pe hold hai. Delivery ya pickup ke time pay karna.`,
      upi: `Aapka ${total} ka UPI draft ready hai. Paisa aane ke baad dukaan confirm karegi.`,
      confirmed: `Dukaan ne aapka ${total} ka order confirm kar diya hai.`,
      paid: `Aapka ${total} ka order paid hai. Shukriya.`,
      rejected: `Aapka order accept nahi ho paya. Dukaan se baat kar lo.`,
      cancelled: `Aapka ${total} ka order cancel ho gaya hai.`,
    })[status],
  qNoOrder: "Abhi aapka koi order nahi dikh raha. List bhejo, order shuru kar dete hain.",
  qHours: (hours) => `Dukaan ka time: ${hours}.`,
  qHoursUnknown: "Dukaan ne abhi timing nahi batayi. Counter pe puchh lo.",
  qUdhaar: (amount) => `Aapka udhaar abhi ${amount} baaki hai.`,
  qUdhaarClear: "Aapka koi udhaar baaki nahi hai.",
  qUdhaarLogin: "Udhaar dekhne ke liye pehle login karo.",
  qUdhaarRecent: "Haal ke entries (+ udhaar, - payment):",
  qUdhaarPay: (link) => `Is link se UPI se pay karo: ${link}`,
  qUdhaarPayLater: "Dukaan aapko payment details bhej degi.",
  qUdhaarPaid: (amount) => (amount ? `Maine dukaan ko bata diya hai. Dukaan payment confirm karegi, tab tak aapka baaki badlega nahi. (${amount})` : "Maine dukaan ko bata diya hai. Dukaan payment confirm karegi, tab tak aapka baaki badlega nahi."),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "Shop se pickup note kar liya.",
  fulfilDelivery: (address) => `${address} par delivery note kar li.`,
};

const hindi: Templates = {
  needsName: "नमस्ते! ऑर्डर के लिए आपको किस नाम से बुलाएँ?",
  askListEmpty: "आज क्या ऑर्डर करना चाहेंगे? सूची लिखिए, आवाज़ भेजिए, या चिट की फोटो लगाइए।",
  askListHints: (hints) => `आज क्या ऑर्डर करना चाहेंगे? जैसे ${hints.join(", ")} — मात्रा के साथ भेज दीजिए।`,
  askQty: (phrase) => `"${phrase}" कितने चाहिए?`,
  askRename: (phrase) => `"${phrase}" का दूसरा नाम क्या है?`,
  askWhich: (phrase, options) => `"${phrase}" के लिए ${options.join(" या ")}? कौन सा चाहिए?`,
  askConfirm: (phrase, option) => `"${phrase}" के लिए ${option}? क्या यही चाहिए?`,
  unreadable: "दुकान यह संदेश पढ़ नहीं पाई। कृपया फिर से भेजें।",
  recheckAsk: "कौन सा सामान गलत है? सामान और मात्रा बताइए, या फोटो सीधी पकड़कर फिर से भेजिए।",
  recheckUnclear: "फोटो साफ़ पढ़ नहीं पाई। फोटो सीधी पकड़कर फिर से भेजिए, या सूची लिख दीजिए।",
  recheckRebuilt: "कार्ट फोटो से दोबारा बनाया गया है। फोटो के बाद जो सामान जोड़ा या बदला था, वह फिर से बताइए।",
  rejectedStockTail: "कैटलॉग में मिल गया, लेकिन अभी स्टॉक में नहीं है — ऑर्डर होल्ड पर है।",
  total: "कुल",
  confirmUpiNote: "यह UPI लिंक भुगतान का वादा नहीं है:",
  confirmCounterNote: "ऑर्डर कैश ऑन डिलीवरी पर रखा है।",
  paymentChoiceNote: "कैश ऑन डिलीवरी या UPI? जोड़ें/हटाएँ, मात्रा बदलें, आउट-ऑफ़-स्टॉक छोड़ें, या “उसके जगह …” लिख दें।",
  itemFallback: "सामान",
  softEmpty: "ठीक है।",
  softPrefix: (list) => `ठीक है — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (स्टॉक में नहीं)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (माँगे ${asked})`,
  anythingElse: "और कुछ चाहिए, या बिल बनाऊँ?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` विकल्प: ${alts.join(" / ")} — “उसके जगह …” लिख सकते हैं।` : "";
    return `${qty} ${name} मिल गया, लेकिन स्टॉक में नहीं है।${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `${qty} ${name} माँगे, ${fulfilled} मिलेंगे: ${fulfilled} × ${price} = ${total}।`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}।`,
  addMore: "और सामान जोड़ें, या “नहीं / बिल बनाओ” कहें।",
  skippedLine: (phrase) => `नोट: ${phrase} जोड़ा नहीं गया। चाहिए तो फिर से बताइए।`,
  askWhatElse: "ठीक है, और क्या चाहिए? सामान और मात्रा बताइए, या “नहीं / बिल बनाओ” कहें।",
  billStillOpen: "ठीक है — बिल अभी खुला है। सामान हटाएँ, मात्रा बदलें, आउट-ऑफ़-स्टॉक छोड़ें, या कैश ऑन डिलीवरी/UPI चुनें।",
  payAddRemove: "सामान जोड़ें/हटाएँ, मात्रा बदलें, या कैश ऑन डिलीवरी/UPI बताएँ।",
  // NEEDS NATIVE-SPEAKER REVIEW: payment-claim copy below was drafted without a native-speaker check.
  paymentHeld: "आपका बिल कैश ऑन डिलीवरी पर होल्ड है। भुगतान डिलीवरी या पिकअप के समय लिया जाता है, यहाँ कुछ देने की ज़रूरत नहीं।",
  paymentUpiPending: "धन्यवाद। दुकान आपका UPI भुगतान जाँचकर बिल को चुकता दिखाएगी।",
  paymentNoBill: "अभी कोई खुला बिल नहीं है। तैयार होने पर नई सूची भेजिए।",
  botConfirmingDone: "और कुछ चाहिए, या बिल बनाऊँ? “नहीं / हो गया” कहें, या और सामान जोड़ें।",
  botPayChoice: "कैश ऑन डिलीवरी या UPI? आप और सामान भी जोड़ सकते हैं।",
  botCancelDone: (count) => `ठीक है — ${count} खुला ऑर्डर रद्द हो गया। तैयार होने पर नई सूची भेजिए।`,
  botCancelNone: "कोई खुला ऑर्डर नहीं था। तैयार होने पर सूची भेजिए।",
  tgShareButton: "मेरा फोन नंबर शेयर करें",
  tgAskPhone: "लॉगिन के लिए नीचे का बटन दबाकर अपना फोन नंबर शेयर कीजिए। सिर्फ आपका अपना नंबर चलेगा।",
  tgContactForeign: "यह नंबर आपका अपना नहीं है। नीचे के बटन से अपना ही नंबर शेयर कीजिए।",
  tgContactBad: "यह नंबर पढ़ा नहीं गया। /login से फिर कोशिश कीजिए।",
  tgPhoneLinked: (name, masked) => `लॉगिन हो गया, ${name}। नंबर ${masked} से जुड़ गया। अब इस चैट के ऑर्डर आपके अकाउंट में जाएंगे।`,
  tgPhoneSaved: (masked) => `नंबर ${masked} सेव हो गया। इस नंबर का पुराना अकाउंट नहीं मिला, इसलिए इस चैट के ऑर्डर इसी नंबर के साथ जाएंगे।`,
  tgAlreadyIn: "आप पहले से लॉगिन हैं। हटना हो तो /logout भेजिए।",
  tgBusy: "आपका एक ऑर्डर अभी खुला है। पहले उसे पूरा कीजिए या /cancel भेजिए, फिर दोबारा कोशिश कीजिए।",
  tgPrivateOnly: "लॉगिन सिर्फ निजी चैट में होता है। बॉट के साथ अलग चैट खोलकर /login भेजिए।",
  tgLogoutDone: "लॉगआउट हो गया। ऑर्डर करना अब भी चलेगा, बस अकाउंट से जुड़ा नहीं रहेगा।",
  tgNotLoggedIn: "अभी कोई लॉगिन नहीं है। ऑर्डर करना चलेगा, और अकाउंट से जुड़ने के लिए /login भेजिए।",
  tgNewDone: "नई बातचीत शुरू हो गई। अपनी सूची भेजिए।",
  tgNewOpen: "नई बातचीत शुरू हो गई। आपका पिछला ऑर्डर अभी खुला है, उसे हटाने के लिए /cancel भेजिए।",
  tgHelp: "BaatKhata काउंटर तैयार है। अपनी सूची भेजिए, जैसे Maggi 2 या दूध 1L।\n\n/new नई बातचीत\n/login फोन नंबर से जुड़ें\n/logout अकाउंट हटाएं\n/language भाषा बदलें, जैसे /language kannada\n/cancel खुला ऑर्डर हटाएं\n/help यह संदेश",
  qStockIn: (name, qty, price) => `${name} है, ${qty} उपलब्ध, ${price}।`,
  qStockOut: (name, subs) => `${name} अभी स्टॉक में नहीं है।${subs.length > 0 ? ` इसके बदले ${subs.join(" / ")} ले सकते हैं।` : ""}`,
  qNotFound: (phrase) => `"${phrase}" हमारी सूची में नहीं मिला।`,
  qPrice: (name, price, unit) => `${name} का दाम ${price}${unit ? ` / ${unit}` : ""} है।`,
  qOptions: (kind, rows) => `${kind === "stock" ? "ये उपलब्ध हैं:" : "ये दाम हैं:"}\n${rows.join("\n")}`,
  qOfferAdd: "ऑर्डर में जोड़ दूँ?",
  qOrderStatus: (status, total) =>
    ({
      open: `आपका ऑर्डर अभी खुला है, बिल नहीं बना। अब तक ${total}।`,
      bill: `आपका ${total} का बिल तैयार है। कैश ऑन डिलीवरी या UPI चुनिए।`,
      held: `आपका ${total} का ऑर्डर कैश ऑन डिलीवरी पर होल्ड है। डिलीवरी या पिकअप के समय भुगतान कीजिए।`,
      upi: `आपका ${total} का UPI ड्राफ्ट तैयार है। पैसे आने के बाद दुकान पुष्टि करेगी।`,
      confirmed: `दुकान ने आपका ${total} का ऑर्डर पक्का कर दिया है।`,
      paid: `आपका ${total} का ऑर्डर चुकता है। धन्यवाद।`,
      rejected: `आपका ऑर्डर स्वीकार नहीं हो पाया। दुकान से बात कर लीजिए।`,
      cancelled: `आपका ${total} का ऑर्डर रद्द हो गया है।`,
    })[status],
  qNoOrder: "अभी आपका कोई ऑर्डर नहीं दिख रहा। सूची भेजिए, ऑर्डर शुरू करते हैं।",
  qHours: (hours) => `दुकान का समय: ${hours}।`,
  qHoursUnknown: "दुकान ने अभी समय नहीं बताया। काउंटर पर पूछ लीजिए।",
  qUdhaar: (amount) => `आपका उधार अभी ${amount} बाकी है।`,
  qUdhaarClear: "आपका कोई उधार बाकी नहीं है।",
  qUdhaarLogin: "उधार देखने के लिए पहले लॉगिन कीजिए।",
  qUdhaarRecent: "हाल की एंट्री (+ उधार, - भुगतान):",
  qUdhaarPay: (link) => `UPI से भुगतान के लिए यह लिंक खोलिए: ${link}`,
  qUdhaarPayLater: "दुकान आपको भुगतान की जानकारी भेज देगी।",
  qUdhaarPaid: (amount) => (amount ? `मैंने दुकान को बता दिया है। दुकान भुगतान की पुष्टि करेगी, तब तक आपका बाकी नहीं बदलेगा। (${amount})` : "मैंने दुकान को बता दिया है। दुकान भुगतान की पुष्टि करेगी, तब तक आपका बाकी नहीं बदलेगा।"),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "दुकान से पिकअप नोट कर लिया गया है।",
  fulfilDelivery: (address) => `${address} पर डिलीवरी नोट कर ली गई है।`,
};

const english: Templates = {
  needsName: "Hi! What name should I use for your order?",
  askListEmpty: "What would you like to order today? Type a list, send a voice note, or a photo of the chit.",
  askListHints: (hints) => `What would you like to order today? We have ${hints.join(", ")}. Just say how many.`,
  askQty: (phrase) => `How many "${phrase}" would you like?`,
  askRename: (phrase) => `What else do you call "${phrase}"?`,
  askWhich: (phrase, options) => `For "${phrase}": ${options.join(" or ")}? Which one would you like?`,
  askConfirm: (phrase, option) => `For "${phrase}": did you mean ${option}?`,
  unreadable: "The shop could not read this message. Please send it again.",
  recheckAsk: "Which item looks wrong? Tell me the item and how many, or send the photo again held straight.",
  recheckUnclear: "I could not read the photo clearly. Please send it again held straight, or type the list.",
  recheckRebuilt: "I rebuilt the cart from the photo. Please tell me again anything you added or changed after sending it.",
  rejectedStockTail: "Found in the catalogue, but it is out of stock right now. Your order is on hold.",
  total: "Total",
  confirmUpiNote: "UPI draft ready (payment not collected yet):",
  confirmCounterNote: "Your order is held as cash on delivery. Pay when it is delivered or picked up.",
  paymentChoiceNote: 'Cash on delivery or UPI? You can add or remove items, change qty, skip out-of-stock, or say "instead of …".',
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
    `You asked for ${qty} ${name}, we can give ${fulfilled}: ${fulfilled} × ${price} = ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}.`,
  addMore: "Add more items, or say “no / make the bill”.",
  skippedLine: (phrase) => `Noted: ${phrase} was not added. Say it again if you still want it.`,
  askWhatElse: "Okay, what else would you like? Tell me the item and how many, or say “no / make the bill”.",
  billStillOpen: "Got it, the bill is still open. Remove an item, change qty, skip out-of-stock, or choose Cash on delivery / UPI.",
  payAddRemove: "Add or remove items, change qty, or reply Cash on delivery / UPI.",
  paymentHeld: "Your bill is held as cash on delivery. Payment is taken when it is delivered or picked up, so nothing needs to be paid here.",
  paymentUpiPending: "Thanks. The shop will confirm your UPI payment and mark the bill paid.",
  paymentNoBill: "There is no open bill to pay right now. Send a new list when you are ready.",
  botConfirmingDone: "Anything else, or shall I make the bill? Say no / done, or add more items.",
  botPayChoice: "Cash on delivery or UPI? You can also add more items.",
  botCancelDone: (count) => `Okay, ${count} open order cancelled. Send a new list when you are ready.`,
  botCancelNone: "There was no open order. Send your list when you are ready.",
  tgShareButton: "Share my phone number",
  tgAskPhone: "Tap the button below to share your phone number and log in. Only your own number works.",
  tgContactForeign: "That number is not yours. Use the button below to share your own number.",
  tgContactBad: "Could not read that number. Send /login to try again.",
  tgPhoneLinked: (name, masked) => `You are logged in, ${name}. Linked with ${masked}. Orders from this chat now go to your account.`,
  tgPhoneSaved: (masked) => `Saved ${masked}. No earlier account used this number, so orders from this chat will carry it.`,
  tgAlreadyIn: "You are already logged in. Send /logout to sign out.",
  tgBusy: "You have an order that is still open. Finish it or send /cancel first, then try again.",
  tgPrivateOnly: "Login only works in a private chat. Open a direct chat with the bot and send /login there.",
  tgLogoutDone: "You are logged out. You can still order here, it just will not be tied to an account.",
  tgNotLoggedIn: "Nobody is logged in here. Ordering still works, and /login connects an account.",
  tgNewDone: "Fresh conversation started. Send your list.",
  tgNewOpen: "Fresh conversation started. Your earlier order is still open, send /cancel to drop it.",
  tgHelp: "BaatKhata Counter is ready. Send your shopping list, like Maggi 2 or milk 1L.\n\n/new start a fresh conversation\n/login log in by sharing your phone number\n/logout log out of this chat\n/language change chat language, like /language kannada\n/cancel drop the open order\n/help this message",
  qStockIn: (name, qty, price) => `${name} is in stock (${qty} available), ${price}.`,
  qStockOut: (name, subs) => `${name} is out of stock right now.${subs.length > 0 ? ` You could try ${subs.join(" / ")}.` : ""}`,
  qNotFound: (phrase) => `I could not find "${phrase}" in this shop's list.`,
  qPrice: (name, price, unit) => `${name} is ${price}${unit ? ` / ${unit}` : ""}.`,
  qOptions: (kind, rows) => `${kind === "stock" ? "These are available:" : "These are the prices:"}\n${rows.join("\n")}`,
  qOfferAdd: "Add it to your order?",
  qOrderStatus: (status, total) =>
    ({
      open: `Your order is still open and not billed yet. So far ${total}.`,
      bill: `Your bill of ${total} is ready. Choose Cash on delivery or UPI.`,
      held: `Your order of ${total} is held as cash on delivery. Pay when it is delivered or picked up.`,
      upi: `Your UPI draft of ${total} is ready. The shop confirms it once the payment arrives.`,
      confirmed: `The shop has confirmed your order of ${total}.`,
      paid: `Your order of ${total} is paid. Thank you.`,
      rejected: `Your order could not be accepted. Please check with the shop.`,
      cancelled: `Your order of ${total} was cancelled.`,
    })[status],
  qNoOrder: "I do not see an order of yours yet. Send your list to start one.",
  qHours: (hours) => `The shop hours: ${hours}.`,
  qHoursUnknown: "The shop has not shared its hours yet. Please ask at the counter.",
  qUdhaar: (amount) => `Your udhaar balance is ${amount}.`,
  qUdhaarClear: "You have no udhaar due.",
  qUdhaarLogin: "Please log in to see your udhaar balance.",
  qUdhaarRecent: "Recent entries (+ credit, - payment):",
  qUdhaarPay: (link) => `Pay by UPI with this link: ${link}`,
  qUdhaarPayLater: "The shop will share payment details with you.",
  qUdhaarPaid: (amount) => (amount ? `I have told the shop. The shop will confirm your payment, and your balance stays the same until then. (${amount})` : "I have told the shop. The shop will confirm your payment, and your balance stays the same until then."),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "Pickup at the shop noted.",
  fulfilDelivery: (address) => `Delivery to ${address} noted.`,
};

const kannada: Templates = {
  needsName: "ನಮಸ್ಕಾರ! ಆರ್ಡರ್‌ಗಾಗಿ ನಿಮ್ಮನ್ನು ಯಾವ ಹೆಸರಿನಿಂದ ಕರೆಯೋಣ?",
  askListEmpty: "ಇವತ್ತು ಏನು ಬೇಕು? ಪಟ್ಟಿ ಬರೆಯಿರಿ, ಧ್ವನಿ ಸಂದೇಶ ಕಳುಹಿಸಿ, ಅಥವಾ ಚೀಟಿಯ ಫೋಟೋ ಹಾಕಿ.",
  askListHints: (hints) => `ಇವತ್ತು ಏನು ಬೇಕು? ಉದಾಹರಣೆಗೆ ${hints.join(", ")} — ಎಷ್ಟು ಬೇಕು ಅಂತ ಹೇಳಿ.`,
  askQty: (phrase) => `"${phrase}" ಎಷ್ಟು ಬೇಕು?`,
  askRename: (phrase) => `"${phrase}" ಗೆ ಬೇರೆ ಹೆಸರು ಏನು?`,
  askWhich: (phrase, options) => `"${phrase}" ಗೆ ${options.join(" ಅಥವಾ ")}? ಯಾವುದು ಬೇಕು?`,
  askConfirm: (phrase, option) => `"${phrase}" ಗೆ ${option} ಅಂತ ಹೇಳಿದ್ದೀರಾ?`,
  unreadable: "ದುಕಾನ ಈ ಸಂದೇಶ ಓದಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಕಳುಹಿಸಿ.",
  recheckAsk: "ಯಾವ ಸಾಮಾನು ತಪ್ಪಾಗಿದೆ? ಸಾಮಾನು ಮತ್ತು ಎಷ್ಟು ಅಂತ ಹೇಳಿ, ಅಥವಾ ಫೋಟೋವನ್ನು ನೇರವಾಗಿ ಹಿಡಿದು ಮತ್ತೆ ಕಳುಹಿಸಿ.",
  recheckUnclear: "ಫೋಟೋ ಸ್ಪಷ್ಟವಾಗಿ ಓದಲಾಗಲಿಲ್ಲ. ಫೋಟೋವನ್ನು ನೇರವಾಗಿ ಹಿಡಿದು ಮತ್ತೆ ಕಳುಹಿಸಿ, ಅಥವಾ ಪಟ್ಟಿ ಬರೆಯಿರಿ.",
  recheckRebuilt: "ಕಾರ್ಟ್ ಅನ್ನು ಫೋಟೋದಿಂದ ಮತ್ತೆ ರಚಿಸಿದ್ದೇನೆ. ಫೋಟೋ ನಂತರ ಸೇರಿಸಿದ ಅಥವಾ ಬದಲಿಸಿದ್ದನ್ನು ಮತ್ತೆ ಹೇಳಿ.",
  rejectedStockTail: "ಕ್ಯಾಟಲಾಗ್‌ನಲ್ಲಿ ಸಿಕ್ಕಿತು, ಆದರೆ ಈಗ ಸ್ಟಾಕ್ ಇಲ್ಲ — ಆರ್ಡರ್ ಹೋಲ್ಡ್‌ನಲ್ಲಿದೆ.",
  total: "ಒಟ್ಟು",
  confirmUpiNote: "UPI ಡ್ರಾಫ್ಟ್ ಸಿದ್ಧ (ಹಣ ಇನ್ನೂ ಪಡೆದಿಲ್ಲ):",
  confirmCounterNote: "ಆರ್ಡರ್ ಕ್ಯಾಶ್ ಆನ್ ಡೆಲಿವರಿಗೆ ಹೋಲ್ಡ್ ಆಗಿದೆ. ಡೆಲಿವರಿ ಅಥವಾ ಪಿಕಪ್ ಆದಾಗ ಹಣ ಕೊಡಿ.",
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
    `ನೀವು ${qty} ${name} ಕೇಳಿದ್ದೀರಿ, ${fulfilled} ಕೊಡಬಹುದು. ${fulfilled} × ${price} = ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}.`,
  addMore: "ಇನ್ನೂ ಸಾಮಾನು ಬೇಕಾದರೆ ಹೇಳಿ, ಅಥವಾ “ಸಾಕು / ಬಿಲ್ ಮಾಡಿ” ಅನ್ನಿ.",
  skippedLine: (phrase) => `ಗಮನಿಸಿ: ${phrase} ಸೇರಿಸಿಲ್ಲ. ಬೇಕಾದರೆ ಮತ್ತೆ ಹೇಳಿ.`,
  askWhatElse: "ಸರಿ, ಇನ್ನೇನು ಬೇಕು? ಸಾಮಾನು ಮತ್ತು ಎಷ್ಟು ಅಂತ ಹೇಳಿ, ಅಥವಾ “ಸಾಕು / ಬಿಲ್ ಮಾಡಿ” ಅನ್ನಿ.",
  billStillOpen: "ಸರಿ, ಬಿಲ್ ಇನ್ನೂ ತೆರೆದಿದೆ. ಸಾಮಾನು ತೆಗೆಯಿರಿ, ಪ್ರಮಾಣ ಬದಲಿಸಿ, ಅಥವಾ ಕ್ಯಾಶ್ ಆನ್ ಡೆಲಿವರಿ / UPI ಆರಿಸಿ.",
  payAddRemove: "ಸಾಮಾನು ಸೇರಿಸಿ/ತೆಗೆಯಿರಿ, ಪ್ರಮಾಣ ಬದಲಿಸಿ, ಅಥವಾ ಕ್ಯಾಶ್ ಆನ್ ಡೆಲಿವರಿ / UPI ಹೇಳಿ.",
  // NEEDS NATIVE-SPEAKER REVIEW: payment-claim copy below was drafted without a native-speaker check.
  paymentHeld: "ನಿಮ್ಮ ಬಿಲ್ ಕ್ಯಾಶ್ ಆನ್ ಡೆಲಿವರಿಗೆ ಹೋಲ್ಡ್ನಲ್ಲಿದೆ. ಡೆಲಿವರಿ ಅಥವಾ ಪಿಕಪ್ ಆದಾಗ ಹಣ ಪಡೆಯುತ್ತೇವೆ, ಇಲ್ಲಿ ಪಾವತಿಸಬೇಕಾಗಿಲ್ಲ.",
  paymentUpiPending: "ಧನ್ಯವಾದ. ಅಂಗಡಿ ನಿಮ್ಮ UPI ಪಾವತಿಯನ್ನು ಪರಿಶೀಲಿಸಿ ಬಿಲ್ ಪಾವತಿಯಾಗಿದೆ ಎಂದು ಗುರುತಿಸುತ್ತದೆ.",
  paymentNoBill: "ಈಗ ಯಾವ ಬಿಲ್ ಕೂಡ ತೆರೆದಿಲ್ಲ. ಸಿದ್ಧವಾದಾಗ ಹೊಸ ಪಟ್ಟಿ ಕಳುಹಿಸಿ.",
  botConfirmingDone: "ಇನ್ನೇನಾದರೂ ಬೇಕಾ, ಅಥವಾ ಬಿಲ್ ಮಾಡಲಾ? “ಸಾಕು / ಬಿಲ್” ಅನ್ನಿ, ಅಥವಾ ಇನ್ನೂ ಸಾಮಾನು ಸೇರಿಸಿ.",
  botPayChoice: "ಕ್ಯಾಶ್ ಆನ್ ಡೆಲಿವರಿ ಅಥವಾ UPI? ಇನ್ನೂ ಸಾಮಾನು ಸೇರಿಸಬಹುದು.",
  botCancelDone: (count) => `ಸರಿ — ${count} ಆರ್ಡರ್ ರದ್ದಾಯಿತು. ಸಿದ್ಧವಾದಾಗ ಹೊಸ ಪಟ್ಟಿ ಕಳುಹಿಸಿ.`,
  botCancelNone: "ಯಾವುದೇ ಆರ್ಡರ್ ತೆರೆದಿರಲಿಲ್ಲ. ಸಿದ್ಧವಾದಾಗ ಪಟ್ಟಿ ಕಳುಹಿಸಿ.",
  tgShareButton: "ನನ್ನ ಫೋನ್ ಸಂಖ್ಯೆ ಹಂಚಿಕೊಳ್ಳಿ",
  tgAskPhone: "ಲಾಗಿನ್ ಆಗಲು ಕೆಳಗಿನ ಬಟನ್ ಒತ್ತಿ ನಿಮ್ಮ ಫೋನ್ ಸಂಖ್ಯೆ ಹಂಚಿಕೊಳ್ಳಿ. ನಿಮ್ಮದೇ ಸಂಖ್ಯೆ ಮಾತ್ರ ಕೆಲಸ ಮಾಡುತ್ತದೆ.",
  tgContactForeign: "ಈ ಸಂಖ್ಯೆ ನಿಮ್ಮದಲ್ಲ. ಕೆಳಗಿನ ಬಟನ್‌ನಿಂದ ನಿಮ್ಮದೇ ಸಂಖ್ಯೆ ಹಂಚಿಕೊಳ್ಳಿ.",
  tgContactBad: "ಈ ಸಂಖ್ಯೆ ಓದಲಾಗಲಿಲ್ಲ. /login ಕಳುಹಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
  tgPhoneLinked: (name, masked) => `ಲಾಗಿನ್ ಆಯಿತು, ${name}. ${masked} ಜೊತೆ ಜೋಡಣೆಯಾಗಿದೆ. ಈ ಚಾಟ್‌ನ ಆರ್ಡರ್‌ಗಳು ಈಗ ನಿಮ್ಮ ಖಾತೆಗೆ ಹೋಗುತ್ತವೆ.`,
  tgPhoneSaved: (masked) => `${masked} ಉಳಿಸಲಾಗಿದೆ. ಈ ಸಂಖ್ಯೆಯ ಹಿಂದಿನ ಖಾತೆ ಸಿಗಲಿಲ್ಲ, ಆದ್ದರಿಂದ ಈ ಚಾಟ್‌ನ ಆರ್ಡರ್‌ಗಳು ಇದೇ ಸಂಖ್ಯೆಯೊಂದಿಗೆ ಹೋಗುತ್ತವೆ.`,
  tgAlreadyIn: "ನೀವು ಈಗಾಗಲೇ ಲಾಗಿನ್ ಆಗಿದ್ದೀರಿ. ಹೊರಬರಲು /logout ಕಳುಹಿಸಿ.",
  tgBusy: "ನಿಮ್ಮ ಒಂದು ಆರ್ಡರ್ ಇನ್ನೂ ತೆರೆದಿದೆ. ಮೊದಲು ಅದನ್ನು ಮುಗಿಸಿ ಅಥವಾ /cancel ಕಳುಹಿಸಿ, ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
  tgPrivateOnly: "ಲಾಗಿನ್ ಖಾಸಗಿ ಚಾಟ್‌ನಲ್ಲಿ ಮಾತ್ರ ಕೆಲಸ ಮಾಡುತ್ತದೆ. ಬಾಟ್‌ನೊಂದಿಗೆ ನೇರ ಚಾಟ್ ತೆರೆದು /login ಕಳುಹಿಸಿ.",
  tgLogoutDone: "ಲಾಗೌಟ್ ಆಯಿತು. ಇಲ್ಲಿ ಆರ್ಡರ್ ಮಾಡಬಹುದು, ಆದರೆ ಖಾತೆಗೆ ಜೋಡಣೆ ಇರುವುದಿಲ್ಲ.",
  tgNotLoggedIn: "ಇಲ್ಲಿ ಯಾರೂ ಲಾಗಿನ್ ಆಗಿಲ್ಲ. ಆರ್ಡರ್ ಮಾಡಬಹುದು, ಖಾತೆ ಜೋಡಿಸಲು /login ಕಳುಹಿಸಿ.",
  tgNewDone: "ಹೊಸ ಸಂಭಾಷಣೆ ಶುರುವಾಯಿತು. ನಿಮ್ಮ ಪಟ್ಟಿ ಕಳುಹಿಸಿ.",
  tgNewOpen: "ಹೊಸ ಸಂಭಾಷಣೆ ಶುರುವಾಯಿತು. ನಿಮ್ಮ ಹಿಂದಿನ ಆರ್ಡರ್ ಇನ್ನೂ ತೆರೆದಿದೆ, ತೆಗೆಯಲು /cancel ಕಳುಹಿಸಿ.",
  tgHelp: "BaatKhata ಕೌಂಟರ್ ಸಿದ್ಧವಾಗಿದೆ. ನಿಮ್ಮ ಪಟ್ಟಿ ಕಳುಹಿಸಿ, ಉದಾ: Maggi 2 ಅಥವಾ ಹಾಲು 1L.\n\n/new ಹೊಸ ಸಂಭಾಷಣೆ\n/login ಫೋನ್ ಸಂಖ್ಯೆಯಿಂದ ಲಾಗಿನ್\n/logout ಈ ಚಾಟ್‌ನಿಂದ ಲಾಗೌಟ್\n/language ಭಾಷೆ ಬದಲಿಸಿ, ಉದಾ /language kannada\n/cancel ತೆರೆದ ಆರ್ಡರ್ ತೆಗೆಯಿರಿ\n/help ಈ ಸಂದೇಶ",
  qStockIn: (name, qty, price) => `${name} ಇದೆ, ${qty} ಲಭ್ಯ, ${price}.`,
  qStockOut: (name, subs) => `${name} ಈಗ ಸ್ಟಾಕ್‌ನಲ್ಲಿ ಇಲ್ಲ.${subs.length > 0 ? ` ಬದಲಿಗೆ ${subs.join(" / ")} ತೆಗೆದುಕೊಳ್ಳಬಹುದು.` : ""}`,
  qNotFound: (phrase) => `"${phrase}" ನಮ್ಮ ಪಟ್ಟಿಯಲ್ಲಿ ಸಿಗಲಿಲ್ಲ.`,
  qPrice: (name, price, unit) => `${name} ಬೆಲೆ ${price}${unit ? ` / ${unit}` : ""}.`,
  qOptions: (kind, rows) => `${kind === "stock" ? "ಇವು ಲಭ್ಯವಿವೆ:" : "ಇವು ಬೆಲೆಗಳು:"}\n${rows.join("\n")}`,
  qOfferAdd: "ಆರ್ಡರ್‌ಗೆ ಸೇರಿಸಲೇ?",
  qOrderStatus: (status, total) =>
    ({
      open: `ನಿಮ್ಮ ಆರ್ಡರ್ ಇನ್ನೂ ತೆರೆದಿದೆ, ಬಿಲ್ ಆಗಿಲ್ಲ. ಇಲ್ಲಿಯವರೆಗೆ ${total}.`,
      bill: `ನಿಮ್ಮ ${total} ಬಿಲ್ ಸಿದ್ಧವಾಗಿದೆ. ಕ್ಯಾಶ್ ಆನ್ ಡೆಲಿವರಿ ಅಥವಾ UPI ಆರಿಸಿ.`,
      held: `ನಿಮ್ಮ ${total} ಆರ್ಡರ್ ಕ್ಯಾಶ್ ಆನ್ ಡೆಲಿವರಿಗೆ ಹೋಲ್ಡ್ನಲ್ಲಿದೆ. ಡೆಲಿವರಿ ಅಥವಾ ಪಿಕಪ್ ಆದಾಗ ಪಾವತಿಸಿ.`,
      upi: `ನಿಮ್ಮ ${total} UPI ಡ್ರಾಫ್ಟ್ ಸಿದ್ಧವಾಗಿದೆ. ಹಣ ಬಂದ ಮೇಲೆ ಅಂಗಡಿ ದೃಢಪಡಿಸುತ್ತದೆ.`,
      confirmed: `ಅಂಗಡಿ ನಿಮ್ಮ ${total} ಆರ್ಡರ್ ಅನ್ನು ದೃಢಪಡಿಸಿದೆ.`,
      paid: `ನಿಮ್ಮ ${total} ಆರ್ಡರ್ ಪಾವತಿಯಾಗಿದೆ. ಧನ್ಯವಾದ.`,
      rejected: `ನಿಮ್ಮ ಆರ್ಡರ್ ಸ್ವೀಕರಿಸಲಾಗಲಿಲ್ಲ. ಅಂಗಡಿಯಲ್ಲಿ ಕೇಳಿ.`,
      cancelled: `ನಿಮ್ಮ ${total} ಆರ್ಡರ್ ರದ್ದಾಗಿದೆ.`,
    })[status],
  qNoOrder: "ಈಗ ನಿಮ್ಮ ಯಾವುದೇ ಆರ್ಡರ್ ಕಾಣಿಸುತ್ತಿಲ್ಲ. ಪಟ್ಟಿ ಕಳುಹಿಸಿ.",
  qHours: (hours) => `ಅಂಗಡಿಯ ಸಮಯ: ${hours}.`,
  qHoursUnknown: "ಅಂಗಡಿ ಇನ್ನೂ ಸಮಯ ತಿಳಿಸಿಲ್ಲ. ಕೌಂಟರ್‌ನಲ್ಲಿ ಕೇಳಿ.",
  qUdhaar: (amount) => `ನಿಮ್ಮ ಉದ್ದಾರ್ ಬಾಕಿ ${amount}.`,
  qUdhaarClear: "ನಿಮ್ಮ ಉದ್ದಾರ್ ಬಾಕಿ ಇಲ್ಲ.",
  qUdhaarLogin: "ಉದ್ದಾರ್ ನೋಡಲು ಮೊದಲು ಲಾಗಿನ್ ಮಾಡಿ.",
  qUdhaarRecent: "ಇತ್ತೀಚಿನ ದಾಖಲೆ (+ ಉದ್ದಾರ್, - ಪಾವತಿ):",
  qUdhaarPay: (link) => `UPI ಮೂಲಕ ಪಾವತಿಸಲು ಈ ಲಿಂಕ್ ತೆರೆಯಿರಿ: ${link}`,
  qUdhaarPayLater: "ಅಂಗಡಿ ನಿಮಗೆ ಪಾವತಿ ವಿವರಗಳನ್ನು ಕಳುಹಿಸುತ್ತದೆ.",
  qUdhaarPaid: (amount) => (amount ? `ನಾನು ಅಂಗಡಿಗೆ ತಿಳಿಸಿದ್ದೇನೆ. ಅಂಗಡಿ ಪಾವತಿಯನ್ನು ಖಚಿತಪಡಿಸುತ್ತದೆ, ಅಲ್ಲಿಯವರೆಗೆ ನಿಮ್ಮ ಬಾಕಿ ಬದಲಾಗುವುದಿಲ್ಲ. (${amount})` : "ನಾನು ಅಂಗಡಿಗೆ ತಿಳಿಸಿದ್ದೇನೆ. ಅಂಗಡಿ ಪಾವತಿಯನ್ನು ಖಚಿತಪಡಿಸುತ್ತದೆ, ಅಲ್ಲಿಯವರೆಗೆ ನಿಮ್ಮ ಬಾಕಿ ಬದಲಾಗುವುದಿಲ್ಲ."),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "ಅಂಗಡಿಯಲ್ಲಿ ಪಿಕಪ್ ಎಂದು ನೋಟ್ ಮಾಡಲಾಗಿದೆ.",
  fulfilDelivery: (address) => `${address} ಗೆ ಡೆಲಿವರಿ ಎಂದು ನೋಟ್ ಮಾಡಲಾಗಿದೆ.`,
};

const kanglish: Templates = {
  needsName: "Namaskara! Order ge nimmannu yaava hesru inda kareyali?",
  askListEmpty: "Indu enu beku? List type madi, voice note kalisi, athava chit photo haaki.",
  askListHints: (hints) => `Indu enu beku? Nam alli ${hints.join(", ")} ide. Eshtu beku antha heli.`,
  askQty: (phrase) => `"${phrase}" eshtu beku?`,
  askRename: (phrase) => `"${phrase}" ge nimma bere hesru enu? Nange heli.`,
  askWhich: (phrase, options) => `"${phrase}" ge ${options.join(" athava ")}? Yaavudu beku?`,
  askConfirm: (phrase, option) => `"${phrase}" ge ${option} antha heliddira?`,
  unreadable: "Dukaan ee message oodakke agilla. Dayavittu matte kalisi.",
  recheckAsk: "Yaava item tappu ide? Item mattu eshtu antha heli, athava photo neraagi hididu matte kalisi.",
  recheckUnclear: "Photo spashtavaagi oodakke aagilla. Photo neraagi hididu matte kalisi, athava list type madi.",
  recheckRebuilt: "Cart-annu photo-dinda matte rachisiddene. Photo nantara serisida athava badalisidannu matte heli.",
  rejectedStockTail: "Catalogue alli sikkide, aadre ega stock illa. Order hold alli ide, beku andre bere item heli.",
  total: "Total",
  confirmUpiNote: "UPI draft ready (hana innu togondilla, matte beku andre heli):",
  confirmCounterNote: "Order cash on delivery ge hold ide, delivery athava pickup togoloppaga pay madi. Matte beku andre heli.",
  // The native Counter / UPI question is appended by fallbackBody for payment_choice.
  paymentChoiceNote: 'Item serisi/tegiri, qty badalisi, stock illadiddu bidi, athava "adara badalu …" antha bareyiri.',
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
    `Neevu ${qty} ${name} kelidri, ${fulfilled} kodthivi. ${fulfilled} × ${price} = ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}.`,
  addMore: "Innu beku andre heli, athava “saaku / bill madi” anni.",
  skippedLine: (phrase) => `Gamanisi: ${phrase} serisilla. Beku andre matte heli.`,
  askWhatElse: "Sari, innenu beku? Saamaanu mattu eshtu ante heli, athava “saaku / bill madi” anni.",
  billStillOpen: "Sari, bill innu open ide. Item tegiri, qty badalisi, athava Cash on delivery / UPI aarisi.",
  payAddRemove: "Item serisi/tegiri, qty badalisi, athava Cash on delivery / UPI heli.",
  // NEEDS NATIVE-SPEAKER REVIEW: payment-claim copy below was drafted without a native-speaker check.
  paymentHeld: "Nimma bill cash on delivery ge hold ide. Delivery athava pickup aadaga hana togotheve, illi pay madabeku illa.",
  paymentUpiPending: "Dhanyavada. Angadi nimma UPI payment confirm madi bill paid antha mark madutte.",
  paymentNoBill: "Ega yaava bill open illa. Ready aadaga hosa list kaluhisi.",
  botConfirmingDone: "Innu enadru beku, athava bill madana? “Saaku / bill” anni, athava innu items serisi.",
  botPayChoice: "Cash on delivery athava UPI? Innu items kooda serisabahudu.",
  botCancelDone: (count) => `Sari — ${count} open order cancel aaytu. Ready aadaga hosa list kalisi.`,
  botCancelNone: "Yaavude open order irlilla. Ready aadaga list kalisi, beku andre heli.",
  tgShareButton: "Nanna phone number hanchikolli",
  tgAskPhone: "Login aagalu kelagina button otti nimma phone number hanchikolli. Nimmade number maatra kelasa maaduttade.",
  tgContactForeign: "Ee number nimmadalla. Kelagina button inda nimmade number hanchikolli.",
  tgContactBad: "Ee number odalaagalilla. /login kalisi matte prayatnisi.",
  tgPhoneLinked: (name, masked) => `Login aaytu, ${name}. ${masked} jothe jodane aagide. Ee chat order galu eega nimma account ge hogutthave.`,
  tgPhoneSaved: (masked) => `${masked} ulisalaagide. Ee number na hinde account sigalilla, aadare ee chat order galu ee number jothe hogutthave.`,
  tgAlreadyIn: "Neevu already login aagiddiri. Horage baralu /logout kalisi.",
  tgBusy: "Nimma ondu order innu open ide. Modalu adannu mugisi athava /cancel kalisi, nantara matte prayatnisi.",
  tgPrivateOnly: "Login private chat nalli maatra aaguttade. Bot jothe direct chat tegedu /login kalisi.",
  tgLogoutDone: "Logout aaytu. Illi order maadabahudu, aadre account jothe link irolla.",
  tgNotLoggedIn: "Illi yaaru login aagilla. Order maadabahudu, account link maadalu /login kalisi.",
  tgNewDone: "Hosa maathukathe shuru aaytu. Nimma list kalisi.",
  tgNewOpen: "Hosa maathukathe shuru aaytu. Nimma hinde order innu open ide, tegeyalu /cancel kalisi.",
  tgHelp: "BaatKhata Counter ready ide. Nimma shopping list kalisi, udaharane Maggi 2 athava haalu 1L.\n\n/new hosa maathukathe\n/login phone number inda login\n/logout ee chat inda logout\n/language bhashe badalisi, udaharane /language kannada\n/cancel open order tegeyiri\n/help ee message",
  qStockIn: (name, qty, price) => `${name} ide, stock alli ${qty} ide, ${price}.`,
  qStockOut: (name, subs) => `${name} ee time stock alli illa.${subs.length > 0 ? ` Badalu ${subs.join(" / ")} togobahudu.` : ""}`,
  qNotFound: (phrase) => `"${phrase}" namma list alli sigalilla.`,
  qPrice: (name, price, unit) => `${name} bele ${price}${unit ? ` / ${unit}` : ""}.`,
  qOptions: (kind, rows) => `${kind === "stock" ? "Ivu ide:" : "Ivu bele:"}\n${rows.join("\n")}`,
  qOfferAdd: "Order ge serisala?",
  qOrderStatus: (status, total) =>
    ({
      open: `Nimma order innu open ide, bill aagilla. Ivattu varegu ${total}.`,
      bill: `Nimma ${total} bill ready ide. Cash on delivery athava UPI aaralisi.`,
      held: `Nimma ${total} order cash on delivery ge hold ide. Delivery athava pickup aadaga pay madi.`,
      upi: `Nimma ${total} UPI draft ready ide. Hana bandmele angadi confirm madutte.`,
      confirmed: `Angadi nimma ${total} order confirm madide.`,
      paid: `Nimma ${total} order paid aagide. Dhanyavadagalu.`,
      rejected: `Nimma order accept aagalilla. Angadi alli keli.`,
      cancelled: `Nimma ${total} order cancel aagide.`,
    })[status],
  qNoOrder: "Ivaga nimma yaavude order kaanuttilla. List kalisi.",
  qHours: (hours) => `Angadi samaya: ${hours}.`,
  qHoursUnknown: "Angadi innu samaya heliilla. Counter alli keli.",
  qUdhaar: (amount) => `Nimma udhaar baaki ${amount} ide.`,
  qUdhaarClear: "Nimma udhaar baaki illa.",
  qUdhaarLogin: "Udhaar nodoke modalu login madi.",
  qUdhaarRecent: "Ivattina entries (+ udhaar, - payment):",
  qUdhaarPay: (link) => `UPI inda pay madalu ee link open madi: ${link}`,
  qUdhaarPayLater: "Angadi nimage payment vivara kaluhisuttade.",
  qUdhaarPaid: (amount) => (amount ? `Nanu angadige heliddene. Angadi payment confirm madutte, tanaka nimma baaki badalagalla. (${amount})` : "Nanu angadige heliddene. Angadi payment confirm madutte, tanaka nimma baaki badalagalla."),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "Angadi alli pickup anta note madide.",
  fulfilDelivery: (address) => `${address} ge delivery anta note madide.`,
};

// NEEDS NATIVE-SPEAKER REVIEW: Tamil copy below was drafted without a native-speaker check.
const tamil: Templates = {
  needsName: "வணக்கம்! ஆர்டருக்கு உங்களை எந்த பெயரில் அழைக்கலாம்?",
  askListEmpty: "இன்று என்ன வேண்டும்? பட்டியலை எழுதுங்கள், குரல் செய்தி அனுப்புங்கள், அல்லது சீட்டின் புகைப்படம் அனுப்புங்கள்.",
  askListHints: (hints) => `இன்று என்ன வேண்டும்? உதாரணமாக ${hints.join(", ")} — எத்தனை வேண்டும் என்று சொல்லுங்கள்.`,
  askQty: (phrase) => `"${phrase}" எத்தனை வேண்டும்?`,
  askRename: (phrase) => `"${phrase}" க்கு வேறு பெயர் என்ன?`,
  askWhich: (phrase, options) => `"${phrase}" க்கு ${options.join(" அல்லது ")}? எது வேண்டும்?`,
  askConfirm: (phrase, option) => `"${phrase}" க்கு ${option} என்று சொல்கிறீர்களா?`,
  unreadable: "கடையால் இந்த செய்தியை படிக்க முடியவில்லை. தயவுசெய்து மீண்டும் அனுப்புங்கள்.",
  recheckAsk: "எந்த பொருள் தவறாக உள்ளது? பொருளும் எத்தனை என்றும் சொல்லுங்கள், அல்லது புகைப்படத்தை நேராக பிடித்து மீண்டும் அனுப்புங்கள்.",
  recheckUnclear: "புகைப்படத்தை தெளிவாக படிக்க முடியவில்லை. நேராக பிடித்து மீண்டும் அனுப்புங்கள், அல்லது பட்டியலை எழுதுங்கள்.",
  recheckRebuilt: "கார்ட்டை புகைப்படத்திலிருந்து மீண்டும் உருவாக்கினேன். புகைப்படத்திற்குப் பிறகு சேர்த்த அல்லது மாற்றியதை மீண்டும் சொல்லுங்கள்.",
  rejectedStockTail: "கேட்டலாகில் கிடைத்தது, ஆனால் இப்போது ஸ்டாக் இல்லை. ஆர்டர் ஹோல்டில் உள்ளது.",
  total: "மொத்தம்",
  confirmUpiNote: "UPI டிராஃப்ட் தயார் (பணம் இன்னும் வாங்கவில்லை):",
  confirmCounterNote: "ஆர்டர் கேஷ் ஆன் டெலிவரிக்கு ஹோல்டில் உள்ளது. டெலிவரி அல்லது பிக்அப் செய்யும்போது பணம் கொடுங்கள்.",
  // The native Counter / UPI question is appended by fallbackBody for payment_choice.
  paymentChoiceNote: "சேர்க்கலாம்/நீக்கலாம், அளவை மாற்றலாம், ஸ்டாக் இல்லாததை விடலாம், அல்லது “அதற்கு பதில் …” என்று எழுதுங்கள்.",
  itemFallback: "பொருள்",
  softEmpty: "சரி.",
  softPrefix: (list) => `சரி — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (ஸ்டாக் இல்லை)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (கேட்டது ${asked})`,
  anythingElse: "வேறு ஏதாவது வேண்டுமா, அல்லது பில் போடலாமா?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` வேறு விருப்பம்: ${alts.join(" / ")} — “அதற்கு பதில் …” என்று எழுதுங்கள்.` : "";
    return `${qty} ${name} கிடைத்தது, ஆனால் ஸ்டாக் இல்லை.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `நீங்கள் ${qty} ${name} கேட்டீர்கள், ${fulfilled} கொடுக்க முடியும். ${fulfilled} × ${price} = ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}.`,
  addMore: "இன்னும் பொருட்கள் வேண்டுமானால் சொல்லுங்கள், அல்லது “போதும் / பில் போடுங்கள்” என்று சொல்லுங்கள்.",
  skippedLine: (phrase) => `குறிப்பு: ${phrase} சேர்க்கப்படவில்லை. வேண்டுமானால் மீண்டும் சொல்லுங்கள்.`,
  askWhatElse: "சரி, இன்னும் என்ன வேண்டும்? பொருள் மற்றும் எத்தனை என்று சொல்லுங்கள், அல்லது “போதும் / பில் போடுங்கள்” என்று சொல்லுங்கள்.",
  billStillOpen: "சரி, பில் இன்னும் திறந்திருக்கிறது. பொருளை நீக்கலாம், அளவை மாற்றலாம், அல்லது கேஷ் ஆன் டெலிவரி / UPI தேர்வு செய்யுங்கள்.",
  payAddRemove: "பொருட்களை சேர்க்கலாம்/நீக்கலாம், அளவை மாற்றலாம், அல்லது கேஷ் ஆன் டெலிவரி / UPI சொல்லுங்கள்.",
  paymentHeld: "உங்கள் பில் கேஷ் ஆன் டெலிவரிக்கு ஹோல்டில் உள்ளது. டெலிவரி அல்லது பிக்அப் செய்யும்போது பணம் வாங்குவோம், இங்கே செலுத்த வேண்டியதில்லை.",
  paymentUpiPending: "நன்றி. கடை உங்கள் UPI பணத்தை சரிபார்த்து பில்லை செலுத்தியதாக குறிக்கும்.",
  paymentNoBill: "இப்போது திறந்த பில் எதுவும் இல்லை. தயாரானதும் புதிய பட்டியல் அனுப்புங்கள்.",
  botConfirmingDone: "வேறு ஏதாவது வேண்டுமா, அல்லது பில் போடலாமா? “போதும் / பில்” என்று சொல்லுங்கள், அல்லது இன்னும் பொருட்களை சேர்க்கலாம்.",
  botPayChoice: "கேஷ் ஆன் டெலிவரி அல்லது UPI? இன்னும் பொருட்களையும் சேர்க்கலாம்.",
  botCancelDone: (count) => `சரி — ${count} ஆர்டர் ரத்தானது. தயாரானதும் புதிய பட்டியல் அனுப்புங்கள்.`,
  botCancelNone: "திறந்த ஆர்டர் எதுவும் இல்லை. தயாரானதும் பட்டியல் அனுப்புங்கள்.",
  tgShareButton: "என் தொலைபேசி எண்ணைப் பகிர்",
  tgAskPhone: "உள்நுழைய கீழே உள்ள பொத்தானை அழுத்தி உங்கள் தொலைபேசி எண்ணைப் பகிருங்கள். உங்கள் சொந்த எண் மட்டுமே செல்லும்.",
  tgContactForeign: "இந்த எண் உங்களுடையது அல்ல. கீழே உள்ள பொத்தானால் உங்கள் சொந்த எண்ணைப் பகிருங்கள்.",
  tgContactBad: "இந்த எண்ணைப் படிக்க முடியவில்லை. /login அனுப்பி மீண்டும் முயலுங்கள்.",
  tgPhoneLinked: (name, masked) => `உள்நுழைந்துவிட்டீர்கள், ${name}. ${masked} உடன் இணைக்கப்பட்டது. இந்த அரட்டையின் ஆர்டர்கள் இனி உங்கள் கணக்கிற்குச் செல்லும்.`,
  tgPhoneSaved: (masked) => `${masked} சேமிக்கப்பட்டது. இந்த எண்ணுடன் முந்தைய கணக்கு இல்லை, எனவே இந்த அரட்டையின் ஆர்டர்கள் இந்த எண்ணுடன் செல்லும்.`,
  tgAlreadyIn: "நீங்கள் ஏற்கனவே உள்நுழைந்துள்ளீர்கள். வெளியேற /logout அனுப்புங்கள்.",
  tgBusy: "உங்கள் ஒரு ஆர்டர் இன்னும் திறந்திருக்கிறது. முதலில் அதை முடியுங்கள் அல்லது /cancel அனுப்புங்கள், பிறகு மீண்டும் முயலுங்கள்.",
  tgPrivateOnly: "உள்நுழைவு தனிப்பட்ட அரட்டையில் மட்டுமே வேலை செய்யும். பாட்டுடன் நேரடி அரட்டை திறந்து /login அனுப்புங்கள்.",
  tgLogoutDone: "வெளியேறிவிட்டீர்கள். இங்கே ஆர்டர் செய்யலாம், ஆனால் கணக்குடன் இணைக்கப்படாது.",
  tgNotLoggedIn: "இங்கே யாரும் உள்நுழையவில்லை. ஆர்டர் செய்யலாம், கணக்கை இணைக்க /login அனுப்புங்கள்.",
  tgNewDone: "புதிய உரையாடல் தொடங்கியது. உங்கள் பட்டியலை அனுப்புங்கள்.",
  tgNewOpen: "புதிய உரையாடல் தொடங்கியது. உங்கள் முந்தைய ஆர்டர் இன்னும் திறந்திருக்கிறது, நீக்க /cancel அனுப்புங்கள்.",
  tgHelp: "BaatKhata கவுண்டர் தயார். உங்கள் பட்டியலை அனுப்புங்கள், உதா: Maggi 2 அல்லது பால் 1L.\n\n/new புதிய உரையாடல்\n/login தொலைபேசி எண்ணால் உள்நுழைய\n/logout இந்த அரட்டையிலிருந்து வெளியேற\n/language மொழி மாற்ற, உதா /language kannada\n/cancel திறந்த ஆர்டரை நீக்க\n/help இந்தச் செய்தி",
  qStockIn: (name, qty, price) => `${name} இருக்கிறது, ${qty} உள்ளது, ${price}.`,
  qStockOut: (name, subs) => `${name} இப்போது ஸ்டாக்கில் இல்லை.${subs.length > 0 ? ` பதிலாக ${subs.join(" / ")} எடுத்துக்கொள்ளலாம்.` : ""}`,
  qNotFound: (phrase) => `"${phrase}" எங்கள் பட்டியலில் கிடைக்கவில்லை.`,
  qPrice: (name, price, unit) => `${name} விலை ${price}${unit ? ` / ${unit}` : ""}.`,
  qOptions: (kind, rows) => `${kind === "stock" ? "இவை உள்ளன:" : "இவை விலைகள்:"}\n${rows.join("\n")}`,
  qOfferAdd: "ஆர்டரில் சேர்க்கவா?",
  qOrderStatus: (status, total) =>
    ({
      open: `உங்கள் ஆர்டர் இன்னும் திறந்திருக்கிறது, பில் போடவில்லை. இதுவரை ${total}.`,
      bill: `உங்கள் ${total} பில் தயார். கேஷ் ஆன் டெலிவரி அல்லது UPI தேர்வு செய்யுங்கள்.`,
      held: `உங்கள் ${total} ஆர்டர் கேஷ் ஆன் டெலிவரிக்கு ஹோல்டில் உள்ளது. டெலிவரி அல்லது பிக்அப் செய்யும்போது பணம் செலுத்துங்கள்.`,
      upi: `உங்கள் ${total} UPI டிராஃப்ட் தயார். பணம் வந்ததும் கடை உறுதி செய்யும்.`,
      confirmed: `கடை உங்கள் ${total} ஆர்டரை உறுதி செய்துள்ளது.`,
      paid: `உங்கள் ${total} ஆர்டர் செலுத்தப்பட்டது. நன்றி.`,
      rejected: `உங்கள் ஆர்டரை ஏற்க முடியவில்லை. கடையில் கேளுங்கள்.`,
      cancelled: `உங்கள் ${total} ஆர்டர் ரத்து செய்யப்பட்டது.`,
    })[status],
  qNoOrder: "இப்போது உங்கள் ஆர்டர் எதுவும் தெரியவில்லை. பட்டியலை அனுப்புங்கள்.",
  qHours: (hours) => `கடை நேரம்: ${hours}.`,
  qHoursUnknown: "கடை இன்னும் நேரத்தை சொல்லவில்லை. கவுண்டரில் கேளுங்கள்.",
  qUdhaar: (amount) => `உங்கள் உதார் பாக்கி ${amount}.`,
  qUdhaarClear: "உங்களுக்கு உதார் பாக்கி இல்லை.",
  qUdhaarLogin: "உதாரை பார்க்க முதலில் உள்நுழையுங்கள்.",
  qUdhaarRecent: "சமீபத்திய பதிவுகள் (+ உதார், - பணம் செலுத்தியது):",
  qUdhaarPay: (link) => `UPI மூலம் செலுத்த இந்த இணைப்பைத் திறக்கவும்: ${link}`,
  qUdhaarPayLater: "கடை உங்களுக்கு பணம் செலுத்தும் விவரங்களை அனுப்பும்.",
  qUdhaarPaid: (amount) => (amount ? `கடைக்கு தெரிவித்துவிட்டேன். கடை பணத்தை உறுதிப்படுத்தும், அதுவரை உங்கள் பாக்கி மாறாது. (${amount})` : "கடைக்கு தெரிவித்துவிட்டேன். கடை பணத்தை உறுதிப்படுத்தும், அதுவரை உங்கள் பாக்கி மாறாது."),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "கடையில் பிக்அப் என்று குறித்துக்கொண்டோம்.",
  fulfilDelivery: (address) => `${address} முகவரிக்கு டெலிவரி என்று குறித்துக்கொண்டோம்.`,
};

// NEEDS NATIVE-SPEAKER REVIEW: Tanglish copy below was drafted without a native-speaker check.
const tanglish: Templates = {
  needsName: "Vanakkam! Order ku ungala enna peru solli koopidalam?",
  askListEmpty: "Inniku enna venum? List type pannunga, voice note anuppunga, illa chit photo anuppunga.",
  askListHints: (hints) => `Inniku enna venum? Namma kitta ${hints.join(", ")} irukku. Ethana venum nu sollunga.`,
  askQty: (phrase) => `"${phrase}" ethana venum?`,
  askRename: (phrase) => `"${phrase}" ku vera peru enna?`,
  askWhich: (phrase, options) => `"${phrase}" ku ${options.join(" illa ")}? Edhu venum?`,
  askConfirm: (phrase, option) => `"${phrase}" ku ${option} nu solreengala?`,
  unreadable: "Kadai ippo indha message padikka mudiyala. Dayavu senju thirumba anuppunga.",
  recheckAsk: "Endha item thappu? Item um ethana nu sollunga, illa photo-va neraa pidichi thirumba anuppunga.",
  recheckUnclear: "Photo-va theliva padikka mudiyala. Neraa pidichi thirumba anuppunga, illa list type pannunga.",
  recheckRebuilt: "Cart-a photo-vilirundhu thirumba senjen. Photo-kku apram serthadhu illa maathunadhu irundha marubadiyum sollunga.",
  rejectedStockTail: "Catalogue la kedaichuchu, aana ippo stock illa. Order hold la irukku, venum na vera item sollunga.",
  total: "Total",
  confirmUpiNote: "UPI draft ready (panam innum vaangala):",
  confirmCounterNote: "Order cash on delivery ku hold la irukku, delivery illa pickup podhu pay pannunga.",
  // The native Counter / UPI question is appended by fallbackBody for payment_choice.
  paymentChoiceNote: 'Item serunga/eduthudunga, qty maathunga, stock illadhadhai vittudunga, illa "adhukku badhil …" nu eludhunga.',
  itemFallback: "item",
  softEmpty: "Sari.",
  softPrefix: (list) => `Sari — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (stock illa)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (kettadhu ${asked})`,
  anythingElse: "Vera edhavadhu venuma, illa bill podalama?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` Vera option: ${alts.join(" / ")} — "adhukku badhil …" nu eludhunga.` : "";
    return `${qty} ${name} kedaichuchu, aana stock illa.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `Neenga ${qty} ${name} kettinga, ${fulfilled} kudukka mudiyum. ${fulfilled} × ${price} = ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}.`,
  addMore: "Innum venum na sollunga, illa “podhum / bill podunga” nu sollunga.",
  skippedLine: (phrase) => `Kurippu: ${phrase} serkkapadala. Venum na marubadiyum sollunga.`,
  askWhatElse: "Sari, innum enna venum? Porul, ethanai nu sollunga, illa “podhum / bill podunga” nu sollunga.",
  billStillOpen: "Sari, bill innum open la irukku. Item eduthudunga, qty maathunga, illa Cash on delivery / UPI therndhedunga.",
  payAddRemove: "Item serunga/eduthudunga, qty maathunga, illa Cash on delivery / UPI sollunga.",
  paymentHeld: "Ungal bill cash on delivery ku hold la irukku. Delivery illa pickup podhu panam vaanguvom, inga pay panna thevai illa.",
  paymentUpiPending: "Nandri. Kadai ungal UPI payment confirm panni bill paid nu mark pannum.",
  paymentNoBill: "Ippo open bill edhuvum illa. Ready aanadum pudhu list anuppunga.",
  botConfirmingDone: "Vera edhavadhu venuma, illa bill podalama? “Podhum / bill” nu sollunga, illa innum items serunga.",
  botPayChoice: "Cash on delivery ah illa UPI ah? Innum items kooda serkkalam.",
  botCancelDone: (count) => `Sari — ${count} open order cancel aachu. Ready aana pinnadi puthu list anuppunga.`,
  botCancelNone: "Open order edhuvum illa. Ready aana pinnadi list anuppunga.",
  tgShareButton: "En phone number share pannu",
  tgAskPhone: "Login panna keela ulla button ah amukki ungal phone number share pannunga. Ungal sontha number mattum than velai seiyum.",
  tgContactForeign: "Intha number ungalodadhu illa. Keela ulla button la ungal number ah share pannunga.",
  tgContactBad: "Intha number ah padikka mudiyala. /login anuppi marubadi muyarchi pannunga.",
  tgPhoneLinked: (name, masked) => `Login aayiduchu, ${name}. ${masked} oda inaikka pattathu. Intha chat order ellam ini ungal account ku pogum.`,
  tgPhoneSaved: (masked) => `${masked} save aayiduchu. Intha number ku munnadi account illa, so intha chat order ellam intha number oda pogum.`,
  tgAlreadyIn: "Neenga already login aagi irukeenga. Veliya vara /logout anuppunga.",
  tgBusy: "Ungal oru order innum open la irukku. Mudhalil adha mudinga illa /cancel anuppunga, appuram marubadi muyarchi pannunga.",
  tgPrivateOnly: "Login private chat la mattum velai seiyum. Bot oda direct chat thirandhu /login anuppunga.",
  tgLogoutDone: "Logout aayiduchu. Inga order pannalam, aana account oda link aagaadhu.",
  tgNotLoggedIn: "Inga yaarum login pannala. Order pannalam, account link panna /login anuppunga.",
  tgNewDone: "Pudhu uraiyaadal aarambichiduchu. Ungal list anuppunga.",
  tgNewOpen: "Pudhu uraiyaadal aarambichiduchu. Ungal munnadi order innum open la irukku, neekka /cancel anuppunga.",
  tgHelp: "BaatKhata Counter ready. Ungal shopping list anuppunga, udhaaranam Maggi 2 illa paal 1L.\n\n/new pudhu uraiyaadal\n/login phone number la login\n/logout intha chat la irunthu logout\n/language mozhi maatha, udhaaranam /language kannada\n/cancel open order neekka\n/help intha message",
  qStockIn: (name, qty, price) => `${name} irukku, stock la ${qty} irukku, ${price}.`,
  qStockOut: (name, subs) => `${name} ippo stock la illa.${subs.length > 0 ? ` Badhilaa ${subs.join(" / ")} edukkalaam.` : ""}`,
  qNotFound: (phrase) => `"${phrase}" namma list la kidaikkala.`,
  qPrice: (name, price, unit) => `${name} vilai ${price}${unit ? ` / ${unit}` : ""}.`,
  qOptions: (kind, rows) => `${kind === "stock" ? "Ivai irukku:" : "Ivai vilai:"}\n${rows.join("\n")}`,
  qOfferAdd: "Order la serkkavaa?",
  qOrderStatus: (status, total) =>
    ({
      open: `Ungal order innum open la irukku, bill pottaachu illa. Ithuvarai ${total}.`,
      bill: `Ungal ${total} bill ready. Cash on delivery illana UPI sollunga.`,
      held: `Ungal ${total} order cash on delivery ku hold la irukku. Delivery illa pickup podhu pay pannunga.`,
      upi: `Ungal ${total} UPI draft ready. Panam vandha pinnaadi kadai confirm pannum.`,
      confirmed: `Kadai ungal ${total} order ah confirm pannirukku.`,
      paid: `Ungal ${total} order paid aagiduchu. Nandri.`,
      rejected: `Ungal order ah accept panna mudiyala. Kadai la kelunga.`,
      cancelled: `Ungal ${total} order cancel aagiduchu.`,
    })[status],
  qNoOrder: "Ippo ungal order edhuvum theriyala. List anuppunga.",
  qHours: (hours) => `Kadai neram: ${hours}.`,
  qHoursUnknown: "Kadai innum neram sollala. Counter la kelunga.",
  qUdhaar: (amount) => `Ungal udhaar baaki ${amount}.`,
  qUdhaarClear: "Ungalukku udhaar baaki illa.",
  qUdhaarLogin: "Udhaar paarka mudhalil login pannunga.",
  qUdhaarRecent: "Sameepatha entries (+ udhaar, - payment):",
  qUdhaarPay: (link) => `UPI la pay panna intha link open pannunga: ${link}`,
  qUdhaarPayLater: "Kadai ungalukku payment details anuppum.",
  qUdhaarPaid: (amount) => (amount ? `Kadaikku solliten. Kadai payment confirm pannum, athuvarai ungal baaki maaraathu. (${amount})` : "Kadaikku solliten. Kadai payment confirm pannum, athuvarai ungal baaki maaraathu."),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "Kadaila pickup nu note pannitom.",
  fulfilDelivery: (address) => `${address} ku delivery nu note pannitom.`,
};

// NEEDS NATIVE-SPEAKER REVIEW: Telugu copy below was drafted without a native-speaker check.
const telugu: Templates = {
  needsName: "నమస్కారం! ఆర్డర్ కోసం మిమ్మల్ని ఏ పేరుతో పిలవాలి?",
  askListEmpty: "ఈ రోజు ఏం కావాలి? జాబితా రాయండి, వాయిస్ మెసేజ్ పంపండి, లేదా చీటీ ఫోటో పంపండి.",
  askListHints: (hints) => `ఈ రోజు ఏం కావాలి? ఉదాహరణకు ${hints.join(", ")} — ఎన్ని కావాలో చెప్పండి.`,
  askQty: (phrase) => `"${phrase}" ఎన్ని కావాలి?`,
  askRename: (phrase) => `"${phrase}" కి వేరే పేరు ఏమిటి?`,
  askWhich: (phrase, options) => `"${phrase}" కి ${options.join(" లేదా ")}? ఏది కావాలి?`,
  askConfirm: (phrase, option) => `"${phrase}" కి ${option} అని అనుకున్నారా?`,
  unreadable: "దుకాణం ఈ సందేశాన్ని చదవలేకపోయింది. దయచేసి మళ్లీ పంపండి.",
  recheckAsk: "ఏ వస్తువు తప్పుగా ఉంది? వస్తువు, ఎన్ని కావాలో చెప్పండి, లేదా ఫోటోను నేరుగా పట్టుకుని మళ్లీ పంపండి.",
  recheckUnclear: "ఫోటోను స్పష్టంగా చదవలేకపోయాను. నేరుగా పట్టుకుని మళ్లీ పంపండి, లేదా జాబితా రాయండి.",
  recheckRebuilt: "కార్ట్‌ను ఫోటో నుంచి మళ్లీ తయారు చేశాను. ఫోటో తర్వాత చేర్చినవి లేదా మార్చినవి మళ్లీ చెప్పండి.",
  rejectedStockTail: "క్యాటలాగ్‌లో దొరికింది, కానీ ఇప్పుడు స్టాక్ లేదు. ఆర్డర్ హోల్డ్‌లో ఉంది.",
  total: "మొత్తం",
  confirmUpiNote: "UPI డ్రాఫ్ట్ సిద్ధం (డబ్బు ఇంకా తీసుకోలేదు):",
  confirmCounterNote: "ఆర్డర్ క్యాష్ ఆన్ డెలివరీకి హోల్డ్లో ఉంది. డెలివరీ లేదా పికప్ సమయంలో డబ్బు ఇవ్వండి.",
  // The native Counter / UPI question is appended by fallbackBody for payment_choice.
  paymentChoiceNote: "చేర్చండి/తీసేయండి, పరిమాణం మార్చండి, స్టాక్ లేనిది వదిలేయండి, లేదా “దానికి బదులు …” అని రాయండి.",
  itemFallback: "సరుకు",
  softEmpty: "సరే.",
  softPrefix: (list) => `సరే — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (స్టాక్ లేదు)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (అడిగింది ${asked})`,
  anythingElse: "ఇంకేమైనా కావాలా, లేదా బిల్ వేయమంటారా?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` వేరే ఎంపిక: ${alts.join(" / ")} — “దానికి బదులు …” అని రాయండి.` : "";
    return `${qty} ${name} దొరికింది, కానీ స్టాక్ లేదు.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `మీరు ${qty} ${name} అడిగారు, ${fulfilled} ఇవ్వగలం. ${fulfilled} × ${price} = ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}.`,
  addMore: "ఇంకా సరుకులు కావాలంటే చెప్పండి, లేదా “చాలు / బిల్ వేయండి” అనండి.",
  skippedLine: (phrase) => `గమనిక: ${phrase} చేర్చలేదు. కావాలంటే మళ్లీ చెప్పండి.`,
  askWhatElse: "సరే, ఇంకా ఏమి కావాలి? సరుకు, ఎన్ని అని చెప్పండి, లేదా “చాలు / బిల్ వేయండి” అనండి.",
  billStillOpen: "సరే, బిల్ ఇంకా తెరిచే ఉంది. సరుకు తీసేయండి, పరిమాణం మార్చండి, లేదా క్యాష్ ఆన్ డెలివరీ / UPI ఎంచుకోండి.",
  payAddRemove: "సరుకులు చేర్చండి/తీసేయండి, పరిమాణం మార్చండి, లేదా క్యాష్ ఆన్ డెలివరీ / UPI చెప్పండి.",
  paymentHeld: "మీ బిల్ క్యాష్ ఆన్ డెలివరీకి హోల్డ్లో ఉంది. డెలివరీ లేదా పికప్ సమయంలో డబ్బు తీసుకుంటాం, ఇక్కడ చెల్లించాల్సిన అవసరం లేదు.",
  paymentUpiPending: "ధన్యవాదాలు. షాప్ మీ UPI చెల్లింపును ధృవీకరించి బిల్‌ను చెల్లించినట్లు గుర్తిస్తుంది.",
  paymentNoBill: "ఇప్పుడు తెరిచిన బిల్ ఏదీ లేదు. సిద్ధమైనప్పుడు కొత్త జాబితా పంపండి.",
  botConfirmingDone: "ఇంకేమైనా కావాలా, లేదా బిల్ వేయమంటారా? “చాలు / బిల్” అనండి, లేదా ఇంకా సరుకులు చేర్చండి.",
  botPayChoice: "క్యాష్ ఆన్ డెలివరీ లేక UPI? ఇంకా సరుకులు కూడా చేర్చవచ్చు.",
  botCancelDone: (count) => `సరే — ${count} ఆర్డర్ రద్దయింది. సిద్ధమైనప్పుడు కొత్త జాబితా పంపండి.`,
  botCancelNone: "తెరిచిన ఆర్డర్ ఏదీ లేదు. సిద్ధమైనప్పుడు జాబితా పంపండి.",
  tgShareButton: "నా ఫోన్ నంబర్ షేర్ చేయి",
  tgAskPhone: "లాగిన్ అవ్వడానికి కింద ఉన్న బటన్ నొక్కి మీ ఫోన్ నంబర్ షేర్ చేయండి. మీ స్వంత నంబర్ మాత్రమే పనిచేస్తుంది.",
  tgContactForeign: "ఈ నంబర్ మీది కాదు. కింద ఉన్న బటన్‌తో మీ స్వంత నంబర్ షేర్ చేయండి.",
  tgContactBad: "ఈ నంబర్ చదవలేకపోయాను. /login పంపి మళ్లీ ప్రయత్నించండి.",
  tgPhoneLinked: (name, masked) => `లాగిన్ అయ్యారు, ${name}. ${masked} తో లింక్ అయింది. ఈ చాట్ ఆర్డర్లు ఇకపై మీ ఖాతాకు వెళ్తాయి.`,
  tgPhoneSaved: (masked) => `${masked} సేవ్ అయింది. ఈ నంబర్‌తో ముందు ఖాతా లేదు, కాబట్టి ఈ చాట్ ఆర్డర్లు ఈ నంబర్‌తో వెళ్తాయి.`,
  tgAlreadyIn: "మీరు ఇప్పటికే లాగిన్ అయ్యారు. బయటకు రావడానికి /logout పంపండి.",
  tgBusy: "మీ ఒక ఆర్డర్ ఇంకా తెరిచే ఉంది. ముందు దాన్ని పూర్తి చేయండి లేదా /cancel పంపండి, తర్వాత మళ్లీ ప్రయత్నించండి.",
  tgPrivateOnly: "లాగిన్ ప్రైవేట్ చాట్‌లో మాత్రమే పనిచేస్తుంది. బాట్‌తో నేరుగా చాట్ తెరిచి /login పంపండి.",
  tgLogoutDone: "లాగౌట్ అయ్యారు. ఇక్కడ ఆర్డర్ చేయవచ్చు, కానీ ఖాతాకు అనుసంధానం ఉండదు.",
  tgNotLoggedIn: "ఇక్కడ ఎవరూ లాగిన్ అవ్వలేదు. ఆర్డర్ చేయవచ్చు, ఖాతా కలపడానికి /login పంపండి.",
  tgNewDone: "కొత్త సంభాషణ మొదలైంది. మీ జాబితా పంపండి.",
  tgNewOpen: "కొత్త సంభాషణ మొదలైంది. మీ ముందు ఆర్డర్ ఇంకా తెరిచే ఉంది, తీసివేయడానికి /cancel పంపండి.",
  tgHelp: "BaatKhata కౌంటర్ సిద్ధంగా ఉంది. మీ జాబితా పంపండి, ఉదా: Maggi 2 లేదా పాలు 1L.\n\n/new కొత్త సంభాషణ\n/login ఫోన్ నంబర్‌తో లాగిన్\n/logout ఈ చాట్ నుండి లాగౌట్\n/language భాష మార్చండి, ఉదా /language kannada\n/cancel తెరిచిన ఆర్డర్ తీసివేయండి\n/help ఈ సందేశం",
  qStockIn: (name, qty, price) => `${name} ఉంది, ${qty} అందుబాటులో ఉన్నాయి, ${price}.`,
  qStockOut: (name, subs) => `${name} ప్రస్తుతం స్టాక్‌లో లేదు.${subs.length > 0 ? ` బదులుగా ${subs.join(" / ")} తీసుకోవచ్చు.` : ""}`,
  qNotFound: (phrase) => `"${phrase}" మా జాబితాలో దొరకలేదు.`,
  qPrice: (name, price, unit) => `${name} ధర ${price}${unit ? ` / ${unit}` : ""}.`,
  qOptions: (kind, rows) => `${kind === "stock" ? "ఇవి అందుబాటులో ఉన్నాయి:" : "ఇవి ధరలు:"}\n${rows.join("\n")}`,
  qOfferAdd: "ఆర్డర్‌లో చేర్చమంటారా?",
  qOrderStatus: (status, total) =>
    ({
      open: `మీ ఆర్డర్ ఇంకా తెరిచే ఉంది, బిల్ కాలేదు. ఇప్పటివరకు ${total}.`,
      bill: `మీ ${total} బిల్ సిద్ధంగా ఉంది. క్యాష్ ఆన్ డెలివరీ లేదా UPI ఎంచుకోండి.`,
      held: `మీ ${total} ఆర్డర్ క్యాష్ ఆన్ డెలివరీకి హోల్డ్లో ఉంది. డెలివరీ లేదా పికప్ సమయంలో చెల్లించండి.`,
      upi: `మీ ${total} UPI డ్రాఫ్ట్ సిద్ధంగా ఉంది. డబ్బు వచ్చాక దుకాణం నిర్ధారిస్తుంది.`,
      confirmed: `దుకాణం మీ ${total} ఆర్డర్‌ను నిర్ధారించింది.`,
      paid: `మీ ${total} ఆర్డర్ చెల్లించబడింది. ధన్యవాదాలు.`,
      rejected: `మీ ఆర్డర్‌ను అంగీకరించలేకపోయాం. దుకాణంలో అడగండి.`,
      cancelled: `మీ ${total} ఆర్డర్ రద్దయింది.`,
    })[status],
  qNoOrder: "ప్రస్తుతం మీ ఆర్డర్ ఏదీ కనిపించడం లేదు. జాబితా పంపండి.",
  qHours: (hours) => `దుకాణం సమయం: ${hours}.`,
  qHoursUnknown: "దుకాణం ఇంకా సమయం చెప్పలేదు. కౌంటర్‌లో అడగండి.",
  qUdhaar: (amount) => `మీ ఉద్దారు బాకీ ${amount}.`,
  qUdhaarClear: "మీకు ఉద్దారు బాకీ లేదు.",
  qUdhaarLogin: "ఉద్దారు చూడటానికి ముందు లాగిన్ అవ్వండి.",
  qUdhaarRecent: "ఇటీవలి ఎంట్రీలు (+ ఉద్దారు, - చెల్లింపు):",
  qUdhaarPay: (link) => `UPI ద్వారా చెల్లించడానికి ఈ లింక్ తెరవండి: ${link}`,
  qUdhaarPayLater: "దుకాణం మీకు చెల్లింపు వివరాలు పంపుతుంది.",
  qUdhaarPaid: (amount) => (amount ? `నేను దుకాణానికి చెప్పాను. దుకాణం చెల్లింపును నిర్ధారిస్తుంది, అప్పటివరకు మీ బాకీ మారదు. (${amount})` : "నేను దుకాణానికి చెప్పాను. దుకాణం చెల్లింపును నిర్ధారిస్తుంది, అప్పటివరకు మీ బాకీ మారదు."),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "షాప్‌లో పికప్ అని నోట్ చేశాము.",
  fulfilDelivery: (address) => `${address} కి డెలివరీ అని నోట్ చేశాము.`,
};

// NEEDS NATIVE-SPEAKER REVIEW: Telgish copy below was drafted without a native-speaker check.
const telgish: Templates = {
  needsName: "Namaskaram! Order kosam mimmalni ye peruto pilavali?",
  askListEmpty: "Ee roju em kavali? List raayandi, voice note pampandi, leda chit photo pampandi.",
  askListHints: (hints) => `Ee roju em kavali? Maa daggara ${hints.join(", ")} unnayi. Enni kavalo cheppandi.`,
  askQty: (phrase) => `"${phrase}" enni kavali?`,
  askRename: (phrase) => `"${phrase}" ki vere peru emiti?`,
  askWhich: (phrase, options) => `"${phrase}" ki ${options.join(" leda ")}? Edi kavali?`,
  askConfirm: (phrase, option) => `"${phrase}" ki ${option} ani anukunnara?`,
  unreadable: "Dukanam ee message chadavalekapoyindi. Dayachesi malli pampandi.",
  recheckAsk: "Ye item tappu? Item, enni kavalo cheppandi, leda photo neraga pattukoni malli pampandi.",
  recheckUnclear: "Photo spashtanga chadavalekapoyanu. Neraga pattukoni malli pampandi, leda list raayandi.",
  recheckRebuilt: "Cart-ni photo nundi malli tayaru chesanu. Photo tarvata cherchinavi leda marchinavi malli cheppandi.",
  rejectedStockTail: "Catalogue lo dorikindi, kani ippudu stock ledu. Order hold lo undi, kavali ante vere item cheppandi.",
  total: "Total",
  confirmUpiNote: "UPI draft ready (dabbu inka teesukoledu):",
  confirmCounterNote: "Order cash on delivery ki hold lo undi, delivery leda pickup appudu pay cheyyandi.",
  // The native Counter / UPI question is appended by fallbackBody for payment_choice.
  paymentChoiceNote: 'Items cherchandi/teeseyyandi, qty maarchandi, stock lenidi vadileyandi, leda "daniki badulu …" ani raayandi.',
  itemFallback: "item",
  softEmpty: "Sare.",
  softPrefix: (list) => `Sare — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (stock ledu)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (adigindi ${asked})`,
  anythingElse: "Inkemaina kavala, leda bill veyyamantara?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` Vere option: ${alts.join(" / ")} — "daniki badulu …" ani raayandi.` : "";
    return `${qty} ${name} dorikindi, kani stock ledu.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `Meeru ${qty} ${name} adigaru, ${fulfilled} ivvagalam. ${fulfilled} × ${price} = ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}.`,
  addMore: "Inka items kavali ante cheppandi, leda “chalu / bill veyyandi” anandi.",
  skippedLine: (phrase) => `Gamanika: ${phrase} cherchaledu. Kavali ante malli cheppandi.`,
  askWhatElse: "Sare, inka emi kavali? Item, enni ani cheppandi, leda “chalu / bill veyyandi” anandi.",
  billStillOpen: "Sare, bill inka open ne undi. Item teeseyyandi, qty maarchandi, leda Cash on delivery / UPI enchukondi.",
  payAddRemove: "Items cherchandi/teeseyyandi, qty maarchandi, leda Cash on delivery / UPI cheppandi.",
  paymentHeld: "Mee bill cash on delivery ki hold lo undi. Delivery leda pickup appudu dabbulu teesukuntam, ikkada pay cheyyalsina avasaram ledu.",
  paymentUpiPending: "Dhanyavadalu. Shop mee UPI payment confirm chesi bill paid ani mark chestundi.",
  paymentNoBill: "Ippudu open bill emi ledu. Ready ayyaka kotta list pampandi.",
  botConfirmingDone: "Inkemaina kavala, leda bill veyyamantara? “Chalu / bill” anandi, leda inka items cherchandi.",
  botPayChoice: "Cash on delivery leda UPI? Inka items kuda cherchavachu.",
  botCancelDone: (count) => `Sare — ${count} open order cancel ayyindi. Ready ayyaka kotta list pampandi.`,
  botCancelNone: "Open order edi ledu. Ready ayyaka list pampandi.",
  tgShareButton: "Naa phone number share cheyyi",
  tgAskPhone: "Login avvadaniki kinda unna button nokki mee phone number share cheyyandi. Mee swantha number matrame pani chestundi.",
  tgContactForeign: "Ee number meedi kaadu. Kinda unna button tho mee swantha number share cheyyandi.",
  tgContactBad: "Ee number chadavaledu. /login pampi malli prayatninchandi.",
  tgPhoneLinked: (name, masked) => `Login ayyaru, ${name}. ${masked} tho link ayindi. Ee chat orderlu ikapai mee account ki veltayi.`,
  tgPhoneSaved: (masked) => `${masked} save ayindi. Ee number tho mundu account ledu, kabatti ee chat orderlu ee number tho veltayi.`,
  tgAlreadyIn: "Meeru ippatike login ayyaru. Bayataku ravadaniki /logout pampandi.",
  tgBusy: "Mee oka order inka open lone undi. Mundu daanni purthi cheyandi leda /cancel pampandi, tarvata malli prayatninchandi.",
  tgPrivateOnly: "Login private chat lo matrame pani chestundi. Bot tho direct chat teechi /login pampandi.",
  tgLogoutDone: "Logout ayyaru. Ikkada order cheyavachu, kani account ki link undadu.",
  tgNotLoggedIn: "Ikkada evaru login avvaledu. Order cheyavachu, account kalapadaniki /login pampandi.",
  tgNewDone: "Kotta sambhashana modalaindi. Mee list pampandi.",
  tgNewOpen: "Kotta sambhashana modalaindi. Mee mundu order inka open lone undi, teeseyadaniki /cancel pampandi.",
  tgHelp: "BaatKhata Counter ready ga undi. Mee shopping list pampandi, udaharana Maggi 2 leda paalu 1L.\n\n/new kotta sambhashana\n/login phone number tho login\n/logout ee chat nundi logout\n/language bhasha marchandi, udaharana /language kannada\n/cancel open order teeseyandi\n/help ee message",
  qStockIn: (name, qty, price) => `${name} undi, stock lo ${qty} unnayi, ${price}.`,
  qStockOut: (name, subs) => `${name} ippudu stock lo ledu.${subs.length > 0 ? ` Daaniki baduluga ${subs.join(" / ")} teesukovachu.` : ""}`,
  qNotFound: (phrase) => `"${phrase}" mana list lo dorakaledu.`,
  qPrice: (name, price, unit) => `${name} dhara ${price}${unit ? ` / ${unit}` : ""}.`,
  qOptions: (kind, rows) => `${kind === "stock" ? "Ivi unnayi:" : "Ivi dharalu:"}\n${rows.join("\n")}`,
  qOfferAdd: "Order lo cherchana?",
  qOrderStatus: (status, total) =>
    ({
      open: `Mee order inka open lo undi, bill kaaledu. Ippativaraku ${total}.`,
      bill: `Mee ${total} bill ready ga undi. Cash on delivery leda UPI enchukondi.`,
      held: `Mee ${total} order cash on delivery ki hold lo undi. Delivery leda pickup appudu pay cheyandi.`,
      upi: `Mee ${total} UPI draft ready ga undi. Dabbulu vachaaka dukanam confirm chestundi.`,
      confirmed: `Dukanam mee ${total} order ni confirm chesindi.`,
      paid: `Mee ${total} order paid ayyindi. Dhanyavadalu.`,
      rejected: `Mee order ni angeekarinchaleka poyam. Dukanam lo adagandi.`,
      cancelled: `Mee ${total} order cancel ayyindi.`,
    })[status],
  qNoOrder: "Ippudu mee order edi kanipinchaledu. List pampandi.",
  qHours: (hours) => `Dukanam samayam: ${hours}.`,
  qHoursUnknown: "Dukanam inka samayam cheppaledu. Counter lo adagandi.",
  qUdhaar: (amount) => `Mee udhaar baaki ${amount} undi.`,
  qUdhaarClear: "Meeku udhaar baaki ledu.",
  qUdhaarLogin: "Udhaar chudataniki mundu login avvandi.",
  qUdhaarRecent: "Mee ee madhya entries (+ udhaar, - payment):",
  qUdhaarPay: (link) => `UPI tho pay cheyadaniki ee link open cheyandi: ${link}`,
  qUdhaarPayLater: "Dukanam meeku payment details pampistundi.",
  qUdhaarPaid: (amount) => (amount ? `Nenu dukananiki cheppanu. Dukanam payment confirm chestundi, appativaraku mee baaki maaradu. (${amount})` : "Nenu dukananiki cheppanu. Dukanam payment confirm chestundi, appativaraku mee baaki maaradu."),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "Shop lo pickup ani note chesamu.",
  fulfilDelivery: (address) => `${address} ki delivery ani note chesamu.`,
};

// NEEDS NATIVE-SPEAKER REVIEW: Malayalam copy below was drafted without a native-speaker check.
const malayalam: Templates = {
  needsName: "നമസ്കാരം! ഓർഡറിന് നിങ്ങളെ ഏത് പേരിൽ വിളിക്കണം?",
  askListEmpty: "ഇന്ന് എന്താണ് വേണ്ടത്? ലിസ്റ്റ് എഴുതൂ, വോയ്സ് മെസേജ് അയക്കൂ, അല്ലെങ്കിൽ ചീട്ടിന്റെ ഫോട്ടോ അയക്കൂ.",
  askListHints: (hints) => `ഇന്ന് എന്താണ് വേണ്ടത്? ഉദാഹരണത്തിന് ${hints.join(", ")} — എത്ര വേണം എന്ന് പറയൂ.`,
  askQty: (phrase) => `"${phrase}" എത്ര വേണം?`,
  askRename: (phrase) => `"${phrase}" ന് വേറെ പേര് എന്താണ്?`,
  askWhich: (phrase, options) => `"${phrase}" ന് ${options.join(" അല്ലെങ്കിൽ ")}? ഏതാണ് വേണ്ടത്?`,
  askConfirm: (phrase, option) => `"${phrase}" എന്നത് ${option} ആണോ ഉദ്ദേശിച്ചത്?`,
  unreadable: "കടയ്ക്ക് ഈ സന്ദേശം വായിക്കാൻ കഴിഞ്ഞില്ല. ദയവായി വീണ്ടും അയക്കൂ.",
  recheckAsk: "ഏത് സാധനമാണ് തെറ്റായത്? സാധനവും എത്ര വേണമെന്നും പറയൂ, അല്ലെങ്കിൽ ഫോട്ടോ നേരെ പിടിച്ച് വീണ്ടും അയക്കൂ.",
  recheckUnclear: "ഫോട്ടോ വ്യക്തമായി വായിക്കാൻ കഴിഞ്ഞില്ല. നേരെ പിടിച്ച് വീണ്ടും അയക്കൂ, അല്ലെങ്കിൽ ലിസ്റ്റ് ടൈപ്പ് ചെയ്യൂ.",
  recheckRebuilt: "കാർട്ട് ഫോട്ടോയിൽ നിന്ന് വീണ്ടും ഉണ്ടാക്കി. ഫോട്ടോയ്ക്ക് ശേഷം ചേർത്തതോ മാറ്റിയതോ വീണ്ടും പറയൂ.",
  rejectedStockTail: "കാറ്റലോഗിൽ കിട്ടി, പക്ഷേ ഇപ്പോൾ സ്റ്റോക്ക് ഇല്ല. ഓർഡർ ഹോൾഡിലാണ്.",
  total: "ആകെ",
  confirmUpiNote: "UPI ഡ്രാഫ്റ്റ് തയ്യാർ (പണം ഇതുവരെ വാങ്ങിയിട്ടില്ല):",
  confirmCounterNote: "ഓർഡർ ക്യാഷ് ഓൺ ഡെലിവറിക്ക് ഹോൾഡിലാണ്. ഡെലിവറി അല്ലെങ്കിൽ പിക്കപ്പ് സമയത്ത് പണം തരൂ.",
  // The native Counter / UPI question is appended by fallbackBody for payment_choice.
  paymentChoiceNote: "ചേർക്കാം/മാറ്റാം, അളവ് മാറ്റാം, സ്റ്റോക്ക് ഇല്ലാത്തത് ഒഴിവാക്കാം, അല്ലെങ്കിൽ “അതിന് പകരം …” എന്ന് എഴുതൂ.",
  itemFallback: "സാധനം",
  softEmpty: "ശരി.",
  softPrefix: (list) => `ശരി — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (സ്റ്റോക്ക് ഇല്ല)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (ചോദിച്ചത് ${asked})`,
  anythingElse: "വേറെ എന്തെങ്കിലും വേണോ, അതോ ബിൽ ചെയ്യട്ടേ?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` വേറെ ഓപ്ഷൻ: ${alts.join(" / ")} — “അതിന് പകരം …” എന്ന് എഴുതൂ.` : "";
    return `${qty} ${name} കിട്ടി, പക്ഷേ സ്റ്റോക്ക് ഇല്ല.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `നിങ്ങൾ ${qty} ${name} ചോദിച്ചു, ${fulfilled} തരാം. ${fulfilled} × ${price} = ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}.`,
  addMore: "ഇനിയും സാധനങ്ങൾ വേണമെങ്കിൽ പറയൂ, അല്ലെങ്കിൽ “മതി / ബിൽ ചെയ്യൂ” എന്ന് പറയൂ.",
  skippedLine: (phrase) => `ശ്രദ്ധിക്കുക: ${phrase} ചേർത്തിട്ടില്ല. വേണമെങ്കിൽ വീണ്ടും പറയൂ.`,
  askWhatElse: "ശരി, ഇനി എന്താണ് വേണ്ടത്? സാധനവും എത്ര വേണമെന്നും പറയൂ, അല്ലെങ്കിൽ “മതി / ബിൽ ചെയ്യൂ” എന്ന് പറയൂ.",
  billStillOpen: "ശരി, ബിൽ ഇപ്പോഴും തുറന്നിരിക്കുന്നു. സാധനം മാറ്റാം, അളവ് മാറ്റാം, അല്ലെങ്കിൽ ക്യാഷ് ഓൺ ഡെലിവറി / UPI തിരഞ്ഞെടുക്കൂ.",
  payAddRemove: "സാധനങ്ങൾ ചേർക്കാം/മാറ്റാം, അളവ് മാറ്റാം, അല്ലെങ്കിൽ ക്യാഷ് ഓൺ ഡെലിവറി / UPI പറയൂ.",
  paymentHeld: "നിങ്ങളുടെ ബിൽ ക്യാഷ് ഓൺ ഡെലിവറിക്ക് ഹോൾഡിലാണ്. ഡെലിവറി അല്ലെങ്കിൽ പിക്കപ്പ് സമയത്ത് പണം വാങ്ങും, ഇവിടെ അടയ്ക്കേണ്ടതില്ല.",
  paymentUpiPending: "നന്ദി. കട നിങ്ങളുടെ UPI പേയ്‌മെന്റ് സ്ഥിരീകരിച്ച് ബിൽ അടച്ചതായി രേഖപ്പെടുത്തും.",
  paymentNoBill: "ഇപ്പോൾ തുറന്ന ബിൽ ഒന്നുമില്ല. തയ്യാറാകുമ്പോൾ പുതിയ ലിസ്റ്റ് അയക്കൂ.",
  botConfirmingDone: "വേറെ എന്തെങ്കിലും വേണോ, അതോ ബിൽ ചെയ്യട്ടേ? “മതി / ബിൽ” എന്ന് പറയൂ, അല്ലെങ്കിൽ ഇനിയും സാധനങ്ങൾ ചേർക്കൂ.",
  botPayChoice: "ക്യാഷ് ഓൺ ഡെലിവറി അതോ UPI? ഇനിയും സാധനങ്ങൾ ചേർക്കാം.",
  botCancelDone: (count) => `ശരി — ${count} ഓർഡർ റദ്ദാക്കി. തയ്യാറാകുമ്പോൾ പുതിയ ലിസ്റ്റ് അയക്കൂ.`,
  botCancelNone: "തുറന്ന ഓർഡർ ഒന്നുമില്ല. തയ്യാറാകുമ്പോൾ ലിസ്റ്റ് അയക്കൂ.",
  tgShareButton: "എന്റെ ഫോൺ നമ്പർ പങ്കിടുക",
  tgAskPhone: "ലോഗിൻ ചെയ്യാൻ താഴെയുള്ള ബട്ടൺ അമർത്തി നിങ്ങളുടെ ഫോൺ നമ്പർ പങ്കിടൂ. നിങ്ങളുടെ സ്വന്തം നമ്പർ മാത്രമേ പ്രവർത്തിക്കൂ.",
  tgContactForeign: "ഈ നമ്പർ നിങ്ങളുടേതല്ല. താഴെയുള്ള ബട്ടൺ ഉപയോഗിച്ച് നിങ്ങളുടെ സ്വന്തം നമ്പർ പങ്കിടൂ.",
  tgContactBad: "ഈ നമ്പർ വായിക്കാനായില്ല. /login അയച്ച് വീണ്ടും ശ്രമിക്കൂ.",
  tgPhoneLinked: (name, masked) => `ലോഗിൻ ആയി, ${name}. ${masked} മായി ബന്ധിപ്പിച്ചു. ഈ ചാറ്റിലെ ഓർഡറുകൾ ഇനി നിങ്ങളുടെ അക്കൗണ്ടിലേക്ക് പോകും.`,
  tgPhoneSaved: (masked) => `${masked} സേവ് ചെയ്തു. ഈ നമ്പറിൽ മുൻപ് അക്കൗണ്ട് ഇല്ല, അതിനാൽ ഈ ചാറ്റിലെ ഓർഡറുകൾ ഈ നമ്പറോടെ പോകും.`,
  tgAlreadyIn: "നിങ്ങൾ ഇതിനകം ലോഗിൻ ചെയ്തിട്ടുണ്ട്. പുറത്തുപോകാൻ /logout അയക്കൂ.",
  tgBusy: "നിങ്ങളുടെ ഒരു ഓർഡർ ഇപ്പോഴും തുറന്നിരിക്കുന്നു. ആദ്യം അത് തീർക്കൂ അല്ലെങ്കിൽ /cancel അയക്കൂ, എന്നിട്ട് വീണ്ടും ശ്രമിക്കൂ.",
  tgPrivateOnly: "ലോഗിൻ സ്വകാര്യ ചാറ്റിൽ മാത്രമേ പ്രവർത്തിക്കൂ. ബോട്ടുമായി നേരിട്ടുള്ള ചാറ്റ് തുറന്ന് /login അയക്കൂ.",
  tgLogoutDone: "ലോഗൗട്ട് ആയി. ഇവിടെ ഓർഡർ ചെയ്യാം, പക്ഷേ അക്കൗണ്ടുമായി ബന്ധമുണ്ടാകില്ല.",
  tgNotLoggedIn: "ഇവിടെ ആരും ലോഗിൻ ചെയ്തിട്ടില്ല. ഓർഡർ ചെയ്യാം, അക്കൗണ്ട് ബന്ധിപ്പിക്കാൻ /login അയക്കൂ.",
  tgNewDone: "പുതിയ സംഭാഷണം തുടങ്ങി. നിങ്ങളുടെ ലിസ്റ്റ് അയക്കൂ.",
  tgNewOpen: "പുതിയ സംഭാഷണം തുടങ്ങി. നിങ്ങളുടെ മുൻ ഓർഡർ ഇപ്പോഴും തുറന്നിരിക്കുന്നു, ഒഴിവാക്കാൻ /cancel അയക്കൂ.",
  tgHelp: "BaatKhata കൗണ്ടർ തയ്യാറാണ്. നിങ്ങളുടെ ലിസ്റ്റ് അയക്കൂ, ഉദാ: Maggi 2 അല്ലെങ്കിൽ പാൽ 1L.\n\n/new പുതിയ സംഭാഷണം\n/login ഫോൺ നമ്പർ വഴി ലോഗിൻ\n/logout ഈ ചാറ്റിൽ നിന്ന് ലോഗൗട്ട്\n/language ഭാഷ മാറ്റുക, ഉദാ /language kannada\n/cancel തുറന്ന ഓർഡർ ഒഴിവാക്കുക\n/help ഈ സന്ദേശം",
  qStockIn: (name, qty, price) => `${name} ഉണ്ട്, ${qty} ലഭ്യമാണ്, ${price}.`,
  qStockOut: (name, subs) => `${name} ഇപ്പോൾ സ്റ്റോക്കിൽ ഇല്ല.${subs.length > 0 ? ` പകരം ${subs.join(" / ")} എടുക്കാം.` : ""}`,
  qNotFound: (phrase) => `"${phrase}" ഞങ്ങളുടെ ലിസ്റ്റിൽ കണ്ടില്ല.`,
  qPrice: (name, price, unit) => `${name} വില ${price}${unit ? ` / ${unit}` : ""}.`,
  qOptions: (kind, rows) => `${kind === "stock" ? "ഇവ ലഭ്യമാണ്:" : "ഇവയുടെ വില:"}\n${rows.join("\n")}`,
  qOfferAdd: "ഓർഡറിൽ ചേർക്കട്ടെ?",
  qOrderStatus: (status, total) =>
    ({
      open: `നിങ്ങളുടെ ഓർഡർ ഇപ്പോഴും തുറന്നിരിക്കുന്നു, ബിൽ ആയിട്ടില്ല. ഇതുവരെ ${total}.`,
      bill: `നിങ്ങളുടെ ${total} ബിൽ തയ്യാറാണ്. ക്യാഷ് ഓൺ ഡെലിവറി അല്ലെങ്കിൽ UPI തിരഞ്ഞെടുക്കൂ.`,
      held: `നിങ്ങളുടെ ${total} ഓർഡർ ക്യാഷ് ഓൺ ഡെലിവറിക്ക് ഹോൾഡിലാണ്. ഡെലിവറി അല്ലെങ്കിൽ പിക്കപ്പ് സമയത്ത് പണം നൽകൂ.`,
      upi: `നിങ്ങളുടെ ${total} UPI ഡ്രാഫ്റ്റ് തയ്യാറാണ്. പണം എത്തിയാൽ കട സ്ഥിരീകരിക്കും.`,
      confirmed: `കട നിങ്ങളുടെ ${total} ഓർഡർ സ്ഥിരീകരിച്ചു.`,
      paid: `നിങ്ങളുടെ ${total} ഓർഡർ അടച്ചു. നന്ദി.`,
      rejected: `നിങ്ങളുടെ ഓർഡർ സ്വീകരിക്കാൻ കഴിഞ്ഞില്ല. കടയിൽ ചോദിക്കൂ.`,
      cancelled: `നിങ്ങളുടെ ${total} ഓർഡർ റദ്ദാക്കി.`,
    })[status],
  qNoOrder: "ഇപ്പോൾ നിങ്ങളുടെ ഓർഡർ ഒന്നും കാണുന്നില്ല. ലിസ്റ്റ് അയക്കൂ.",
  qHours: (hours) => `കടയുടെ സമയം: ${hours}.`,
  qHoursUnknown: "കട ഇതുവരെ സമയം പറഞ്ഞിട്ടില്ല. കൗണ്ടറിൽ ചോദിക്കൂ.",
  qUdhaar: (amount) => `നിങ്ങളുടെ ഉധാർ ബാക്കി ${amount} ആണ്.`,
  qUdhaarClear: "നിങ്ങൾക്ക് ഉധാർ ബാക്കി ഇല്ല.",
  qUdhaarLogin: "ഉധാർ കാണാൻ ആദ്യം ലോഗിൻ ചെയ്യൂ.",
  qUdhaarRecent: "സമീപകാല എൻട്രികൾ (+ ഉധാർ, - പേയ്മെന്റ്):",
  qUdhaarPay: (link) => `UPI വഴി അടയ്ക്കാൻ ഈ ലിങ്ക് തുറക്കൂ: ${link}`,
  qUdhaarPayLater: "കട നിങ്ങൾക്ക് പേയ്മെന്റ് വിവരങ്ങൾ അയയ്ക്കും.",
  qUdhaarPaid: (amount) => (amount ? `ഞാൻ കടയെ അറിയിച്ചിട്ടുണ്ട്. കട പേയ്മെന്റ് സ്ഥിരീകരിക്കും, അതുവരെ നിങ്ങളുടെ ബാക്കി മാറില്ല. (${amount})` : "ഞാൻ കടയെ അറിയിച്ചിട്ടുണ്ട്. കട പേയ്മെന്റ് സ്ഥിരീകരിക്കും, അതുവരെ നിങ്ങളുടെ ബാക്കി മാറില്ല."),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "കടയിൽ നിന്ന് പിക്കപ്പ് എന്ന് രേഖപ്പെടുത്തി.",
  fulfilDelivery: (address) => `${address} ലേക്ക് ഡെലിവറി എന്ന് രേഖപ്പെടുത്തി.`,
};

// NEEDS NATIVE-SPEAKER REVIEW: Malayalam in Latin script (Manglish) copy below was drafted without a native-speaker check.
const malayalish: Templates = {
  needsName: "Namaskaram! Order inu ningale ethu peril vilikkanam?",
  askListEmpty: "Innu enthaanu venam? List ezhuthu, voice note ayakku, allenkil chit photo ayakku.",
  askListHints: (hints) => `Innu enthaanu venam? Njangalude kayyil ${hints.join(", ")} und. Ethra venam ennu parayu.`,
  askQty: (phrase) => `"${phrase}" ethra venam?`,
  askRename: (phrase) => `"${phrase}" inu vere peru enthaanu?`,
  askWhich: (phrase, options) => `"${phrase}" inu ${options.join(" allenkil ")}? Ethaanu venam?`,
  askConfirm: (phrase, option) => `"${phrase}" ennathu ${option} aano uddheshichathu?`,
  unreadable: "Kadaykku ee message vaayikkan kazhinjilla. Dayavayi veendum ayakku.",
  recheckAsk: "Ethu item aanu thettu? Item-um ethra venam ennum paranju tharoo, allenkil photo neraye pidichu veendum ayakku.",
  recheckUnclear: "Photo vyakthamayi vaayikkan kazhinjilla. Neraye pidichu veendum ayakku, allenkil list type cheyyu.",
  recheckRebuilt: "Cart photo-yil ninnu veendum undakki. Photo kazhinju cherthathum mattiyathum veendum parayu.",
  rejectedStockTail: "Catalogue il kitti, pakshe ippol stock illa. Order hold il aanu, venam enkil vere item parayu.",
  total: "Total",
  confirmUpiNote: "UPI draft ready (panam ithuvare vaangiyittilla):",
  confirmCounterNote: "Order cash on delivery ku hold il aanu, delivery allenkil pickup samayath pay cheyyu.",
  // The native Counter / UPI question is appended by fallbackBody for payment_choice.
  paymentChoiceNote: 'Items cherkkam/maattam, qty maattam, stock illathathu ozhivakkam, allenkil "athinu pakaram …" ennu ezhuthu.',
  itemFallback: "item",
  softEmpty: "Sheri.",
  softPrefix: (list) => `Sheri — ${list}.`,
  softHold: (qty, name) => `${qty} ${name} (stock illa)`,
  softPart: (fulfilled, name, asked) => `${fulfilled} ${name} (chodichathu ${asked})`,
  anythingElse: "Vere enthenkilum venamo, allenkil bill cheyyatte?",
  lineHold: (qty, name, alts) => {
    const hint = alts.length > 0 ? ` Vere option: ${alts.join(" / ")} — "athinu pakaram …" ennu ezhuthu.` : "";
    return `${qty} ${name} kitti, pakshe stock illa.${hint}`;
  },
  linePart: (qty, name, fulfilled, price, total) =>
    `Ningal ${qty} ${name} chodichu, ${fulfilled} tharam. ${fulfilled} × ${price} = ${total}.`,
  lineAccept: (qty, name, price, total) => `${qty} ${name} × ${price} = ${total}.`,
  addMore: "Iniyum venam enkil parayu, allenkil “mathi / bill cheyyu” ennu parayu.",
  skippedLine: (phrase) => `Sradhikkuka: ${phrase} cherthittilla. Venamenkil veendum parayu.`,
  askWhatElse: "Sheri, ini enthaanu venam? Saadhanavum ethra venamennum parayu, allenkil “mathi / bill cheyyu” ennu parayu.",
  billStillOpen: "Sheri, bill ippozhum open aanu. Item maattam, qty maattam, allenkil Cash on delivery / UPI therthedukku.",
  payAddRemove: "Items cherkku/maattu, qty maattu, allenkil Cash on delivery / UPI parayu.",
  paymentHeld: "Ningalude bill cash on delivery ku hold aanu. Delivery allenkil pickup samayath panam vangum, ivide pay cheyyendathilla.",
  paymentUpiPending: "Nanni. Kada ningalude UPI payment confirm cheythu bill paid ennu mark cheyyum.",
  paymentNoBill: "Ippol open bill onnum illa. Ready aakumbol puthiya list ayakku.",
  botConfirmingDone: "Vere enthenkilum venamo, allenkil bill cheyyatte? “Mathi / bill” ennu parayu, allenkil iniyum items cherkku.",
  botPayChoice: "Cash on delivery tharamo atho UPI? Iniyum items cherkkam.",
  botCancelDone: (count) => `Sheri — ${count} open order cancel aayi. Ready aakumbol puthiya list ayakku.`,
  botCancelNone: "Open order onnum illa. Ready aakumbol list ayakku.",
  tgShareButton: "Ente phone number share cheyyuka",
  tgAskPhone: "Login cheyyan thazhe ulla button amarthi ningalude phone number share cheyyu. Ningalude swantham number mathram pravarthikkum.",
  tgContactForeign: "Ee number ningaludethalla. Thazhe ulla button upayogichu ningalude swantham number share cheyyu.",
  tgContactBad: "Ee number vayikkan kazhinjilla. /login ayachu veendum shramikku.",
  tgPhoneLinked: (name, masked) => `Login aayi, ${name}. ${masked} aayi bandhippichu. Ee chat ile orderukal ini ningalude account ilekku pokum.`,
  tgPhoneSaved: (masked) => `${masked} save cheythu. Ee numberil munpu account illa, athinal ee chat ile orderukal ee numberode pokum.`,
  tgAlreadyIn: "Ningal already login cheythittund. Purathu pokan /logout ayakku.",
  tgBusy: "Ningalude oru order ippozhum open aanu. Aadyam athu theerkku allenkil /cancel ayakku, ennittu veendum shramikku.",
  tgPrivateOnly: "Login private chat il mathrame work cheyyu. Bot nodu direct chat thurannu /login ayakku.",
  tgLogoutDone: "Logout aayi. Ivide order cheyyam, pakshe account aayi bandham undakilla.",
  tgNotLoggedIn: "Ivide aarum login cheythittilla. Order cheyyam, account bandhippikkan /login ayakku.",
  tgNewDone: "Puthiya samsaaram thudangi. Ningalude list ayakku.",
  tgNewOpen: "Puthiya samsaaram thudangi. Ningalude mumbathe order ippozhum open aanu, ozhivaakkan /cancel ayakku.",
  tgHelp: "BaatKhata Counter ready aanu. Ningalude shopping list ayakku, udaharanam Maggi 2 allenkil paal 1L.\n\n/new puthiya samsaaram\n/login phone number vazhi login\n/logout ee chat il ninnu logout\n/language bhasha maattuka, udaharanam /language kannada\n/cancel open order ozhivaakkuka\n/help ee message",
  qStockIn: (name, qty, price) => `${name} und, stock il ${qty} und, ${price}.`,
  qStockOut: (name, subs) => `${name} ippol stock il illa.${subs.length > 0 ? ` Pakaram ${subs.join(" / ")} edukkam.` : ""}`,
  qNotFound: (phrase) => `"${phrase}" njangalude list il kandilla.`,
  qPrice: (name, price, unit) => `${name} vila ${price}${unit ? ` / ${unit}` : ""}.`,
  qOptions: (kind, rows) => `${kind === "stock" ? "Ivayundu:" : "Ivayude vila:"}\n${rows.join("\n")}`,
  qOfferAdd: "Order il cherkkatte?",
  qOrderStatus: (status, total) =>
    ({
      open: `Ningalude order ippozhum open aanu, bill aayittilla. Ithuvare ${total}.`,
      bill: `Ningalude ${total} bill ready aanu. Cash on delivery allenkil UPI therthedukku.`,
      held: `Ningalude ${total} order cash on delivery ku hold aanu. Delivery allenkil pickup samayath pay cheyyu.`,
      upi: `Ningalude ${total} UPI draft ready aanu. Panam ethiyal kada confirm cheyyum.`,
      confirmed: `Kada ningalude ${total} order confirm cheythu.`,
      paid: `Ningalude ${total} order paid aayi. Nanni.`,
      rejected: `Ningalude order sweekarikkan kazhinjilla. Kadayil chodikku.`,
      cancelled: `Ningalude ${total} order cancel aayi.`,
    })[status],
  qNoOrder: "Ippol ningalude order onnum kaanunnilla. List ayakku.",
  qHours: (hours) => `Kadayude samayam: ${hours}.`,
  qHoursUnknown: "Kada ithuvare samayam paranjittilla. Counter il chodikku.",
  qUdhaar: (amount) => `Ningalude udhaar baaki ${amount} aanu.`,
  qUdhaarClear: "Ningalkku udhaar baaki illa.",
  qUdhaarLogin: "Udhaar kaanan aadyam login cheyyu.",
  qUdhaarRecent: "Sameepa entries (+ udhaar, - payment):",
  qUdhaarPay: (link) => `UPI vazhi adakkan ee link thurakku: ${link}`,
  qUdhaarPayLater: "Kada ningalkku payment vivarangal ayakkum.",
  qUdhaarPaid: (amount) => (amount ? `Njan kadaye ariyichittund. Kada payment confirm cheyyum, athuvare ningalude baaki maarilla. (${amount})` : "Njan kadaye ariyichittund. Kada payment confirm cheyyum, athuvare ningalude baaki maarilla."),
  // NEEDS NATIVE-SPEAKER REVIEW.
  fulfilPickup: "Kadayil ninnu pickup ennu note cheythu.",
  fulfilDelivery: (address) => `${address} ilekku delivery ennu note cheythu.`,
};

const TABLE: Record<TemplateLanguage, Templates> = {
  en: english,
  hinglish,
  hi: hindi,
  kn: kannada,
  kanglish,
  ta: tamil,
  tanglish,
  te: telugu,
  telgish,
  ml: malayalam,
  malayalish,
};

export function isTemplateLanguage(language: LanguageId): language is TemplateLanguage {
  return language in TABLE;
}

/** Table for a language. Languages without their own copy get Hinglish. */
export function templatesFor(language: LanguageId): Templates {
  return isTemplateLanguage(language) ? TABLE[language] : hinglish;
}
