/**
 * Daily brief copy, one table per owner reply language (the same 11 as the Settings select).
 * Every number and name is passed in already formatted by lib/daily-brief.ts: no model call, no maths here.
 * Digits stay ASCII and rupee amounts keep the "₹" sign in every language so lib/owner-money-check.ts can verify them.
 *
 * NEEDS NATIVE-SPEAKER REVIEW for every non-English table (Hindi, Hinglish, Kannada, Kanglish, Tamil, Tanglish,
 * Telugu, Telgish, Malayalam, Malayalish). Wording is plain shop talk; a native speaker should tune it.
 */
import type { ChatLanguagePreference } from "./chat-language-preference";

export type BriefTexts = {
  head: (shop: string, day: string) => string;
  sales: (orders: number, units: number, value: string) => string;
  noSales: string;
  paid: string;
  held: string;
  credit: string;
  /** Counter profit (sales minus cost of goods). */
  margin: (value: string, percent: string) => string;
  /** Expenses and Actual profit (Counter profit minus expenses), shown right after the Counter profit line. */
  actualProfit: (expenses: string, actual: string) => string;
  marginMissing: (n: number) => string;
  marginEstimated: (n: number) => string;
  lowStock: (n: number, names: string) => string;
  outOfStock: (n: number, names: string) => string;
  reorderDrafts: (n: number) => string;
  poOpen: (n: number) => string;
  waiting: (n: number, value: string) => string;
  udhaar: (total: string, customers: number) => string;
  udhaarOverdue: (n: number) => string;
  udhaarTop: (list: string) => string;
  vendorsOwed: (total: string, vendors: number) => string;
  vendorsOverdue: (value: string) => string;
  vendorsSoon: (list: string) => string;
  unmatched: (list: string) => string;
  quiet: string;
  /** The shop UPI ID is missing or still the placeholder. */
  upiMissing: string;
};

const en: BriefTexts = {
  head: (shop, day) => `${shop}: brief for ${day}`,
  sales: (orders, units, value) => `Sales: ${orders} order${orders === 1 ? "" : "s"}, ${units} unit${units === 1 ? "" : "s"}, ${value}.`,
  noSales: "Sales: no orders.",
  paid: "Paid",
  held: "Held",
  credit: "On credit",
  margin: (value, percent) => `Counter profit (sales minus cost of goods): ${value} (${percent}%) where cost is set.`,
  actualProfit: (expenses, actual) => `Expenses: ${expenses}. Actual profit (Counter profit minus expenses): ${actual}.`,
  marginMissing: (n) => `${n} SKU${n === 1 ? "" : "s"} have no cost price, so margin is partial.`,
  marginEstimated: (n) => `${n} SKU${n === 1 ? "" : "s"} use an estimated cost (85% of price), so margin is an estimate.`,
  lowStock: (n, names) => `Low stock (${n}): ${names}.`,
  outOfStock: (n, names) => `Out of stock (${n}): ${names}.`,
  reorderDrafts: (n) => `Reorder drafts waiting for your approval: ${n}.`,
  poOpen: (n) => `Purchase orders waiting for delivery: ${n}.`,
  waiting: (n, value) => `Orders waiting for payment: ${n} (${value}).`,
  udhaar: (total, customers) => `Udhaar to collect: ${total} from ${customers} customer${customers === 1 ? "" : "s"}.`,
  udhaarOverdue: (n) => `${n} of them owe for more than 30 days.`,
  udhaarTop: (list) => `Biggest: ${list}.`,
  vendorsOwed: (total, vendors) => `You owe vendors: ${total} (${vendors} vendor${vendors === 1 ? "" : "s"}).`,
  vendorsOverdue: (value) => `Overdue: ${value}.`,
  vendorsSoon: (list) => `Due in the next 3 days: ${list}.`,
  unmatched: (list) => `Phrases we could not match: ${list}. Teach them in the owner desk.`,
  quiet: "Nothing needs your attention today.",
  upiMissing: "Shop UPI ID is not set, so customer UPI payments cannot reach you. Add it in Settings.",
};

