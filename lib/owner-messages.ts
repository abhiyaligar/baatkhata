import type { LanguageId } from "./languages";

/**
 * Fixed Owner-facing templates for reorder drafts and vendor POs.
 * Never machine-translated, never a payment prompt. Reorder drafts are stock
 * decisions for the owner, so "cash or UPI" and "counter" wording does not belong here.
 */

export type OwnerReorderFacts = {
  sku: string;
  suggestedQty: number;
  daysCover: number | null;
  avgDaily: number;
  confidence: number;
  lineCostPaise: number;
  autoCreated: boolean;
};

/** Fixed unit words. "units" is a pack count, never a weight, so no kilo. */
export const OWNER_UNIT_WORD = { hi: "यूनिट", kn: "ಯೂನಿಟ್", en: "units" } as const;

/** Fixed spellings of shop terms used in owner copy. */
export const OWNER_TERMS = {
  counter: { hi: "काउंटर", kn: "ಕೌಂಟರ್", en: "counter" },
} as const;

function num(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

function money(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

function cover(value: number | null): string {
  return value == null ? "0" : String(Math.round(value * 100) / 100);
}

export function ownerReorderMessage(language: LanguageId, o: OwnerReorderFacts): string {
  const qty = num(o.suggestedQty);
  const cost = money(o.lineCostPaise);
  const conf = num(o.confidence);
  const avg = num(o.avgDaily);
  if (language === "hi") {
    const action = o.autoCreated
      ? "नियम के अंदर ऑर्डर बन गया है। सप्लायर को कॉल नहीं किया।"
      : "यह ड्राफ्ट है। हाँ या ना बताइए। अपने आप नहीं बना।";
    return `${o.sku}: औसत रोज ${avg}। Days of cover ${cover(o.daysCover)}। Suggested qty ${qty} ${OWNER_UNIT_WORD.hi}। लागत ${cost}। भरोसा ${conf}। ${action}`;
  }
  if (language === "kn") {
    const action = o.autoCreated
      ? "ನಿಯಮದ ಒಳಗೆ ಆರ್ಡರ್ ಆಗಿದೆ. ಸಪ್ಲೈಯರ್‌ಗೆ ಕರೆ ಮಾಡಿಲ್ಲ."
      : "ಇದು ಡ್ರಾಫ್ಟ್. ಹೌದು ಅಥವಾ ಇಲ್ಲ ಹೇಳಿ. ತಾನಾಗಿ ಆಗಿಲ್ಲ.";
    return `${o.sku}: ದಿನಕ್ಕೆ ಸರಾಸರಿ ${avg}. Days of cover ${cover(o.daysCover)}. Suggested qty ${qty} ${OWNER_UNIT_WORD.kn}. ವೆಚ್ಚ ${cost}. ವಿಶ್ವಾಸ ${conf}. ${action}`;
  }
  const action = o.autoCreated
    ? "Rule ke andar auto-create ho gaya. Supplier ko call nahi kiya."
    : "Yeh draft hai. Haan ya naa boliye. Auto-create nahi hua.";
  return `${o.sku}: avg daily ${avg}. Days of cover ${cover(o.daysCover)}. Suggested qty ${qty} ${OWNER_UNIT_WORD.en}. Cost ${cost}. Confidence ${conf}. ${action}`;
}

/** Draft confirmed or rejected, in the owner's language. */
export function ownerReorderResolvedMessage(
  language: LanguageId,
  sku: string,
  status: "confirmed" | "rejected",
): string {
  if (language === "hi") {
    return status === "confirmed" ? `${sku} के ड्राफ्ट पर हाँ दर्ज हो गया।` : `${sku} का ड्राफ्ट रद्द किया।`;
  }
  if (language === "kn") {
    return status === "confirmed" ? `${sku} ಡ್ರಾಫ್ಟ್ ದೃಢಪಟ್ಟಿದೆ. draft confirmed.` : `${sku} ಡ್ರಾಫ್ಟ್ ರದ್ದಾಗಿದೆ. draft rejected.`;
  }
  return status === "confirmed" ? `${sku} draft confirmed.` : `${sku} draft rejected.`;
}

/** True when an owner/PO body contains a customer payment prompt. */
export function hasPaymentPrompt(body: string): boolean {
  return /\bUPI\b|\bcash\b|नकद|कैश|काउंटर पर देंगे|counter pe doge|ಕೌಂಟರ್ ಅಲ್ಲಿ/i.test(body);
}
