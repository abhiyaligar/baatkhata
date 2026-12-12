/**
 * Pay-step intent helpers.
 *
 * Source of truth for Counter checkout: PayChoice UI buttons → payMethodFromChoice.
 * Free text is a backup parsed by resolvePayStepTextIntent with clear precedence so
 * edit / remove / OOS / reopen never misread as payment.
 */

export type PayMethod = "counter" | "upi";

/** Structured selection from PayChoice buttons (or POST /payment). Never parse free text. */
export function payMethodFromChoice(method: unknown): PayMethod | null {
  if (method === "counter" || method === "upi") return method;
  return null;
}

export type PayStepTextIntent =
  | { kind: "pay"; method: PayMethod }
  | { kind: "cart_edit" }
  | { kind: "reopen" }
  | { kind: "unclear" };

const UPI_TOKEN =
  String.raw`upi|gpay|google\s*pay|phonepe|paytm|online|contactless|scan`;
const COUNTER_TOKEN = String.raw`cash\s+on\s+delivery|कैश\s+ऑन\s+डिलीवरी|cod|counter|cash|dukaan|shop|store|नकद|कैश|काउंटर`;

/** Qty / add-shaped follow-ups that should not be treated as a pay-app brand alone. */
export function looksLikeCartAddText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  if (hasAdditiveCue(normalized)) return true;
  if (/^\s*\d+(\.\d+)?\s+\S+/.test(normalized)) return true;
  if (/\b(?:add|aur\s+\d|also\s+\d)\b/i.test(normalized)) return true;
  return /\b\d+\s*(?:pack|pkt|kg|g|ml|l|ltr|litre|packet|pcs?|piece)s?\b/i.test(normalized);
}

function isPayMethodSwitch(text: string): boolean {
  return new RegExp(
    String.raw`\b(?:change|switch|use)\s+to\s+(?:${UPI_TOKEN}|${COUNTER_TOKEN})\b`,
    "i",
  ).test(text);
}

/**
 * "payment completed done payment", "paid", "payment ho gaya", "UPI kar diya".
 * The customer says the money is sent. The shop still confirms it (mark paid).
 */
export function isPaymentDoneText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized || normalized.length > 80) return false;
  // "pay later" / "payment kaise" / "kab pay" are not claims of payment.
  if (/\b(?:later|kaise|kab|how|when|nahi|nhi|not|no)\b/i.test(normalized)) return false;
  if (/(?:\d)/.test(normalized) && !/\b(?:paid|payment)\b/.test(normalized)) return false;
  return (
    /\b(?:paid|paidd|payed)\b/.test(normalized) ||
    /\bpayment\s+(?:is\s+)?(?:done|completed?|complete|ho\s+gaya|ho\s+gayi|kar\s+diya|kiya|sent|success(?:ful)?)\b/.test(normalized) ||
    /\b(?:done|completed?)\s+(?:the\s+)?payment\b/.test(normalized) ||
    /\b(?:pay|payment|paisa|paise|upi|gpay|phonepe|paytm)\s+(?:kar\s+diya|kar\s+di|ho\s+gaya|ho\s+gayi|bhej\s+diya|bhej\s+di|de\s+diya|de\s+di)\b/.test(normalized) ||
    /\bpaise\s+(?:de\s+diye|bhej\s+diye|transfer)\b/.test(normalized) ||
    /\b(?:pay|payment)\s+(?:kardiya|kardi|hogaya|hogayi)\b/.test(normalized) ||
    /(?:पेमेंट|भुगतान)\s*(?:हो\s*गया|कर\s*दिया|कर\s*दी)/.test(normalized)
  );
}

/**
 * The customer says they already paid ("payment kar diya", "paid", "paisa de diya", "UPI kar diya",
 * Indic forms). Wider than isPaymentDoneText, which only drives the pay-step method pick.
 * Used when the bill is already held / UPI draft, where a claim must never reach the name step,
 * product matching or a new order. The shop still confirms the money; chat never marks paid.
 */
