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
