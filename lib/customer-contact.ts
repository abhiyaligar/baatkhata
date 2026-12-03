/** Shared helpers for customer display name + contact phone. */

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
  if (spoken) return spoken;
  const session = typeof sessionName === "string" ? sessionName.trim() : "";
  return session || null;
}