export function isPaymentClaimText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized || normalized.length > 90) return false;
  if (isPaymentDoneText(normalized)) return true;
  // "pay later" / "payment kaise" / "not paid" are questions or refusals, not claims.
  if (/\b(?:later|kaise|kab|how|when|nahi|nhi|not|no|nahin|kya)\b/i.test(normalized)) return false;
  if (/\b(?:i|we|maine|humne)\s+(?:have\s+)?(?:already\s+)?(?:paid|pay\s+kar|payment\s+kar)/i.test(normalized)) return true;
  if (/\b(?:already|abhi|maine|humne)\s+(?:paid|pay|payment|paisa|paise|upi|gpay|phonepe|paytm)\b/i.test(normalized)) return true;
  if (
    /\b(?:pay|payment|paisa|paise|upi|gpay|phonepe|paytm|scan)\s+(?:kr|kar|kiya|ki)\s*(?:diya|di|dia|diye|dee|liya)?\b/i.test(normalized) &&
    /\b(?:diya|di|dia|diye|kiya|kardiya|krdiya)\b/i.test(normalized)
  ) {
    return true;
  }
  if (/\b(?:pay|payment|paisa|paise|upi)\s+(?:ho\s+gya|hogya|hogaya|ho\s+gaya|done|sent|complete(?:d)?)\b/i.test(normalized)) return true;
  if (/\b(?:sent|made|did|completed?)\s+(?:the\s+|my\s+)?(?:payment|upi|money)\b/i.test(normalized)) return true;
  if (/\b(?:paisa|paise|money)\s+(?:de|bhej|transfer|send|sent)\s*(?:diya|diye|di|kar\s+diya|ho\s+gaya)?\b/i.test(normalized) && /\b(?:diya|diye|di|sent|gaya)\b/i.test(normalized)) return true;
  // Native script: payment noun plus a "done / paid" verb.
  const noun = /(?:पेमेंट|भुगतान|पैसे|पैसा|ಪೇಮೆಂಟ್|ಪಾವತಿ|ಹಣ|பணம்|பேமெண்ட்|கட்டணம்|పేమెంట్|డబ్బు|చెల్లింపు|പേയ്‌?മെന്റ്|പണം)/u;
  const verb =
    /(?:हो\s*गया|कर\s*दिया|कर\s*दी|दे\s*दिया|दे\s*दिए|भेज\s*दिया|ಮಾಡಿದ್ದೇನೆ|ಮಾಡಿದೆ|ಆಯಿತು|ಕೊಟ್ಟಿದ್ದೇನೆ|ಕಳುಹಿಸಿದ್ದೇನೆ|செலுத்திவிட்டேன்|கட்டிவிட்டேன்|கொடுத்துவிட்டேன்|அனுப்பிவிட்டேன்|ஆகிவிட்டது|చేశాను|చేసాను|ఇచ్చాను|పంపాను|అయింది|ചെയ്തു|അടച്ചു|കൊടുത്തു|അയച്ചു)/u;
  if (noun.test(text) && verb.test(text)) return true;
  // South-Indian Latin forms: "payment madide", "payment cheythu", "payment chesanu", "panam kuduthuten".
  return /\b(?:payment|pay|paisa|panam|dabbulu|hana)\s+(?:madide|madidini|madidhe|cheythu|cheythirunnu|chesanu|chesaanu|chesa|kattitten|kattiten|kuduthuten|kudutheen|icchanu|ichanu|pampanu|ayyindi|aachu|aayi)\b/i.test(normalized);
}