const hinglish: BriefTexts = {
  head: (shop, day) => `${shop}: ${day} ka brief`,
  sales: (orders, units, value) => `Bikri: ${orders} order, ${units} unit, ${value}.`,
  noSales: "Bikri: koi order nahi.",
  paid: "Paid",
  held: "Held",
  credit: "Udhaar par",
  margin: (value, percent) => `Counter profit (bikri minus maal ki cost): ${value} (${percent}%), jahan cost set hai.`,
  actualProfit: (expenses, actual) => `Kharcha: ${expenses}. Actual profit (Counter profit minus kharcha): ${actual}.`,
  marginMissing: (n) => `${n} SKU ka cost price nahi hai, isliye margin adhoora hai.`,
  marginEstimated: (n) => `${n} SKU ka cost estimate hai (price ka 85%), isliye margin andaza hai.`,
  lowStock: (n, names) => `Stock kam (${n}): ${names}.`,
  outOfStock: (n, names) => `Stock khatam (${n}): ${names}.`,
  reorderDrafts: (n) => `Aapki approval ke liye reorder draft: ${n}.`,
  poOpen: (n) => `Delivery ka intezaar karte purchase order: ${n}.`,
  waiting: (n, value) => `Payment ka intezaar karte order: ${n} (${value}).`,
  udhaar: (total, customers) => `Udhaar milna hai: ${total}, ${customers} customer se.`,
  udhaarOverdue: (n) => `Inme se ${n} ka 30 din se zyada ho gaya.`,
  udhaarTop: (list) => `Sabse bada: ${list}.`,
  vendorsOwed: (total, vendors) => `Vendors ko dena hai: ${total} (${vendors} vendor).`,
  vendorsOverdue: (value) => `Overdue: ${value}.`,
  vendorsSoon: (list) => `Agle 3 din mein due: ${list}.`,
  unmatched: (list) => `Jo phrases match nahi hue: ${list}. Owner desk mein sikha dein.`,
  quiet: "Aaj kuch dhyan dene layak nahi hai.",
  upiMissing: "Shop ka UPI ID set nahi hai, isliye customer ka UPI payment aap tak nahi pahunchega. Settings mein daal do.",
};

const hi: BriefTexts = {
  head: (shop, day) => `${shop}: ${day} का ब्रीफ`,
  sales: (orders, units, value) => `बिक्री: ${orders} ऑर्डर, ${units} यूनिट, ${value}।`,
  noSales: "बिक्री: कोई ऑर्डर नहीं।",
  paid: "भुगतान हुआ",
  held: "रुका हुआ",
  credit: "उधार पर",
  margin: (value, percent) => `काउंटर प्रॉफ़िट (बिक्री घटा माल की कॉस्ट): ${value} (${percent}%), जहाँ कॉस्ट दर्ज है।`,
  actualProfit: (expenses, actual) => `खर्च: ${expenses}। एक्चुअल प्रॉफ़िट (काउंटर प्रॉफ़िट घटा खर्च): ${actual}।`,
  marginMissing: (n) => `${n} SKU की कॉस्ट कीमत नहीं है, इसलिए मार्जिन अधूरा है।`,
  marginEstimated: (n) => `${n} SKU की कॉस्ट अनुमानित है (कीमत का 85%), इसलिए मार्जिन अंदाज़ा है।`,
  lowStock: (n, names) => `स्टॉक कम (${n}): ${names}।`,
  outOfStock: (n, names) => `स्टॉक खत्म (${n}): ${names}।`,
  reorderDrafts: (n) => `आपकी मंज़ूरी के लिए रीऑर्डर ड्राफ्ट: ${n}।`,
  poOpen: (n) => `डिलीवरी का इंतज़ार करते परचेज़ ऑर्डर: ${n}।`,
  waiting: (n, value) => `भुगतान का इंतज़ार करते ऑर्डर: ${n} (${value})।`,
  udhaar: (total, customers) => `उधार वसूलना है: ${total}, ${customers} ग्राहकों से।`,
  udhaarOverdue: (n) => `इनमें से ${n} का 30 दिन से ज़्यादा हो गया।`,
  udhaarTop: (list) => `सबसे बड़ा: ${list}।`,
  vendorsOwed: (total, vendors) => `वेंडरों को देना है: ${total} (${vendors} वेंडर)।`,
  vendorsOverdue: (value) => `देय तिथि निकल चुकी: ${value}।`,
  vendorsSoon: (list) => `अगले 3 दिन में देय: ${list}।`,
  unmatched: (list) => `जो शब्द मैच नहीं हुए: ${list}। ओनर डेस्क में सिखा दें।`,
  quiet: "आज किसी चीज़ पर ध्यान देने की ज़रूरत नहीं है।",
  upiMissing: "दुकान का UPI ID सेट नहीं है, इसलिए ग्राहकों का UPI भुगतान आप तक नहीं पहुँचेगा। Settings में जोड़ें।",
};

