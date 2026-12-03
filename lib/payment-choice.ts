/** Map a free-text payment answer to counter or upi. */
export function paymentMethodFromText(text: string): "counter" | "upi" | null {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return null;
  if (
    /^(upi|gpay|google\s*pay|phonepe|paytm|online|contactless|scan)$/i.test(normalized) ||
    /\b(upi|gpay|phonepe|paytm)\b/i.test(normalized)
  ) {
    return "upi";
  }
  if (
    /^(counter|cash|dukaan|shop|store|नकद|कैश|काउंटर)$/i.test(normalized) ||
    /\b(counter|cash|dukaan|at\s+shop|at\s+the\s+shop)\b/i.test(normalized)
  ) {
    return "counter";
  }
  return null;
}

/** Customer wants to tweak the bill instead of paying yet. */
export function isReopenCartText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  if (hasMindChangeCue(normalized)) return true;
  // Pure Counter/UPI answers are not reopen — but "wait … counter" is.
  if (paymentMethodFromText(normalized) && !/\b(wait|ruko|edit|change|cancel|remove|hatao|skip|add more|not yet|mind|बाद में|रुको)\b/i.test(normalized)) {
    return false;
  }
  if (
    /^(cancel|back|edit|change|wait|hold|रद्द|बदलो|बदल|रुको|बाद में)(?:\s|$)/i.test(normalized)
  ) {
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