/** Map a free-text payment answer to counter or upi (backup when buttons unused). */
export function paymentMethodFromText(text: string): PayMethod | null {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return null;

  // A payment claim picks the method it names; a bare claim is UPI (online money).
  if (isPaymentDoneText(normalized)) {
    return /\b(?:cash|counter|dukaan|shop)\b|नकद|कैश/.test(normalized) ? "counter" : "upi";
  }

  const hasPayFrame =
    /\b(?:pay|paying|payment)\b/i.test(normalized) ||
    isPayMethodSwitch(normalized) ||
    /\b(?:at\s+(?:the\s+)?(?:shop|counter)|pay\s+at\s+(?:the\s+)?shop)\b/i.test(normalized) ||
    new RegExp(String.raw`^(?:${UPI_TOKEN}|${COUNTER_TOKEN})(?:\s+please)?$`, "i").test(
      normalized,
    );

  // "also 1 phonepe" / "add phonepe recharge" — cart add, not UPI.
  if (looksLikeCartAddText(normalized) && !hasPayFrame) {
    return null;
  }

  if (
    new RegExp(
      String.raw`^(?:pay\s+(?:via\s+|with\s+|using\s+|by\s+)?)?(?:${UPI_TOKEN})(?:\s+please)?$`,
      "i",
    ).test(normalized) ||
    new RegExp(String.raw`\b(?:change|switch|use)\s+to\s+(?:${UPI_TOKEN})\b`, "i").test(
      normalized,
    ) ||
    new RegExp(
      String.raw`\bpay(?:ing)?\s+(?:via\s+|with\s+|using\s+|by\s+)?(?:${UPI_TOKEN})\b`,
      "i",
    ).test(normalized) ||
    (new RegExp(String.raw`\b(?:upi|gpay|google\s*pay|phonepe|paytm)\b`, "i").test(normalized) &&
      !looksLikeCartAddText(normalized))
  ) {
    return "upi";
  }

  if (
    new RegExp(
      String.raw`^(?:pay\s+(?:via\s+|with\s+|using\s+|by\s+|at\s+)?)?(?:${COUNTER_TOKEN})(?:\s+please)?$`,
      "i",
    ).test(normalized) ||
    new RegExp(String.raw`\b(?:change|switch|use)\s+to\s+(?:${COUNTER_TOKEN})\b`, "i").test(
      normalized,
    ) ||
    new RegExp(
      String.raw`\bpay(?:ing)?\s+(?:via\s+|with\s+|using\s+|by\s+|at\s+)?(?:counter|cash|dukaan)\b`,
      "i",
    ).test(normalized) ||
    /\b(?:at\s+(?:the\s+)?(?:shop|counter)|pay\s+at\s+(?:the\s+)?shop)\b/i.test(normalized) ||
    (/\b(?:counter|cash|dukaan)\b/i.test(normalized) && !looksLikeCartAddText(normalized))
  ) {
    return "counter";
  }

  return null;
}

/**
 * Free-text backup at awaiting_payment_choice.
 * Buttons use payMethodFromChoice and skip this.
 *
 * Precedence:
 * 1. Structural cart edits (remove / OOS / substitute) — never pay
 * 2. Reopen / mind-change — never pay
 * 3. Other cart-edit cues (qty / wait mixed with edits)
 * 4. Clear payment method keywords
 * 5. Unclear (extract may add lines)
 */
export function resolvePayStepTextIntent(text: string): PayStepTextIntent {
  const normalized = text.trim();
  if (!normalized) return { kind: "unclear" };

  if (
    isRemoveLineText(normalized) ||
    isClearOosText(normalized) ||
    isSubstituteText(normalized)
  ) {
    return { kind: "cart_edit" };
  }

  if (isReopenCartText(normalized)) {
    return { kind: "reopen" };
  }

  if (hasCartEditIntent(normalized)) {
    return { kind: "cart_edit" };
  }

  const method = paymentMethodFromText(normalized);
  if (method) return { kind: "pay", method };

  return { kind: "unclear" };
}

/** Customer wants to tweak the bill instead of paying yet. */
export function isReopenCartText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  if (hasMindChangeCue(normalized)) return true;

  // "change to cash/upi" is a pay-method switch — not reopen.
  if (isPayMethodSwitch(normalized)) return false;

  // Pure Counter/UPI answers are not reopen — but "wait … counter" is.
  if (
    paymentMethodFromText(normalized) &&
    !/\b(wait|ruko|edit|change|cancel|remove|hatao|skip|add more|not yet|mind|बाद में|रुको)\b/i.test(
      normalized,
    )
  ) {
    return false;
  }
  if (
    /^(cancel|back|edit|change|wait|hold|रद्द|बदलो|बदल|रुको|बाद में)(?:\s|$)/i.test(normalized)
  ) {
    // Bare "change" / "edit" reopen; "change order" too. Pay switches already returned above.
    return true;
  }
  return /\b(change order|edit order|add more|more items|not yet|pay later|cancel pay|cancel payment|reopen|go back|wait|ruko)\b/i.test(
    normalized,
  );
}