const kn: BriefTexts = {
  head: (shop, day) => `${shop}: ${day} ರ ಬ್ರೀಫ್`,
  sales: (orders, units, value) => `ಮಾರಾಟ: ${orders} ಆರ್ಡರ್, ${units} ಯೂನಿಟ್, ${value}.`,
  noSales: "ಮಾರಾಟ: ಯಾವುದೇ ಆರ್ಡರ್ ಇಲ್ಲ.",
  paid: "ಪಾವತಿಯಾಗಿದೆ",
  held: "ತಡೆಹಿಡಿದಿದೆ",
  credit: "ಸಾಲದಲ್ಲಿ",
  margin: (value, percent) => `ಕೌಂಟರ್ ಪ್ರಾಫಿಟ್ (ಮಾರಾಟ ಮೈನಸ್ ಸರಕಿನ ಕಾಸ್ಟ್): ${value} (${percent}%), ಕಾಸ್ಟ್ ಇರುವ ಕಡೆ.`,
  actualProfit: (expenses, actual) => `ಖರ್ಚು: ${expenses}. ಆಕ್ಚುಯಲ್ ಪ್ರಾಫಿಟ್ (ಕೌಂಟರ್ ಪ್ರಾಫಿಟ್ ಮೈನಸ್ ಖರ್ಚು): ${actual}.`,
  marginMissing: (n) => `${n} SKU ಗೆ ಕಾಸ್ಟ್ ಬೆಲೆ ಇಲ್ಲ, ಹಾಗಾಗಿ ಮಾರ್ಜಿನ್ ಅಪೂರ್ಣ.`,
  marginEstimated: (n) => `${n} SKU ಗೆ ಅಂದಾಜು ಕಾಸ್ಟ್ ಬಳಸಲಾಗಿದೆ (ಬೆಲೆಯ 85%), ಹಾಗಾಗಿ ಮಾರ್ಜಿನ್ ಅಂದಾಜು.`,
  lowStock: (n, names) => `ಸ್ಟಾಕ್ ಕಡಿಮೆ (${n}): ${names}.`,
  outOfStock: (n, names) => `ಸ್ಟಾಕ್ ಖಾಲಿ (${n}): ${names}.`,
  reorderDrafts: (n) => `ನಿಮ್ಮ ಅನುಮೋದನೆಗಾಗಿ ರೀಆರ್ಡರ್ ಡ್ರಾಫ್ಟ್: ${n}.`,
  poOpen: (n) => `ಡೆಲಿವರಿಗಾಗಿ ಕಾಯುತ್ತಿರುವ ಪರ್ಚೇಸ್ ಆರ್ಡರ್: ${n}.`,
  waiting: (n, value) => `ಪಾವತಿಗಾಗಿ ಕಾಯುತ್ತಿರುವ ಆರ್ಡರ್: ${n} (${value}).`,
  udhaar: (total, customers) => `ಉದಾರಿ ವಸೂಲಿ: ${total}, ${customers} ಗ್ರಾಹಕರಿಂದ.`,
  udhaarOverdue: (n) => `ಇವರಲ್ಲಿ ${n} ಮಂದಿಯದು 30 ದಿನಕ್ಕಿಂತ ಹೆಚ್ಚು ಆಗಿದೆ.`,
  udhaarTop: (list) => `ಅತಿ ದೊಡ್ಡದು: ${list}.`,
  vendorsOwed: (total, vendors) => `ವೆಂಡರ್‌ಗಳಿಗೆ ಕೊಡಬೇಕು: ${total} (${vendors} ವೆಂಡರ್).`,
  vendorsOverdue: (value) => `ಬಾಕಿ ದಿನಾಂಕ ಮೀರಿದೆ: ${value}.`,
  vendorsSoon: (list) => `ಮುಂದಿನ 3 ದಿನಗಳಲ್ಲಿ ಕೊಡಬೇಕು: ${list}.`,
  unmatched: (list) => `ಹೊಂದಾಣಿಕೆಯಾಗದ ಪದಗಳು: ${list}. ಓನರ್ ಡೆಸ್ಕ್‌ನಲ್ಲಿ ಕಲಿಸಿ.`,
  quiet: "ಇಂದು ಗಮನ ಕೊಡಬೇಕಾದದ್ದು ಏನೂ ಇಲ್ಲ.",
  upiMissing: "ಅಂಗಡಿಯ UPI ID ಹಾಕಿಲ್ಲ, ಆದ್ದರಿಂದ ಗ್ರಾಹಕರ UPI ಪಾವತಿ ನಿಮಗೆ ತಲುಪುವುದಿಲ್ಲ. Settings ನಲ್ಲಿ ಸೇರಿಸಿ.",
};

