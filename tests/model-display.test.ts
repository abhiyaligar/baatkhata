import { describe, expect, it } from "vitest";
import { chatFallbacks, models } from "../lib/config/models";
import {
  checkingReplyLabel,
  fallbackThinkingLabel,
  listeningLabel,
  matchingShelfLabel,
  modelDisplayName,
  readingPhotoLabel,
  thinkingLabel,
  usingToolsLabel,
  wakingUpLabel,
} from "../lib/model-display";
import { encodeSse, openInboundStream, readInboundStream, stillReadingStatus } from "../lib/inbound-stream";
import { BUSY_STATUS, SLOW_STATUS, TOOLS_STATUS, composerState } from "../lib/owner-ai-composer";

describe("model display names", () => {
  it("maps ids to vendor and family", () => {
    expect(modelDisplayName("google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec")).toBe("Google Gemma");
    expect(modelDisplayName("Qwen/Qwen3.5-4B")).toBe("Alibaba Qwen");
    expect(modelDisplayName("openai/whisper-large-v3-turbo")).toBe("Whisper");
    expect(modelDisplayName("zai-org/GLM-OCR")).toBe("GLM-OCR");
    expect(modelDisplayName("BAAI/bge-m3")).toBe("bge-m3");
    expect(modelDisplayName("Qwen/Qwen3Guard-Gen-4B")).toBe("Qwen Guard");
    expect(modelDisplayName("Qwen/Qwen3-Reranker-0.6B")).toBe("Qwen Reranker");
    expect(modelDisplayName("google/madlad400-3b-mt")).toBe("Google MADLAD");
  });

  it("builds labels from the configured ids", () => {
    expect(thinkingLabel()).toBe("SIE · Google Gemma is thinking…");
    expect(usingToolsLabel()).toBe("SIE · Google Gemma is using tools…");
    expect(listeningLabel()).toBe("SIE · Whisper is listening to the voice note…");
    expect(readingPhotoLabel()).toBe("SIE · GLM-OCR is reading the photo…");
    expect(matchingShelfLabel()).toBe("SIE · bge-m3 is matching the shelf…");
    expect(checkingReplyLabel()).toBe("SIE · Qwen Guard is checking the reply…");
    expect(wakingUpLabel()).toContain("is waking up, this can take a couple of minutes the first time");
  });

  it("uses the Alibaba Qwen label when the fallback serves", () => {
    expect(chatFallbacks[0]).toBe("Qwen/Qwen3.5-4B");
    expect(fallbackThinkingLabel()).toBe("SIE · Alibaba Qwen is thinking…");
    expect(stillReadingStatus(chatFallbacks[0]!)).toBe("SIE · Alibaba Qwen is still reading the list…");
  });
});

describe("owner chat labels", () => {
  it("shows SIE labels while busy and when slow", () => {
    expect(composerState({ busy: true, busyForMs: 1000, hasContent: true }).status).toBe(BUSY_STATUS);
    expect(composerState({ busy: true, busyForMs: 20_000, hasContent: true }).status).toBe(SLOW_STATUS);
    expect(TOOLS_STATUS).toBe(`SIE · ${modelDisplayName(models.chat)} is using tools…`);
  });
});

describe("counter SSE status payloads", () => {
  it("carry the serving model and stage", async () => {
    const response = openInboundStream(async (emit) => {
      emit(stillReadingStatus("Qwen/Qwen3.5-4B"), { model: "Qwen/Qwen3.5-4B", stage: "still_reading" });
      return { ok: true };
    });
    const raw = await response.text();
    expect(raw).toContain(encodeSse("status", { text: "SIE · Google Gemma is reading the list…", model: models.chat, stage: "reading" }));
    expect(raw).toContain('"model":"Qwen/Qwen3.5-4B"');
    const seen: Array<{ text: string; model?: string }> = [];
    await readInboundStream(
      new Response(raw),
      (text, info) => seen.push({ text, model: info?.model }),
    );
    expect(seen[0]).toEqual({ text: "SIE · Google Gemma is reading the list…", model: models.chat });
    expect(seen[1]!.model).toBe("Qwen/Qwen3.5-4B");
  });
});
