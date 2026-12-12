/**
 * Fixed owner bot replies that do not come from the model (file import, unsupported files, /scheduled, /tools).
 * Localized like the other fixed owner messages: Hindi, Kannada and the mixed Latin forms get their own words,
 * every other language falls back to English. The language is the shop's saved /language choice.
 */
import type { OwnerReplyLanguage } from "./owner-assistant-language";

export type OwnerTgTextKey =
  | "unsupportedFile"
  | "fileTooBig"
  | "fileUnreadable"
  | "importNothing"
  | "importNeedsColumns"
  | "importAsk"
  | "importCancelled"
  | "importChanged"
  | "importDone"
  | "undoAsk"
  | "undoCancelled"
  | "undoDone"
  | "undoNothing"
  | "fileSent"
  | "toolsHeader"
  | "scheduledHeader"
  | "briefOff"
  | "briefOn"
  | "briefNever"
  | "briefLast"
  | "briefUnavailable"
  | "noReminders"
  | "importCounts"
  | "importFailed"
  | "expenseUsage"
  | "buyUsage"
  | "sellUsage";

type Table = Record<OwnerTgTextKey, string>;

const EN: Table = {
  unsupportedFile: "I can only read .csv and .xlsx product files, plus photos and voice notes. Send a spreadsheet, or ask in text.",
  fileTooBig: "That file is too big. Send a .csv or .xlsx under 5 MB (up to 5000 rows).",
  fileUnreadable: "I could not read that file. Check it is a .csv or .xlsx with a header row and try again.",
  importNothing: "Nothing to import: no new products and no changes found in that file. Nothing was changed.",
  importNeedsColumns: "I could not find these columns in the file: {cols}. Add them and send it again. Nothing was changed.",
  importAsk: "Import preview for {file}:\n{lines}\n\nNothing is saved until you press Confirm.",
  importCancelled: "Import cancelled. Nothing was changed.",
  importChanged: "The file or your catalogue changed since the preview, so I did not import it. Send the file again to see a fresh preview. Nothing was changed.",
  importDone: "Import done: {added} added, {updated} updated{failed}.",
  undoAsk: "This will undo the last catalogue change. Press Confirm to go ahead.",
  undoCancelled: "Okay, nothing was undone.",
  undoDone: "Undone: {summary}",
  undoNothing: "There is nothing to undo.",
  fileSent: "Here's your file.",
  toolsHeader: "What Owner AI can do (just ask in your own words):",
  scheduledHeader: "Scheduled",
  briefOff: "Daily brief: off",
  briefOn: "Daily brief: on, {time} India time, to {channel}",
  briefNever: "Last brief sent: not sent yet",
  briefLast: "Last brief sent: {day}, {status}",
  briefUnavailable: "Daily brief: unavailable right now",
  noReminders: "Udhaar reminders: only when you send them. Nothing goes out automatically.",
  importCounts: "New products: {adds}\nUpdated products: {updates}\nUnchanged: {unchanged}\nRows with problems: {errors}",
  importFailed: ", {n} failed",
  expenseUsage: "Send the amount and what it was for, like /expense 50 tea. Categories: tea and snacks, transport, electricity, rent, salary, packing, repairs, other. I will ask you to Confirm before saving.",
  buyUsage: "Send what you bought, the price and the supplier, like /buy 10 atta 230 from Sharma, credit. Say if you paid cash or UPI, or bought on credit. I will show the plan and ask you to Confirm before saving.",
  sellUsage: "Send the customer, items and how they pay, like /sell Ravi 2 Parle-G 1 atta, cash. Payment can be cash, UPI, cash on delivery or udhaar. I will show the sale and ask you to Confirm before saving.",
};