const kanglish: BriefTexts = {
  head: (shop, day) => `${shop}: ${day} brief`,
  sales: (orders, units, value) => `Maaraata: ${orders} order, ${units} unit, ${value}.`,
  noSales: "Maaraata: yaava order illa.",
  paid: "Paid",
  held: "Held",
  credit: "Saalada mele",
  margin: (value, percent) => `Counter profit (maarata minus saramu cost): ${value} (${percent}%), cost ittiruva kade.`,
  actualProfit: (expenses, actual) => `Kharchu: ${expenses}. Actual profit (Counter profit minus kharchu): ${actual}.`,
  marginMissing: (n) => `${n} SKU ge cost price illa, aagi margin apoorna.`,
  marginEstimated: (n) => `${n} SKU ge andaaju cost balasalaagide (belege 85%), aagi margin andaaju.`,
  lowStock: (n, names) => `Stock kadime (${n}): ${names}.`,
  outOfStock: (n, names) => `Stock khaali (${n}): ${names}.`,
  reorderDrafts: (n) => `Nimma approval gaagi reorder draft: ${n}.`,
  poOpen: (n) => `Delivery gaagi kaayuttiruva purchase order: ${n}.`,
  waiting: (n, value) => `Payment gaagi kaayuttiruva order: ${n} (${value}).`,
  udhaar: (total, customers) => `Udhaar baakki: ${total}, ${customers} customer inda.`,
  udhaarOverdue: (n) => `Ivarolage ${n} jana 30 dinakkinta hechchu aagide.`,
  udhaarTop: (list) => `Athi doddadu: ${list}.`,
  vendorsOwed: (total, vendors) => `Vendor gale ge kodabeku: ${total} (${vendors} vendor).`,
  vendorsOverdue: (value) => `Overdue: ${value}.`,
  vendorsSoon: (list) => `Mundina 3 dinagalalli due: ${list}.`,
  unmatched: (list) => `Match aagada padagalu: ${list}. Owner desk alli kalisi.`,
  quiet: "Indu gamana kodabekaada vishaya yenu illa.",
  upiMissing: "Angadi UPI ID haakilla, aadre customer UPI payment nimage talupuvudilla. Settings alli haaki.",
};

