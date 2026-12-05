import { HttpError } from "./http-error";
import { MAX_ENTRY_PAISE } from "./udhaar";

/** Rupees typed by the owner (number or "250.50") to whole paise. Rejects zero, negatives, extra decimals and huge values. */
export function rupeesToPaise(value: unknown): number {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text)) throw new HttpError(400, "Enter an amount in rupees, with at most two decimals");
  const paise = Math.round(Number(text) * 100);
  if (paise <= 0) throw new HttpError(400, "Amount must be above zero");
  if (paise > MAX_ENTRY_PAISE) throw new HttpError(400, "Amount is too large");
  return paise;
}