const HI: Table = {
  ...EN,
  unsupportedFile: "मैं सिर्फ .csv और .xlsx प्रोडक्ट फ़ाइल, फोटो और वॉइस नोट पढ़ सकता हूँ। स्प्रेडशीट भेजें या टेक्स्ट में पूछें।",
  fileTooBig: "फ़ाइल बहुत बड़ी है। 5 MB से छोटी .csv या .xlsx भेजें (ज़्यादा से ज़्यादा 5000 पंक्तियाँ)।",
  fileUnreadable: "मैं वह फ़ाइल नहीं पढ़ पाया। देखें कि वह हेडर वाली .csv या .xlsx है, फिर दोबारा भेजें।",
  importNothing: "इम्पोर्ट करने को कुछ नहीं: फ़ाइल में न नया प्रोडक्ट है न बदलाव। कुछ नहीं बदला।",
  importNeedsColumns: "फ़ाइल में ये कॉलम नहीं मिले: {cols}। जोड़कर दोबारा भेजें। कुछ नहीं बदला।",
  importAsk: "{file} का इम्पोर्ट प्रीव्यू:\n{lines}\n\nConfirm दबाने तक कुछ सेव नहीं होगा।",
  importCancelled: "इम्पोर्ट रद्द। कुछ नहीं बदला।",
  importChanged: "प्रीव्यू के बाद फ़ाइल या कैटलॉग बदल गया, इसलिए इम्पोर्ट नहीं किया। नया प्रीव्यू देखने के लिए फ़ाइल फिर भेजें। कुछ नहीं बदला।",
  importDone: "इम्पोर्ट पूरा: {added} जोड़े, {updated} अपडेट{failed}।",
  undoAsk: "यह आख़िरी कैटलॉग बदलाव वापस करेगा। आगे बढ़ने के लिए Confirm दबाएँ।",
  undoCancelled: "ठीक है, कुछ वापस नहीं किया।",
  undoDone: "वापस किया: {summary}",
  undoNothing: "वापस करने के लिए कुछ नहीं है।",
  fileSent: "यह रही आपकी फ़ाइल।",
  toolsHeader: "Owner AI क्या कर सकता है (अपने शब्दों में पूछें):",
  scheduledHeader: "शेड्यूल",
  briefOff: "डेली ब्रीफ: बंद",
  briefOn: "डेली ब्रीफ: चालू, भारतीय समय {time}, {channel} पर",
  briefNever: "आख़िरी ब्रीफ: अभी तक नहीं भेजा",
  briefLast: "आख़िरी ब्रीफ: {day}, {status}",
  briefUnavailable: "डेली ब्रीफ: अभी उपलब्ध नहीं",
  noReminders: "उधार रिमाइंडर: सिर्फ़ जब आप भेजें। अपने आप कुछ नहीं जाता।",
  importCounts: "नए प्रोडक्ट: {adds}\nअपडेट होने वाले: {updates}\nबिना बदलाव: {unchanged}\nसमस्या वाली पंक्तियाँ: {errors}",
  importFailed: ", {n} विफल",
  expenseUsage: "रकम और किस चीज़ का खर्च है, ऐसे भेजें: /expense 50 चाय। श्रेणियाँ: चाय-नाश्ता, ट्रांसपोर्ट, बिजली, किराया, सैलरी, पैकिंग, मरम्मत, अन्य। सेव करने से पहले मैं Confirm पूछूँगा।",
  buyUsage: "क्या खरीदा, कीमत और सप्लायर बताएँ, ऐसे: /buy 10 आटा 230 शर्मा से, उधार। नकद, UPI या उधार भी बताएँ। सेव करने से पहले मैं प्लान दिखाकर Confirm पूछूँगा।",
  sellUsage: "ग्राहक, सामान और भुगतान कैसे होगा, ऐसे भेजें: /sell रवि 2 पारले-जी 1 आटा, नकद। नकद, UPI, कैश ऑन डिलीवरी या उधार। सेव करने से पहले मैं बिक्री दिखाकर Confirm पूछूँगा।",
};