const ta: BriefTexts = {
  head: (shop, day) => `${shop}: ${day} சுருக்கம்`,
  sales: (orders, units, value) => `விற்பனை: ${orders} ஆர்டர், ${units} யூனிட், ${value}.`,
  noSales: "விற்பனை: ஆர்டர் இல்லை.",
  paid: "செலுத்தப்பட்டது",
  held: "நிலுவையில்",
  credit: "கடனில்",
  margin: (value, percent) => `கவுண்டர் ப்ராஃபிட் (விற்பனை கழித்தல் பொருள் செலவு): ${value} (${percent}%), செலவு பதிவான இடங்களில்.`,
  actualProfit: (expenses, actual) => `செலவுகள்: ${expenses}. ஆக்சுவல் ப்ராஃபிட் (கவுண்டர் ப்ராஃபிட் கழித்தல் செலவுகள்): ${actual}.`,
  marginMissing: (n) => `${n} SKU க்கு செலவு விலை இல்லை, அதனால் மார்ஜின் முழுமையற்றது.`,
  marginEstimated: (n) => `${n} SKU க்கு மதிப்பீட்டு செலவு (விலையின் 85%), அதனால் மார்ஜின் மதிப்பீடு.`,
  lowStock: (n, names) => `ஸ்டாக் குறைவு (${n}): ${names}.`,
  outOfStock: (n, names) => `ஸ்டாக் இல்லை (${n}): ${names}.`,
  reorderDrafts: (n) => `உங்கள் ஒப்புதலுக்கு காத்திருக்கும் ரீஆர்டர் வரைவு: ${n}.`,
  poOpen: (n) => `டெலிவரிக்கு காத்திருக்கும் கொள்முதல் ஆர்டர்: ${n}.`,
  waiting: (n, value) => `பணம் செலுத்த காத்திருக்கும் ஆர்டர்: ${n} (${value}).`,
  udhaar: (total, customers) => `வசூலிக்க வேண்டிய கடன்: ${total}, ${customers} வாடிக்கையாளர்களிடம்.`,
  udhaarOverdue: (n) => `இவர்களில் ${n} பேருக்கு 30 நாளுக்கு மேல் ஆகிறது.`,
  udhaarTop: (list) => `அதிகம்: ${list}.`,
  vendorsOwed: (total, vendors) => `விற்பனையாளர்களுக்கு தர வேண்டியது: ${total} (${vendors} பேர்).`,
  vendorsOverdue: (value) => `தாமதமானது: ${value}.`,
  vendorsSoon: (list) => `அடுத்த 3 நாளில் செலுத்த வேண்டியது: ${list}.`,
  unmatched: (list) => `பொருந்தாத சொற்கள்: ${list}. ஓனர் டெஸ்க்கில் கற்றுக்கொடுங்கள்.`,
  quiet: "இன்று கவனிக்க வேண்டியது எதுவும் இல்லை.",
  upiMissing: "கடையின் UPI ID அமைக்கப்படவில்லை, அதனால் வாடிக்கையாளரின் UPI பணம் உங்களுக்கு வராது. Settings இல் சேர்க்கவும்.",
};

const tanglish: BriefTexts = {
  head: (shop, day) => `${shop}: ${day} brief`,
  sales: (orders, units, value) => `Vikkanai: ${orders} order, ${units} unit, ${value}.`,
  noSales: "Vikkanai: order illa.",
  paid: "Paid",
  held: "Held",
  credit: "Kadanil",
  margin: (value, percent) => `Counter profit (vikkanai minus porul cost): ${value} (${percent}%), cost irukkura idathil.`,
  actualProfit: (expenses, actual) => `Selavu: ${expenses}. Actual profit (Counter profit minus selavu): ${actual}.`,
  marginMissing: (n) => `${n} SKU-kku cost price illa, so margin muzhusu illa.`,
  marginEstimated: (n) => `${n} SKU-kku mathippu cost (price-il 85%), so margin oru andhaasam.`,
  lowStock: (n, names) => `Stock kuraivu (${n}): ${names}.`,
  outOfStock: (n, names) => `Stock illa (${n}): ${names}.`,
  reorderDrafts: (n) => `Ungal approval-ukku kaathirukkum reorder draft: ${n}.`,
  poOpen: (n) => `Delivery-kku kaathirukkum purchase order: ${n}.`,
  waiting: (n, value) => `Payment-kku kaathirukkum order: ${n} (${value}).`,
  udhaar: (total, customers) => `Vasool pannanum udhaar: ${total}, ${customers} customer kitta.`,
  udhaarOverdue: (n) => `Ivangalil ${n} perukku 30 naalukku mela aachu.`,
  udhaarTop: (list) => `Athigam: ${list}.`,
  vendorsOwed: (total, vendors) => `Vendor-kku tharanum: ${total} (${vendors} vendor).`,
  vendorsOverdue: (value) => `Overdue: ${value}.`,
  vendorsSoon: (list) => `Adutha 3 naalil due: ${list}.`,
  unmatched: (list) => `Match aagaatha sollgal: ${list}. Owner desk-la kathukkodunga.`,
  quiet: "Inru gavanikka onnum illa.",
  upiMissing: "Kadai UPI ID set pannala, athanaala customer UPI payment ungalukku varaadhu. Settings la podunga.",
};

