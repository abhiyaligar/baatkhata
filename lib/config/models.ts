/** SIE Serverless model ids. Change a weak Hindi result here, not at the call site. */
export const models = {
  whisper: "openai/whisper-large-v3-turbo",
  ocr: "zai-org/GLM-OCR",
  chat: "Qwen/Qwen3.5-4B",
  embed: "BAAI/bge-m3",
  rerank: "Qwen/Qwen3-Reranker-0.6B",
  translate: "google/madlad400-3b-mt",
  guard: "Qwen/Qwen3Guard-Gen-4B",
} as const;

export type SieModelRole = keyof typeof models;
export type SieModelId = (typeof models)[SieModelRole];