/** Changed mind at the pay prompt — keep the bill open. */
export function hasMindChangeCue(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  return /\b(changed?\s+my\s+mind|change\s+my\s+mind|mind\s+change|actually\s+wait|wait\s+actually|soch\s+liya|pehle\s+wait|abhi\s+(nahi|mat)|not\s+pay(?:ing)?|galat\s+ho\s+gaya|ruko|रुको|बाद में|abhi nahi)\b/i.test(
    normalized,
  );
}

/** Drop one or more lines from the open bill. */
export function isRemoveLineText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  return (
    /\b(remove|hatao|hata\s*do|hata\s*dena|mat\s+do|mat\s+dena|mat\s+daliye|nahi\s+chahiye|don't\s+want|dont\s+want|do\s+not\s+want|skip|chhod(?:o|na)?|chhod\s+do|bina)\b/i.test(
      normalized,
    ) || /नहीं चाहिए|हटा(?:ओ| दो)|छोड़(?:ो| दो)|मत दो/.test(text)
  );
}

/** Clear every out-of-stock (hold) line — no substitute. */
export function isClearOosText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  return (
    /\b(clear\s*oos|skip\s*(?:all\s+)?(?:oos|out\s*of\s*stock)|(?:oos|out\s*of\s*stock)\s*(?:hatao|hata\s*do|clear|skip|chhod|remove)|jo\s+(?:nahi|stock\s+mein\s+nahi)\s+hai|without\s+oos|oos\s+wale)\b/i.test(
      normalized,
    ) || /स्टॉक में नहीं.*(?:छोड़|हटा)|आउट ऑफ़ स्टॉक.*(?:छोड़|हटा)/.test(text)
  );
}

/** Replace an OOS line with something else. */
export function isSubstituteText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  return (
    /\b(instead|substitute|replace|alternative|uske\s+jagah|uski\s+jagah|ke\s+jagah|badle\s*(?:mein|me)?| बदले)\b/i.test(
      normalized,
    ) || /की\s*जगह|के\s*जगह|बदल[ेे]/.test(text)
  );
}

/** Same message both pays and edits — prefer the cart edit. */
export function hasCartEditIntent(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  if (
    isReopenCartText(normalized) ||
    isRemoveLineText(normalized) ||
    isClearOosText(normalized) ||
    isSubstituteText(normalized) ||
    hasMindChangeCue(normalized)
  ) {
    return true;
  }
  return /\b(wait|ruko|hatao|remove|skip|chhod|qty|quantity|sirf\s+\d|only\s+\d|kam\s+kar|zyada\s+kar|make\s+it\s+\d|\d+\s+kar\s+do)\b/i.test(
    normalized,
  );
}

/** "and also 2 milk" after a remove should still merge the add. */
export function hasAdditiveCue(text: string): boolean {
  return /\b(also|aur|and|plus|saath|साथ|और)\b/i.test(text.trim());
}

/** Lowercase, drop punctuation (incl. danda), collapse spaces, strip polite tails. */
export function normalizeCloseText(text: string): string {
  let out = text
    .toLowerCase()
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/[^\p{L}\p{N}\p{M}']+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  for (;;) {
    const next = out.replace(/\s+(?:please|pls|plz|ji|yaar|bhai|bhaiya)$/u, "").trim();
    if (next === out) return out;
    out = next;
  }
}