const te: BriefTexts = {
  head: (shop, day) => `${shop}: ${day} బ్రీఫ్`,
  sales: (orders, units, value) => `అమ్మకాలు: ${orders} ఆర్డర్, ${units} యూనిట్, ${value}.`,
  noSales: "అమ్మకాలు: ఆర్డర్లు లేవు.",
  paid: "చెల్లించారు",
  held: "ఆపి ఉంచారు",
  credit: "అప్పుపై",
  margin: (value, percent) => `కౌంటర్ ప్రాఫిట్ (అమ్మకాలు మైనస్ సరుకు కాస్ట్): ${value} (${percent}%), కాస్ట్ ఉన్న చోట.`,
  actualProfit: (expenses, actual) => `ఖర్చులు: ${expenses}. యాక్చువల్ ప్రాఫిట్ (కౌంటర్ ప్రాఫిట్ మైనస్ ఖర్చులు): ${actual}.`,
  marginMissing: (n) => `${n} SKU కి కాస్ట్ ధర లేదు, కాబట్టి మార్జిన్ అసంపూర్ణం.`,
  marginEstimated: (n) => `${n} SKU కి అంచనా కాస్ట్ వాడారు (ధరలో 85%), కాబట్టి మార్జిన్ అంచనా.`,
  lowStock: (n, names) => `స్టాక్ తక్కువ (${n}): ${names}.`,
  outOfStock: (n, names) => `స్టాక్ లేదు (${n}): ${names}.`,
  reorderDrafts: (n) => `మీ ఆమోదం కోసం వేచి ఉన్న రీఆర్డర్ డ్రాఫ్ట్: ${n}.`,
  poOpen: (n) => `డెలివరీ కోసం వేచి ఉన్న పర్చేజ్ ఆర్డర్: ${n}.`,
  waiting: (n, value) => `చెల్లింపు కోసం వేచి ఉన్న ఆర్డర్: ${n} (${value}).`,
  udhaar: (total, customers) => `వసూలు చేయాల్సిన అప్పు: ${total}, ${customers} కస్టమర్ల నుండి.`,
  udhaarOverdue: (n) => `వీరిలో ${n} మందికి 30 రోజులకు మించింది.`,
  udhaarTop: (list) => `అత్యధికం: ${list}.`,
  vendorsOwed: (total, vendors) => `వెండర్లకు ఇవ్వాల్సింది: ${total} (${vendors} వెండర్).`,
  vendorsOverdue: (value) => `గడువు దాటింది: ${value}.`,
  vendorsSoon: (list) => `వచ్చే 3 రోజుల్లో గడువు: ${list}.`,
  unmatched: (list) => `సరిపోలని పదాలు: ${list}. ఓనర్ డెస్క్‌లో నేర్పండి.`,
  quiet: "ఈ రోజు గమనించాల్సింది ఏమీ లేదు.",
  upiMissing: "షాప్ UPI ID సెట్ చేయలేదు, కాబట్టి కస్టమర్ UPI చెల్లింపు మీకు చేరదు. Settings లో జోడించండి.",
};

