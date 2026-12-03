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
  if (paymentMethodFromText(normalized)) return false;
  if (
    /^(cancel|back|edit|change|wait|hold|रद्द|बदलो|बदल|रुको|बाद में)(?:\s|$)/i.test(normalized)
  ) {
    return true;
  }
  return /\b(change order|edit order|add more|more items|not yet|pay later|cancel pay|cancel payment|reopen|go back)\b/i.test(
    normalized,
  );
}
