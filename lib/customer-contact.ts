import { isMatchStopword } from "./agent/alias-match";
import { isAbandonPhrase, isFinishPhrase, normalizeCloseText } from "./payment-choice";

/** Shared helpers for customer display name + contact phone. */

/** True when the text is a finish/abandon phrase or only stop-words, so it can never be a customer name. */
export function isNonNameAnswer(text: string | null | undefined): boolean {
  if (typeof text !== "string") return false;
  if (isFinishPhrase(text) || isAbandonPhrase(text)) return true;
  const tokens = normalizeCloseText(text).split(" ").filter(Boolean);
  return tokens.length > 0 && tokens.every((t) => isMatchStopword(t));
}

export function normalizePhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\D+/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

export function validatePhone(value: unknown): string | null {
  return normalizePhone(value);
}

/** Match contact numbers allowing optional country-code prefixes (last 10 digits). */
export function phonesMatch(left: unknown, right: unknown): boolean {
  const a = normalizePhone(left);
  const b = normalizePhone(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const aTail = a.slice(-10);
  const bTail = b.slice(-10);
  return aTail.length === 10 && aTail === bTail;
}

/** Prefer a spoken name from the list; fall back to the logged-in Counter profile. */
export function resolveOrderCustomerName(
  extractedName: string | null | undefined,
  sessionName: string | null | undefined,
): string | null {
  const spoken = typeof extractedName === "string" ? extractedName.trim() : "";
  if (spoken && !isNonNameAnswer(spoken)) return spoken;
  const session = typeof sessionName === "string" ? sessionName.trim() : "";
  return session || null;
}

/** Ids of customers that share a contact number (last 10 digits) with another row. */
export function duplicatePhoneIds(rows: Array<{ id: string; phone: string | null }>): Set<string> {
  const byTail = new Map<string, string[]>();
  for (const row of rows) {
    const digits = normalizePhone(row.phone);
    if (!digits) continue;
    const tail = digits.slice(-10);
    byTail.set(tail, [...(byTail.get(tail) ?? []), row.id]);
  }
  const out = new Set<string>();
  for (const ids of byTail.values()) {
    if (ids.length > 1) for (const id of ids) out.add(id);
  }
  return out;
}

export { isReachableEmail } from "./email-reachable";