const FINISH_PHRASES = new Set([
  "nahi bas", "nahin bas", "nahi", "nahin", "bas", "bas itna hi", "bas itna", "bas itna hi chahiye",
  "thats it", "that's it", "that is it", "thats it thanks", "thats everything", "that's everything", "its all", "it's all", "all done",
  "bill", "bill banao", "bill bana do", "bill bana dijiye", "bill bana de", "bill banado", "bill banaiye",
  "ho gaya", "hogaya", "that's all", "thats all", "that is all", "no", "nope", "nah", "done", "ok done",
  "kuch nahi", "ok bill", "okay bill", "ok bill banao", "bas bill", "nahi bas bill", "no bill",
  "बस", "नहीं बस", "नहीं", "बिल", "बिल बनाओ", "बिल बना दो", "बस इतना", "बस इतना ही",
  "हो गया", "और कुछ नहीं", "कुछ नहीं",
  "saaku", "saku", "illa saaku", "illa saku", "bill madi", "bill maadi", "bill madu", "aytu", "ayitu", "illa",
  "ಸಾಕು", "ಬಿಲ್ ಮಾಡಿ", "ಆಯ್ತು", "ಇಲ್ಲ", "ಇಲ್ಲ ಸಾಕು",
  // Tamil / Tanglish
  "podhum", "pothum", "poodhum", "porum", "mudinjathu", "mudinjadhu", "mudinchudhu", "illai", "illai podhum",
  "bill podunga", "bill poduga", "bill podu", "podhum bill",
  "போதும்", "போதுமானது", "முடிந்தது", "முடிந்தது போதும்", "இல்லை", "இல்லை போதும்", "பில் போடுங்கள்", "பில் போடுங்க",
  // Telugu / Telgish
  "chalu", "saripoyindi", "aipoyindi", "ayipoyindi", "ledu", "inka ledu", "inka vaddu", "bill veyyandi", "bill cheyyandi",
  "saripothundi", "చాలు", "సరిపోతుంది", "అయిపోయింది", "లేదు", "ఇంకా లేదు", "ఇంకా వద్దు", "బిల్ వేయండి", "బిల్ చేయండి",
  // Malayalam / Malayalish
  "mathi", "mathiyayi", "mathiyaayi", "mathi bill", "venda", "bill cheyyu", "bill idu", "bill ittu",
  "മതി", "മതിയായി", "വേണ്ട", "ഇല്ല", "ഇല്ല മതി", "ബിൽ ചെയ്യൂ", "ബിൽ ഇടൂ",
]);

const ABANDON_PHRASES = new Set([
  "cancel", "skip", "skip it", "chhodo", "chodo", "chhod do", "chod do", "chhoddo", "rehne do", "rahne do",
  "koi nahi", "koi nahi chhodo", "leave it", "ignore", "ignore it", "forget it", "never mind", "nevermind",
  "छोड़ो", "छोड़ दो", "रहने दो", "कोई नहीं",
]);

const AFFIRMATIVES = new Set([
  "yes", "yeah", "yep", "yup", "ok", "okay", "haan", "ha", "haa", "ji", "हाँ", "हां", "जी",
  "haudu", "howdu", "ಹೌದು", "ಹಾ", "avunu", "అవును", "sare", "సరే", "aama", "ஆமா", "ஆம்", "amam",
  "sheri", "അതെ", "athe", "ശരി", "sari", "ಸರಿ", "சரி",
]);

const BILL_WORDS = new Set(["bill", "బిల్", "ಬಿಲ್", "बिल", "பில்", "ബിൽ"]);

/** Closing verbs / fillers that may sit around "bill" ("bill cheyyi", "చాలు బిల్", "ok bill podu"). */
const BILL_CLOSER_WORDS = new Set([
  // Telugu
  "cheyyi", "cheyyandi", "cheyyu", "chey", "veyyi", "veyyandi", "veyyu", "vey", "idu", "ivvu", "ivvandi", "chalu", "saripoyindi", "saripothundi",
  "చేయి", "చెయ్యి", "చేయండి", "వేయి", "వేయండి", "ఇవ్వండి", "చాలు", "సరిపోతుంది",
  // Kannada
  "madi", "maadi", "madu", "maadu", "haaku", "haki", "saaku", "saku", "aytu", "ayitu",
  "ಮಾಡಿ", "ಮಾಡು", "ಹಾಕಿ", "ಸಾಕು", "ಆಯ್ತು",
  // Tamil
  "podu", "poduga", "podunga", "podungal", "podhum", "pothum", "porum", "pottu",
  "போடு", "போடுங்க", "போடுங்கள்", "போதும்",
  // Malayalam
  "ittu", "idoo", "idu", "cheyyoo", "mathi",
  "ഇടൂ", "ചെയ്യൂ", "മതി",
  // Hindi
  "banao", "bana", "do", "dijiye", "de", "banado", "banaiye", "bas", "kar", "karo", "kardo", "dena", "dedo",
  "बनाओ", "बना", "दो", "दीजिए", "कर", "करो", "बस",
  // English / shared
  "ok", "okay", "ippudu", "ippude", "ab", "abhi", "now", "make", "the", "pls", "please", "ready", "adikku", "adi",
]);