const HINGLISH: Table = {
  ...EN,
  unsupportedFile: "Main sirf .csv aur .xlsx product file, photo aur voice note padh sakta hoon. Spreadsheet bhejo ya text mein poochho.",
  fileTooBig: "File bahut badi hai. 5 MB se choti .csv ya .xlsx bhejo (max 5000 rows).",
  fileUnreadable: "Main woh file padh nahi paya. Check karo ki header wali .csv ya .xlsx hai, phir dobara bhejo.",
  importNothing: "Import karne ko kuch nahi: file mein na naya product hai na koi change. Kuch change nahi hua.",
  importNeedsColumns: "File mein ye columns nahi mile: {cols}. Add karke dobara bhejo. Kuch change nahi hua.",
  importAsk: "{file} ka import preview:\n{lines}\n\nConfirm dabane tak kuch save nahi hoga.",
  importCancelled: "Import cancel. Kuch change nahi hua.",
  importChanged: "Preview ke baad file ya catalogue badal gaya, isliye import nahi kiya. Naya preview dekhne ke liye file phir bhejo. Kuch change nahi hua.",
  importDone: "Import ho gaya: {added} add, {updated} update{failed}.",
  undoAsk: "Yeh last catalogue change wapas karega. Aage badhne ke liye Confirm dabao.",
  undoCancelled: "Theek hai, kuch undo nahi kiya.",
  undoDone: "Undo ho gaya: {summary}",
  undoNothing: "Undo karne ke liye kuch nahi hai.",
  fileSent: "Yeh lo aapki file.",
  toolsHeader: "Owner AI kya kar sakta hai (apne shabdon mein poochho):",
  scheduledHeader: "Scheduled",
  briefOff: "Daily brief: band",
  briefOn: "Daily brief: on, India time {time}, {channel} par",
  briefNever: "Last brief: abhi tak nahi bheja",
  briefLast: "Last brief: {day}, {status}",
  briefUnavailable: "Daily brief: abhi available nahi",
  noReminders: "Udhaar reminders: sirf jab aap bhejo. Apne aap kuch nahi jaata.",
  importCounts: "Naye products: {adds}\nUpdate hone wale: {updates}\nBina change: {unchanged}\nProblem wali rows: {errors}",
  importFailed: ", {n} fail",
  expenseUsage: "Amount aur kis cheez ka kharcha hai, aise bhejo: /expense 50 chai. Categories: tea snacks, transport, electricity, rent, salary, packing, repairs, other. Save karne se pehle main Confirm poochhunga.",
  buyUsage: "Kya kharida, price aur supplier batao, aise: /buy 10 atta 230 Sharma se, udhaar. Cash, UPI ya udhaar bhi batao. Save karne se pehle main plan dikhake Confirm poochhunga.",
  sellUsage: "Customer, items aur payment kaise hoga batao, aise: /sell Ravi 2 Parle-G 1 atta, cash. Cash, UPI, COD ya udhaar. Save karne se pehle main sale dikhake Confirm poochhunga.",
};

const KN: Table = {
  ...EN,
  unsupportedFile: "ನಾನು .csv ಮತ್ತು .xlsx ಉತ್ಪನ್ನ ಫೈಲ್, ಫೋಟೋ ಮತ್ತು ಧ್ವನಿ ಸಂದೇಶ ಮಾತ್ರ ಓದಬಲ್ಲೆ. ಸ್ಪ್ರೆಡ್‌ಶೀಟ್ ಕಳುಹಿಸಿ ಅಥವಾ ಪಠ್ಯದಲ್ಲಿ ಕೇಳಿ.",
  fileTooBig: "ಫೈಲ್ ತುಂಬಾ ದೊಡ್ಡದು. 5 MB ಒಳಗಿನ .csv ಅಥವಾ .xlsx ಕಳುಹಿಸಿ (ಗರಿಷ್ಠ 5000 ಸಾಲು).",
  fileUnreadable: "ಆ ಫೈಲ್ ಓದಲಾಗಲಿಲ್ಲ. ಹೆಡರ್ ಇರುವ .csv ಅಥವಾ .xlsx ಎಂದು ನೋಡಿ ಮತ್ತೆ ಕಳುಹಿಸಿ.",
  importNothing: "ಇಂಪೋರ್ಟ್ ಮಾಡಲು ಏನೂ ಇಲ್ಲ. ಏನೂ ಬದಲಾಗಿಲ್ಲ.",
  importCounts: "ಹೊಸ ಉತ್ಪನ್ನ: {adds}\nನವೀಕರಣ: {updates}\nಬದಲಾವಣೆ ಇಲ್ಲ: {unchanged}\nತೊಂದರೆ ಇರುವ ಸಾಲು: {errors}",
  importCancelled: "ಇಂಪೋರ್ಟ್ ರದ್ದು. ಏನೂ ಬದಲಾಗಿಲ್ಲ.",
  importChanged: "ಪ್ರಿವ್ಯೂ ನಂತರ ಫೈಲ್ ಅಥವಾ ಕ್ಯಾಟಲಾಗ್ ಬದಲಾಗಿದೆ, ಆದ್ದರಿಂದ ಇಂಪೋರ್ಟ್ ಮಾಡಿಲ್ಲ. ಫೈಲ್ ಮತ್ತೆ ಕಳುಹಿಸಿ. ಏನೂ ಬದಲಾಗಿಲ್ಲ.",
  undoAsk: "ಇದು ಕೊನೆಯ ಕ್ಯಾಟಲಾಗ್ ಬದಲಾವಣೆಯನ್ನು ಹಿಂತೆಗೆಯುತ್ತದೆ. ಮುಂದುವರಿಯಲು Confirm ಒತ್ತಿ.",
  undoCancelled: "ಸರಿ, ಏನನ್ನೂ ಹಿಂತೆಗೆದಿಲ್ಲ.",
  undoDone: "ಹಿಂತೆಗೆದಿದೆ: {summary}",
  undoNothing: "ಹಿಂತೆಗೆಯಲು ಏನೂ ಇಲ್ಲ.",
  fileSent: "ಇಗೋ ನಿಮ್ಮ ಫೈಲ್.",
  expenseUsage: "ಮೊತ್ತ ಮತ್ತು ಯಾವುದಕ್ಕೆ ಖರ್ಚು ಎಂದು ಕಳುಹಿಸಿ: /expense 50 ಚಹಾ. ವರ್ಗಗಳು: ಚಹಾ ತಿಂಡಿ, ಸಾರಿಗೆ, ವಿದ್ಯುತ್, ಬಾಡಿಗೆ, ಸಂಬಳ, ಪ್ಯಾಕಿಂಗ್, ದುರಸ್ತಿ, ಇತರೆ. ಉಳಿಸುವ ಮೊದಲು Confirm ಕೇಳುತ್ತೇನೆ.",
  buyUsage: "ಏನು ಖರೀದಿಸಿದಿರಿ, ಬೆಲೆ ಮತ್ತು ಪೂರೈಕೆದಾರರನ್ನು ಕಳುಹಿಸಿ: /buy 10 ಅಟ್ಟಾ 230 ಶರ್ಮಾ, ಸಾಲ. ನಗದು, UPI ಅಥವಾ ಸಾಲ ಎಂದೂ ಹೇಳಿ. ಉಳಿಸುವ ಮೊದಲು ಯೋಜನೆ ತೋರಿಸಿ Confirm ಕೇಳುತ್ತೇನೆ.",
  sellUsage: "ಗ್ರಾಹಕ, ವಸ್ತುಗಳು ಮತ್ತು ಪಾವತಿ ಹೇಗೆ ಎಂದು ಕಳುಹಿಸಿ: /sell ರವಿ 2 ಪಾರ್ಲೆ-ಜಿ 1 ಅಟ್ಟಾ, ನಗದು. ನಗದು, UPI, ಕ್ಯಾಶ್ ಆನ್ ಡೆಲಿವರಿ ಅಥವಾ ಸಾಲ. ಉಳಿಸುವ ಮೊದಲು ಮಾರಾಟ ತೋರಿಸಿ Confirm ಕೇಳುತ್ತೇನೆ.",
};