const telgish: BriefTexts = {
  head: (shop, day) => `${shop}: ${day} brief`,
  sales: (orders, units, value) => `Ammakaalu: ${orders} order, ${units} unit, ${value}.`,
  noSales: "Ammakaalu: orders levu.",
  paid: "Paid",
  held: "Held",
  credit: "Appu meeda",
  margin: (value, percent) => `Counter profit (ammakalu minus saruku cost): ${value} (${percent}%), cost unna chota.`,
  actualProfit: (expenses, actual) => `Kharchulu: ${expenses}. Actual profit (Counter profit minus kharchulu): ${actual}.`,
  marginMissing: (n) => `${n} SKU ki cost price ledu, kabatti margin sampoornam kaadu.`,
  marginEstimated: (n) => `${n} SKU ki anchana cost vaadaam (dharalo 85%), kabatti margin anchana.`,
  lowStock: (n, names) => `Stock takkuva (${n}): ${names}.`,
  outOfStock: (n, names) => `Stock ledu (${n}): ${names}.`,
  reorderDrafts: (n) => `Mee approval kosam reorder draft: ${n}.`,
  poOpen: (n) => `Delivery kosam vechi unna purchase order: ${n}.`,
  waiting: (n, value) => `Payment kosam vechi unna order: ${n} (${value}).`,
  udhaar: (total, customers) => `Vasool cheyyalsina appu: ${total}, ${customers} customers nundi.`,
  udhaarOverdue: (n) => `Veelo ${n} mandiki 30 rojulu dhaatindi.`,
  udhaarTop: (list) => `Ekkuva: ${list}.`,
  vendorsOwed: (total, vendors) => `Vendors ki ivvalsindi: ${total} (${vendors} vendor).`,
  vendorsOverdue: (value) => `Overdue: ${value}.`,
  vendorsSoon: (list) => `Vache 3 rojullo due: ${list}.`,
  unmatched: (list) => `Match kaani padaalu: ${list}. Owner desk lo nerpandi.`,
  quiet: "Ee roju gamaninchalsindi emi ledu.",
  upiMissing: "Shop UPI ID set cheyaledu, anduke customer UPI payment meeku cheradu. Settings lo pettandi.",
};

const ml: BriefTexts = {
  head: (shop, day) => `${shop}: ${day} ബ്രീഫ്`,
  sales: (orders, units, value) => `വിൽപ്പന: ${orders} ഓർഡർ, ${units} യൂണിറ്റ്, ${value}.`,
  noSales: "വിൽപ്പന: ഓർഡറുകളില്ല.",
  paid: "പണം ലഭിച്ചു",
  held: "തടഞ്ഞുവെച്ചത്",
  credit: "കടത്തിൽ",
  margin: (value, percent) => `കൗണ്ടർ പ്രോഫിറ്റ് (വിൽപ്പന മൈനസ് സാധനത്തിന്റെ കോസ്റ്റ്): ${value} (${percent}%), കോസ്റ്റ് ഉള്ളിടത്ത്.`,
  actualProfit: (expenses, actual) => `ചെലവ്: ${expenses}. ആക്ച്വൽ പ്രോഫിറ്റ് (കൗണ്ടർ പ്രോഫിറ്റ് മൈനസ് ചെലവ്): ${actual}.`,
  marginMissing: (n) => `${n} SKU യ്ക്ക് കോസ്റ്റ് വില ഇല്ല, അതിനാൽ മാർജിൻ അപൂർണ്ണം.`,
  marginEstimated: (n) => `${n} SKU യ്ക്ക് ഏകദേശ കോസ്റ്റ് ഉപയോഗിച്ചു (വിലയുടെ 85%), അതിനാൽ മാർജിൻ ഏകദേശമാണ്.`,
  lowStock: (n, names) => `സ്റ്റോക്ക് കുറവ് (${n}): ${names}.`,
  outOfStock: (n, names) => `സ്റ്റോക്ക് തീർന്നു (${n}): ${names}.`,
  reorderDrafts: (n) => `നിങ്ങളുടെ അംഗീകാരത്തിനായുള്ള റീഓർഡർ ഡ്രാഫ്റ്റ്: ${n}.`,
  poOpen: (n) => `ഡെലിവറിക്കായി കാത്തിരിക്കുന്ന പർച്ചേസ് ഓർഡർ: ${n}.`,
  waiting: (n, value) => `പണത്തിനായി കാത്തിരിക്കുന്ന ഓർഡർ: ${n} (${value}).`,
  udhaar: (total, customers) => `പിരിക്കാനുള്ള കടം: ${total}, ${customers} ഉപഭോക്താക്കളിൽ നിന്ന്.`,
  udhaarOverdue: (n) => `ഇവരിൽ ${n} പേർക്ക് 30 ദിവസത്തിലധികമായി.`,
  udhaarTop: (list) => `ഏറ്റവും വലുത്: ${list}.`,
  vendorsOwed: (total, vendors) => `വെണ്ടർമാർക്ക് കൊടുക്കാനുള്ളത്: ${total} (${vendors} വെണ്ടർ).`,
  vendorsOverdue: (value) => `തീയതി കഴിഞ്ഞത്: ${value}.`,
  vendorsSoon: (list) => `അടുത്ത 3 ദിവസത്തിനകം നൽകേണ്ടത്: ${list}.`,
  unmatched: (list) => `പൊരുത്തപ്പെടാത്ത വാക്കുകൾ: ${list}. ഓണർ ഡെസ്കിൽ പഠിപ്പിക്കൂ.`,
  quiet: "ഇന്ന് ശ്രദ്ധിക്കേണ്ടതൊന്നുമില്ല.",
  upiMissing: "ഷോപ്പിന്റെ UPI ID സെറ്റ് ചെയ്തിട്ടില്ല, അതിനാൽ ഉപഭോക്താവിന്റെ UPI പേയ്‌മെന്റ് നിങ്ങൾക്ക് എത്തില്ല. Settings ൽ ചേർക്കുക.",
};

