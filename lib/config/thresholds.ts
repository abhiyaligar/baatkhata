/** Match and reorder numbers from the product decisions. */
export const acceptScore = 0.75;
export const acceptGap = 0.12;
export const askScore = 0.55;
export const reorderMinConfidence = 0.7;

export const thresholds = {
  acceptScore,
  acceptGap,
  askScore,
  reorderMinConfidence,
} as const;

/** Minutes an order may wait at "Choose payment" before the owner desk cancels it. */
export const DEFAULT_PAYMENT_CHOICE_TTL_MINUTES = 60;

export function paymentChoiceTtlMinutes(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.PAYMENT_CHOICE_TTL_MINUTES);
  return Number.isFinite(raw) && raw >= 5 && raw <= 7 * 24 * 60 ? Math.floor(raw) : DEFAULT_PAYMENT_CHOICE_TTL_MINUTES;
}
