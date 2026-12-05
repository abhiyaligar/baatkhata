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
