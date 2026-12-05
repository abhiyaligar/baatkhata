/**
 * SIE model ids. A weak Hindi result is a one-line change here.
 * Swap embed to "Qwen/Qwen3-Embedding-4B" if Hindi ranks poorly.
 * Swap rerank to "Qwen/Qwen3-Reranker-4B" if the 0.6B reranker is unavailable.
 * Photo fallback to the chat model is applied in lib/agent/read.ts when OCR is empty.
 *
 * Summary of choices (full table with rejections: docs/agent-pipeline.md):
 * chat gemma-4-31B-it (profile-suffixed id), embed bge-m3, rerank Qwen3-Reranker-0.6B (4B is the upgrade),
 * translate madlad400-3b-mt then Hy-MT2-1.8B. No Sarvam/AI4Bharat model exists on SIE.
 *
 * Voice: prefer full large-v3 when SIE serves it; Serverless currently only lists
 * whisper-large-v3-turbo, so read.ts tries turbo first and falls back to large-v3 on MODEL_NOT_FOUND or a 5xx. Turbo gets a
 * Kannada/Tamil kirana prior-context prompt so noisy notes stay on-product.
 */
export const whisper = "openai/whisper-large-v3";
/** Used when `whisper` is missing on the SIE deployment. */
export const whisperFallback = "openai/whisper-large-v3-turbo";
/**
 * Whisper models read.ts tries, in order. Serverless serves only turbo, so large-v3 is not in the
 * default chain: it always answers MODEL_NOT_FOUND, which costs a failed round trip and can hide the
 * real turbo error. A deployment that serves it sets SIE_WHISPER_MODELS (comma separated ids).
 */
export const whisperChain: readonly string[] = (() => {
  const configured = (process.env.SIE_WHISPER_MODELS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return configured.length > 0 ? configured : [whisperFallback];
})();
export const ocr = "zai-org/GLM-OCR";
/**
 * Chat model for extraction (strict json_schema). SIE only: Sarvam and AI4Bharat
 * models are not served on SIE, so they are not an option.
 * Primary: google/gemma-4-31B-it, non-thinking profile "h100-96k-hires-out8k-no-spec". SIE rejects the
 * bare id with model_not_found: Gemma is only registered under profile-suffixed ids (the ":..." part
 * selects the serving profile). The thinking profiles ("...-thinking-no-spec",
 * "...-thinking-budget512-no-spec") are too slow for a counter reply, so they are not used.
 * Strict json_schema, and the best multilingual field extraction among the chat models.
 * The id contains ":" and "/". /v1/chat/completions takes it in the JSON body; path routes must
 * encodeURIComponent it (lib/sie.ts). The other ids below are unverified for the same suffix requirement.
 * Rejected (checked against the SIE model list, serverless flag):
 *  - gemma-4-26B-A4B / E4B / E2B, Qwen3.6-27B / 35B, Qwen3-4B-Instruct-2507: not serverless.
 *  - Qwen/Qwen3.8-27B-FP8: thinking is on by default, too slow for a chat reply.
 *  - deepseek-ai/DeepSeek-V4.1-Flash-1017, zai-org/GLM-5.3-Flash: serverless, but strict
 *    json_schema and Indic-script extraction are unverified here.
 * Qwen/Qwen3.5-4B is small, but known to work today, so it stays as the final fallback.
 */
export const chat = "google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec";
/** Tried in order when `chat` is missing (MODEL_NOT_FOUND / 404), erroring (5xx) or too slow. */
export const chatFallbacks = ["Qwen/Qwen3.5-4B"] as const;
export const embed = "BAAI/bge-m3";
export const rerank = "Qwen/Qwen3-Reranker-0.6B";
export const translate = "google/madlad400-3b-mt";
/**
 * Tried in order when `translate` fails (script variants, lib/agent/script-variants.ts).
 * Hy-MT2-1.8B is the other serverless translator. Prompt format is unverified live.
 */
export const translateFallbacks = ["tencent/Hy-MT2-1.8B"] as const;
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
