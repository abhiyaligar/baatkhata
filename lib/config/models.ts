/**
 * SIE model ids. A weak Hindi result is a one-line change here.
 * Swap embed to "Qwen/Qwen3-Embedding-4B" if Hindi ranks poorly.
 * Swap rerank to "Qwen/Qwen3-Reranker-4B" if the 0.6B reranker is unavailable.
 * Photo fallback to the chat model is applied in lib/agent/read.ts when OCR is empty.
 *
 * Voice: prefer full large-v3 when SIE serves it; Serverless currently only lists
 * whisper-large-v3-turbo, so read.ts falls back on MODEL_NOT_FOUND. Turbo gets a
 * Kannada/Tamil kirana prior-context prompt so noisy notes stay on-product.
 */
export const whisper = "openai/whisper-large-v3";
/** Used when `whisper` is missing on the SIE deployment. */
export const whisperFallback = "openai/whisper-large-v3-turbo";
export const ocr = "zai-org/GLM-OCR";
export const chat = "Qwen/Qwen3.5-4B";
export const embed = "BAAI/bge-m3";
export const rerank = "Qwen/Qwen3-Reranker-0.6B";
export const translate = "google/madlad400-3b-mt";
export const guard = "Qwen/Qwen3Guard-Gen-4B";

export const models = {
  whisper,
  ocr,
  chat,
  embed,
  rerank,
  translate,
  guard,
} as const;

export type SieModelRole = keyof typeof models;
export type SieModelId = (typeof models)[SieModelRole];
