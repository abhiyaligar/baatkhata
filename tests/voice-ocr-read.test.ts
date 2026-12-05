import { describe, expect, it } from "vitest";
import {
  cleanOcrList,
  cleanTranscript,
  textFromExtract,
  WHISPER_LIST_PROMPT,
  whisperExtractParams,
} from "../lib/agent/read";
import { heuristicListLines, normalizeSpokenList } from "../lib/agent/extract";
import { models, whisperFallback } from "../lib/config/models";

describe("noisy Whisper + shopping-list OCR into extract", () => {
  it("seeds Whisper with Kannada / Tamil kirana prior context", () => {
    const params = whisperExtractParams();
    expect(params).not.toHaveProperty("task");
    expect(String(params.instruction)).toContain("yanni");
    expect(WHISPER_LIST_PROMPT).toMatch(/ಎಣ್ಣೆ/);
    expect(WHISPER_LIST_PROMPT).toMatch(/பிஸ்கட்/);
    expect(WHISPER_LIST_PROMPT).toMatch(/Maggi 12 wala box/);
    expect(models.whisper).toBe("openai/whisper-large-v3");
    expect(whisperFallback).toBe("openai/whisper-large-v3-turbo");
  });

  it("cleans looped Whisper filler without wiping real list words", () => {
    expect(cleanTranscript("  Maggi 12 wala box.  ")).toBe("Maggi 12 wala box.");
    expect(cleanTranscript("thank you thank you thank you")).toBe("");
    expect(cleanTranscript("onda lux soap onda lux soap onda lux soap")).toBe("onda lux soap");
    expect(cleanTranscript("இரண்டு பிஸ்கட் மற்றும் ஒரு டூத் பிரஷ்")).toBe(
      "இரண்டு பிஸ்கட் மற்றும் ஒரு டூத் பிரஷ்",
    );
  });

  it("reads GLM-OCR markdown entities and folds lines into extractable list text", () => {
    const fromSie = textFromExtract({
      entities: [{ text: "1 atta 5kg\n\noil\n\n2 biscuits", label: "markdown", score: 1 }],
      data: {},
    });
    expect(fromSie).toContain("oil");
    const cleaned = cleanOcrList(fromSie);
    expect(cleaned).toBe("1 atta 5kg, oil, 2 biscuits");
    expect(normalizeSpokenList(cleaned)).toBe("1 atta 5kg, oil, 2 biscuit");
    // Heuristic keeps countable lines; bare "oil" still reaches the chat extractor via cleaned text.
    expect(heuristicListLines(cleaned).map((line) => [line.qty, line.phrase.toLowerCase()])).toEqual([
      [1, "atta 5kg"],
      [2, "biscuit"],
    ]);
  });

  it("strips markdown bullets and keeps Indic shopping lines", () => {
    expect(
      cleanOcrList(`# list
- onda lux soap
- ಒಂದು ಸನ್‌ಫ್ಲವರ್ ಎಣ್ಣೆ
1. toothbrush`),
    ).toBe("onda lux soap, ಒಂದು ಸನ್‌ಫ್ಲವರ್ ಎಣ್ಣೆ, 1 toothbrush");

    const tanglish = cleanOcrList("iru biscuit\n\noru toothbrush");
    expect(tanglish).toBe("iru biscuit, oru toothbrush");
  });

  it("feeds cleaned Kannada OCR into the same heuristic extract path", () => {
    const cleaned = cleanOcrList("ಒಂದು ಲಕ್ಸ್ ಸೋಪ್\n\nಒಂದು ಸನ್‌ಫ್ಲವರ್ ಎಣ್ಣೆ");
    expect(cleaned).toContain("ಎಣ್ಣೆ");
    const lines = heuristicListLines(cleaned);
    expect(lines.map((line) => line.gloss || line.phrase)).toEqual(["lux soap", "sunflower oil"]);
  });
});

describe("voice/photo preview before building the bill", () => {
  it("returns the trimmed transcript or OCR text for correction", async () => {
    const { buildMediaPreview } = await import("../lib/agent/read");
    expect(buildMediaPreview("voice", "  2 maggi, 1 atta \n")).toEqual({ format: "voice", text: "2 maggi, 1 atta" });
    expect(buildMediaPreview("image", "oil, 2 biscuits").format).toBe("image");
  });

  it("refuses an empty read instead of showing a blank draft", async () => {
    const { buildMediaPreview, ReadInputError } = await import("../lib/agent/read");
    expect(() => buildMediaPreview("voice", "   ")).toThrow(ReadInputError);
    expect(() => buildMediaPreview("image", "")).toThrow(/photo/);
  });

  it("rejects a preview with both or neither media", async () => {
    const { previewMedia, ReadInputError } = await import("../lib/agent/read");
    await expect(previewMedia({})).rejects.toBeInstanceOf(ReadInputError);
  });
});

describe("whisper model chain and fallback", () => {
  it("defaults to turbo only, because large-v3 is not served on Serverless", async () => {
    const { whisperChain } = await import("../lib/config/models");
    expect([...whisperChain]).toEqual(["openai/whisper-large-v3-turbo"]);
  });
});