/**
 * "bill cheyyi", "చాలు బిల్", "ok bill podu": one bill word plus only closing verbs / fillers.
 * "bill book", "rahul bill", "bill aur 1 milk" are not closers because another word is present.
 */
function isBillCloser(normalized: string): boolean {
  const tokens = normalized.split(" ").filter(Boolean);
  if (tokens.length < 2 || tokens.length > 5) return false;
  if (tokens.filter((token) => BILL_WORDS.has(token)).length !== 1) return false;
  return tokens.every((token) => BILL_WORDS.has(token) || BILL_CLOSER_WORDS.has(token) || AFFIRMATIVES.has(token));
}

/** Customer says they are finished ("Nahi Bas.", "bill", "ho gaya", "bill cheyyi", ...). Exact phrase only. */
export function isFinishPhrase(text: string): boolean {
  const normalized = normalizeCloseText(text);
  return FINISH_PHRASES.has(normalized) || isBillCloser(normalized);
}

/** Bare yes/no style rejection ("no", "nahi", ambiguous "chalu") that carries no "bas"/"bill" finish cue. */
export function isBareNegation(text: string): boolean {
  return ["no", "nope", "nah", "nahi", "nahin", "नहीं", "illa", "ಇಲ್ಲ", "illai", "இல்லை", "ledu", "లేదు", "ഇല്ല", "venda", "വേണ്ട", "chalu"].includes(normalizeCloseText(text));
}


/**
 * A bare "yes" ("అవును", "ok", "haan ji") with no item in it. At the anything-else prompt it only
 * means "yes, I want more", so it must not become a product line. "ok bill" / "haan bill" are not bare
 * (they carry a bill word) and any finish phrase wins.
 */
export function isBareAffirmative(text: string): boolean {
  const normalized = normalizeCloseText(text);
  return AFFIRMATIVES.has(normalized) && !FINISH_PHRASES.has(normalized);
}

/** Customer drops the line being asked about ("cancel", "skip", "rehne do"). */
export function isAbandonPhrase(text: string): boolean {
  return ABANDON_PHRASES.has(normalizeCloseText(text));
}

/**
 * Customer is finished adding items at the "Anything else?" prompt.
 * Clear yes-to-bill / no-more answers — not payment method (those use paymentMethodFromText).
 */
export function isDoneOrderingText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  if (isFinishPhrase(text)) return true;

  // More items / edits win over a bare "no" buried in an add.
  if (looksLikeCartAddText(normalized) || hasAdditiveCue(normalized)) return false;
  if (
    isRemoveLineText(normalized) ||
    isClearOosText(normalized) ||
    isSubstituteText(normalized) ||
    hasCartEditIntent(normalized)
  ) {
    return false;
  }

  if (
    /^(no|nope|nah|nahi|nahin|na|bas|done|finish(?:ed)?|enough|khatam|बस|नहीं|ना)(?:\s*[.!]*)?$/i.test(
      normalized,
    )
  ) {
    return true;
  }

  // Phrase-level done cues; avoid "no more milk" (item still named).
  if (
    /^(?:nothing\s+else|no\s+more|that'?s\s+all|thats\s+all|all\s+set|i'?m\s+done|im\s+done|no\s+thanks|itna\s+hi|sirf\s+itna|bas\s+itna|aur\s+kuch\s+nahi|kuch\s+nahi)(?:\s*[.!]*)?$/i.test(
      normalized,
    )
  ) {
    return true;
  }

  return (
    /\b(?:bill\s+(?:banao|bana\s*do|please)|make\s+(?:the\s+)?bill|close\s+(?:the\s+)?bill|ready\s+to\s+pay)\b/i.test(
      normalized,
    ) || /और कुछ नहीं|बस इतना|बिल बनाओ|बिल बना दो/.test(text)
  );
}
