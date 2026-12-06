/** Client-safe input rules for the WhatsApp card. saveWhatsAppConfig in lib/whatsapp-config.ts uses the same checks. */
export const WA_TOKEN_RE = /^[A-Za-z0-9_\-.|]{20,1024}$/;
export const WA_PHONE_ID_RE = /^[0-9]{5,32}$/;
export const WA_VERIFY_RE = /^[A-Za-z0-9_-]{8,256}$/;
export const WA_APP_SECRET_RE = /^[A-Za-z0-9]{16,128}$/;

export const WA_INPUT_ERRORS = {
  token: "The access token should be the long token from Meta, with no spaces.",
  phone_number_id: "The phone number id is the number shown in Meta (digits only).",
  verify_token: "The verify token may use letters, numbers, _ and - only, 8 to 256 characters.",
  app_secret: "The app secret is the letters and numbers shown under App settings in Meta.",
} as const;

export function isValidWhatsAppToken(value: string): boolean {
  return WA_TOKEN_RE.test(value.trim());
}
export function isValidPhoneNumberId(value: string): boolean {
  return WA_PHONE_ID_RE.test(value.trim());
}
export function isValidVerifyToken(value: string): boolean {
  return WA_VERIFY_RE.test(value.trim());
}
export function isValidAppSecret(value: string): boolean {
  return WA_APP_SECRET_RE.test(value.trim());
}
