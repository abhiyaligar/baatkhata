/**
 * Upper bounds for model calls. Every SIE call on the customer path must give
 * up quickly so the deterministic rules can answer instead of a spinner.
 */
/** Text calls: extract, embed, rerank. Rules take over after this. */
export const textModelTimeoutMs = 9_000;
/** Voice and photo reads are slower but still bounded. */
export const mediaModelTimeoutMs = 30_000;
/** Safety-guard call on outgoing replies. */
export const guardTimeoutMs = 8_000;

export const textModelCall = { timeoutMs: textModelTimeoutMs, retry: false } as const;
export const mediaModelCall = { timeoutMs: mediaModelTimeoutMs, retry: false } as const;

/** Extraction primary model (31B): allowed longer than other text calls. */
export const extractPrimaryTimeoutMs = 20_000;
/** Whole extraction chain (primary + fallbacks). Rules answer after this. */
export const extractDeadlineMs = 45_000;
export const extractPrimaryCall = { timeoutMs: extractPrimaryTimeoutMs, retry: false } as const;
