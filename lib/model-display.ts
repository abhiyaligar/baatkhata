import { chatFallbacks, models } from "./config/models";

/**
 * Display names for SIE models, derived from the ids in lib/config/models.ts so a model change
 * updates every progress label. Model names are never translated.
 */
export function modelDisplayName(modelId: string): string {
  const id = modelId.split(":")[0]!.trim();
  const lower = id.toLowerCase();
  const short = id.split("/").pop() ?? id;
  if (lower.includes("whisper")) return "Whisper";
  if (lower.includes("glm-ocr")) return "GLM-OCR";
  if (lower.includes("bge-")) return short.toLowerCase();
  if (lower.includes("guard")) return "Qwen Guard";
  if (lower.includes("reranker")) return "Qwen Reranker";
  if (lower.startsWith("qwen/")) return "Alibaba Qwen";
  if (lower.includes("gemma")) return "Google Gemma";
  if (lower.includes("madlad")) return "Google MADLAD";
  if (lower.includes("hy-mt")) return "Tencent Hy-MT";
  return short;
}

/** "SIE · <model> <phrase>", e.g. "SIE · Google Gemma is thinking…". */
export function sieLabel(modelId: string, phrase: string): string {
  return `SIE · ${modelDisplayName(modelId)} ${phrase}`;
}

export const thinkingLabel = (modelId: string = models.chat) => sieLabel(modelId, "is thinking…");
export const usingToolsLabel = (modelId: string = models.chat) => sieLabel(modelId, "is using tools…");
export const listeningLabel = (modelId: string = models.whisper) => sieLabel(modelId, "is listening to the voice note…");
export const readingPhotoLabel = (modelId: string = models.ocr) => sieLabel(modelId, "is reading the photo…");
export const matchingShelfLabel = (modelId: string = models.embed) => sieLabel(modelId, "is matching the shelf…");
export const checkingReplyLabel = (modelId: string = models.guard) => sieLabel(modelId, "is checking the reply…");
export const wakingUpLabel = (modelId: string = models.chat) =>
  sieLabel(modelId, "is waking up, this can take a couple of minutes the first time");

/** Label for the model that serves after the primary fails (first entry of chatFallbacks). */
export const fallbackThinkingLabel = () => thinkingLabel(chatFallbacks[0] ?? models.chat);
