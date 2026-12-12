/**
 * Full-number key for matching phones across customer rows. The key is the digits including the
 * country code, so +44 and +91 numbers that share their last ten digits stay different customers.
 * Stored numbers with exactly ten digits are legacy Indian national numbers and get "91" in front.
 */
export const PHONE_KEY_SQL = `(CASE WHEN length(regexp_replace(phone, '\\D', '', 'g')) = 10
  THEN '91' || regexp_replace(phone, '\\D', '', 'g')
  ELSE regexp_replace(phone, '\\D', '', 'g') END)`;

/** Key for an E.164 number such as "+919876543210". */
export function phoneKey(e164: string): string {
  return e164.replace(/\D+/g, "");
}

/** "+919876543210" becomes "+91******3210". Only the country code and last four digits survive. */
export function maskPhone(e164: string): string {
  const digits = e164.replace(/\D+/g, "");
  if (digits.length <= 6) return "******";
  return `+${digits.slice(0, digits.length - 10 > 0 ? digits.length - 10 : 2)}******${digits.slice(-4)}`;
}
