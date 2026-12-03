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