const KANGLISH: Table = {
  ...EN,
  unsupportedFile: "Nanu .csv mattu .xlsx product file, photo mattu voice note mathra odabahudu. Spreadsheet kalisi athava text alli keli.",
  fileTooBig: "File thumba dodda. 5 MB olagina .csv athava .xlsx kalisi (gariṣṭha 5000 rows).",
  fileUnreadable: "Aa file odalagalilla. Header ive .csv athava .xlsx antha nodi matte kalisi.",
  importNothing: "Import maadalu yenoo illa. Yenoo change agilla.",
  importCancelled: "Import cancel aytu. Yenoo change agilla.",
  importChanged: "Preview nantara file athava catalogue badalagide, adakke import maadilla. File matte kalisi. Yenoo change agilla.",
  undoAsk: "Idu kone catalogue change na hinde tegeyuttade. Munduvarisalu Confirm otti.",
  undoCancelled: "Sari, yenoo undo maadilla.",
  undoDone: "Undo aagide: {summary}",
  undoNothing: "Undo maadalu yenoo illa.",
  fileSent: "Idu nimma file.",
  expenseUsage: "Mottha mattu yaavudakke kharchu antha kalisi: /expense 50 chaha. Categories: tea snacks, transport, electricity, rent, salary, packing, repairs, other. Save maaduva modalu Confirm keluttene.",
  buyUsage: "Enu kharidi maadidri, bele mattu supplier kalisi: /buy 10 atta 230 Sharma, saala. Cash, UPI athava saala antha heli. Save maaduva modalu plan toriside Confirm keluttene.",
  sellUsage: "Customer, items mattu payment hege antha kalisi: /sell Ravi 2 Parle-G 1 atta, cash. Cash, UPI, COD athava saala. Save maaduva modalu sale toriside Confirm keluttene.",
};

export function ownerTgText(language: OwnerReplyLanguage, key: OwnerTgTextKey, vars: Record<string, string | number> = {}): string {
  const table = language === "hi" ? HI : language === "hinglish" ? HINGLISH : language === "kn" ? KN : language === "kanglish" ? KANGLISH : EN;
  return table[key].replace(/\{(\w+)\}/g, (_m, name: string) => String(vars[name] ?? ""));
}