const malayalish: BriefTexts = {
  head: (shop, day) => `${shop}: ${day} brief`,
  sales: (orders, units, value) => `Vilppana: ${orders} order, ${units} unit, ${value}.`,
  noSales: "Vilppana: order onnum illa.",
  paid: "Paid",
  held: "Held",
  credit: "Kadathil",
  margin: (value, percent) => `Counter profit (vilppana minus saadhanathinte cost): ${value} (${percent}%), cost ulla idathu.`,
  actualProfit: (expenses, actual) => `Chelavu: ${expenses}. Actual profit (Counter profit minus chelavu): ${actual}.`,
  marginMissing: (n) => `${n} SKU-kku cost price illa, athinaal margin purnnamalla.`,
  marginEstimated: (n) => `${n} SKU-kku ekadesha cost upayogichu (vilayude 85%), athinaal margin ekadesham aanu.`,
  lowStock: (n, names) => `Stock kuravu (${n}): ${names}.`,
  outOfStock: (n, names) => `Stock theernnu (${n}): ${names}.`,
  reorderDrafts: (n) => `Ningalude approval-nu vendi reorder draft: ${n}.`,
  poOpen: (n) => `Delivery-kku kaathirikkunna purchase order: ${n}.`,
  waiting: (n, value) => `Payment-nu kaathirikkunna order: ${n} (${value}).`,
  udhaar: (total, customers) => `Pirikkaanulla udhaar: ${total}, ${customers} customers-il ninnu.`,
  udhaarOverdue: (n) => `Ivaril ${n} perkku 30 divasathil kooduthal aayi.`,
  udhaarTop: (list) => `Ettavum valuthu: ${list}.`,
  vendorsOwed: (total, vendors) => `Vendors-nu kodukkaanullathu: ${total} (${vendors} vendor).`,
  vendorsOverdue: (value) => `Overdue: ${value}.`,
  vendorsSoon: (list) => `Aduttha 3 divasathinullil due: ${list}.`,
  unmatched: (list) => `Match aakaatha vaakkukal: ${list}. Owner desk-il padippikkuka.`,
  quiet: "Innu shraddhikkenda onnum illa.",
  upiMissing: "Shop UPI ID set cheythittilla, athukondu customer UPI payment ningalkku ethilla. Settings il cherkkuka.",
};

export const BRIEF_TEXTS: Record<ChatLanguagePreference, BriefTexts> = {
  en,
  hinglish,
  hi,
  kn,
  kanglish,
  ta,
  tanglish,
  te,
  telgish,
  ml,
  malayalish,
};
