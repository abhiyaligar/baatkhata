/**
 * Customer-side udhaar: rule-based detection of "I already paid my udhaar" claims in the 11 supported
 * languages (English, Hinglish, Hindi, Kannada, Kanglish, Tamil, Tanglish, Telugu, Telgish, Malayalam,
 * Malayalish). No model is used. The balance question itself is detected by lib/agent/question.ts
 * (intent udhaar_balance) and answered read-only by lib/agent/question-answer.ts.
 *
 * A paid claim never writes a ledger entry. It only tells the owner, who records the payment.
 * NEEDS NATIVE-SPEAKER REVIEW for the non-English word lists.
 */
import { toAsciiDigits } from "./languages";

export type UdhaarPaidClaim = { amountPaise: number | null };

/** Words that name the credit ledger. A paid claim must mention it, otherwise it is about an order bill. */
const LEDGER =
  /\b(?:udhaar|udhar|udhari|udhaari|uddhar|khata|khaata|khate|baaki|baki|baakki|bakki|pakki|paakki|balance|dues?|credit|outstanding|kadan|kadam|appu|kanakku|kanaku|udri)\b|उधार|उधारी|खाता|बकाया|बाकी|ಉದ್ದಾರ್|ಉದ್ದಾರ|ಉದ್ರಿ|ಉದಾರಿ|ಖಾತೆ|ಬಾಕಿ|கணக்கு|பாக்கி|கடன்|உதார்|ఖాతా|బాకీ|అప్పు|ఉద్దారు|കണക്ക്|ബാക്കി|കടം|ഉധാർ/iu;

/** "I paid / cleared / gave". Latin forms are matched as whole words, native forms as substrings. */
const PAID_LATIN =
  /\b(?:paid|payed|cleared|settled|chuka|chukaya|chukta|chuka\s+diya|de\s+diya|de\s+diye|de\s+di|bhar\s+diya|bhar\s+di|kar\s+diya|kar\s+diye|kar\s+di|kiya|kattide|kattidini|kattiddene|kotte|kottiddene|madide|madidini|kattitten|kattiten|kattinen|kuduthuten|kudutheen|kuduthen|seluthitten|seluthinen|chellinchanu|chellinchaanu|icchanu|ichanu|kattanu|chesanu|chesaanu|adachu|adachittund|adachirunnu|koduthu|thannu|cheythu)\b/i;
const PAID_NATIVE =
  /चुका\s*दिया|चुका\s*दी|भर\s*दिया|भर\s*दी|दे\s*दिया|दे\s*दिए|दे\s*दी|कर\s*दिया|कर\s*दी|भेज\s*दिया|ಕಟ್ಟಿದ್ದೇನೆ|ಕಟ್ಟಿದೆ|ಕೊಟ್ಟಿದ್ದೇನೆ|ಕೊಟ್ಟೆ|ಪಾವತಿಸಿದ್ದೇನೆ|ಪಾವತಿಸಿದೆ|ಮಾಡಿದ್ದೇನೆ|ಕೊಟ್ಟಾಯಿತು|கட்டிவிட்டேன்|கொடுத்துவிட்டேன்|செலுத்திவிட்டேன்|கொடுத்தேன்|கட்டினேன்|செலுத்தினேன்|చెల్లించాను|ఇచ్చాను|కట్టాను|చేశాను|చేసాను|അടച്ചു|കൊടുത്തു|തന്നു|അടച്ചിട്ടുണ്ട്|ചെയ്തു/u;

/** A question or refusal ("have I paid?", "kab dena hai", "nahi diya") is not a claim. */
const NOT_A_CLAIM = /\?|\b(?:kitna|kitne|kab|kaise|how|when|what|nahi|nhi|nahin|not|no|later|eshtu|enna|entha|etra|evvalavu|yenta)\b|कितना|कब|कैसे|नहीं|ಎಷ್ಟು|எவ்வளவு|ఎంత|എത്ര/iu;

const AMOUNT = /(?:₹|rs\.?|inr|rupees?|रुपये|रुपए|ರೂಪಾಯಿ|ரூபாய்|రూపాయలు|രൂപ)?\s*(\d{1,7}(?:\.\d{1,2})?)\s*(?:₹|rs\.?|rupees?|rupaye|rupay|रुपये|रुपए|ರೂಪಾಯಿ|ರೂ|ரூபாய்|రూపాయలు|രൂപ)?/iu;

/** The amount the customer names, in paise, or null when none is given. Digits only; words like "paanch sau" are ignored. */
function claimedAmountPaise(text: string): number | null {
  const found = AMOUNT.exec(text);
  if (!found) return null;
  const rupees = Number(found[1]);
  if (!Number.isFinite(rupees) || rupees <= 0 || rupees > 1_000_000) return null;
  return Math.round(rupees * 100);
}

/**
 * Detects "I paid my udhaar" ("maine udhaar chuka diya", "paid my udhaar 500", "ನನ್ನ ಉದ್ದಾರ್ ಕಟ್ಟಿದ್ದೇನೆ").
 * Needs a ledger word and a paid word, short text, and no question or refusal word. Returns null otherwise,
 * so a bare "paid" stays the order-payment claim handled elsewhere.
 */
export function detectUdhaarPaidClaim(text: string | null | undefined): UdhaarPaidClaim | null {
  const raw = (text ?? "").trim();
  if (!raw || raw.length > 120) return null;
  const normalized = toAsciiDigits(raw).toLowerCase();
  if (!LEDGER.test(normalized)) return null;
  if (!PAID_LATIN.test(normalized) && !PAID_NATIVE.test(normalized)) return null;
  if (NOT_A_CLAIM.test(normalized)) return null;
  return { amountPaise: claimedAmountPaise(normalized) };
}
