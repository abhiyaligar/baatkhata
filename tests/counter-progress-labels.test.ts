import { describe, expect, it } from "vitest";
import { models } from "../lib/config/models";
import {
  ITEMS_STATUS,
  MATCHING_STATUS,
  READING_STATUS,
  REPLY_STATUS,
  STILL_READING_STATUS,
  openInboundStream,
  takeSseEvents,
} from "../lib/inbound-stream";
import type { LanguageId } from "../lib/languages";
import { COUNTER_STAGES, counterStatusLabel } from "../lib/progress-labels";

const LANGUAGES: LanguageId[] = ["en", "hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"];

describe("counter progress labels", () => {
  it("keeps the English wording for en", () => {
    expect(counterStatusLabel("reading", "en", models.chat)).toBe(READING_STATUS);
    expect(counterStatusLabel("matching", "en", models.embed)).toBe(MATCHING_STATUS);
    expect(counterStatusLabel("reply", "en", models.guard)).toBe(REPLY_STATUS);
  });

  it("has a distinct phrase for every stage in all 11 languages, with the model prefix untouched", () => {
    for (const language of LANGUAGES) {
      const seen = new Set<string>();
      for (const stage of COUNTER_STAGES) {
        const model = stage === "matching" ? models.embed : stage === "reply" ? models.guard : models.chat;
        const label = counterStatusLabel(stage, language, model);
        const prefix = stage === "matching" ? "SIE · bge-m3 " : stage === "reply" ? "SIE · Qwen Guard " : "SIE · Google Gemma ";
        expect(label.startsWith(prefix), `${language}/${stage}`).toBe(true);
        expect(label.length).toBeGreaterThan(prefix.length + 3);
        seen.add(label);
      }
      expect(seen.size).toBe(COUNTER_STAGES.length);
    }
    expect(counterStatusLabel("reading", "hi", models.chat)).not.toBe(READING_STATUS);
  });

  it("uses native script for the native-script languages", () => {
    expect(counterStatusLabel("reading", "hi", models.chat)).toMatch(/[\u0900-\u097F]/);
    expect(counterStatusLabel("reading", "kn", models.chat)).toMatch(/[\u0C80-\u0CFF]/);
    expect(counterStatusLabel("reading", "ta", models.chat)).toMatch(/[\u0B80-\u0BFF]/);
    expect(counterStatusLabel("reading", "te", models.chat)).toMatch(/[\u0C00-\u0C7F]/);
    expect(counterStatusLabel("reading", "ml", models.chat)).toMatch(/[\u0D00-\u0D7F]/);
  });

  it("falls back to Hinglish for a language without its own copy", () => {
    expect(counterStatusLabel("items", "mr", models.chat)).toBe(counterStatusLabel("items", "hinglish", models.chat));
  });

  it("localizes the streamed status text, and keeps the model and stage", async () => {
    const response = openInboundStream(async (emit) => {
      emit(ITEMS_STATUS);
      emit(MATCHING_STATUS);
      emit(STILL_READING_STATUS);
      return { ok: true };
    }, "hi");
    const list = takeSseEvents(await response.text()).events.filter((e) => e.event === "status").map((e) => JSON.parse(e.data));
    expect(list.map((s) => s.stage)).toEqual(["reading", "items", "matching", "still_reading"]);
    expect(list[0].text).toBe(counterStatusLabel("reading", "hi", models.chat));
    expect(list[2].text).toBe(counterStatusLabel("matching", "hi", models.embed));
    expect(list[2].model).toBe(models.embed);
  });

  it("stays English with no language", async () => {
    const response = openInboundStream(async () => ({ ok: true }));
    const first = takeSseEvents(await response.text()).events[0]!;
    expect(JSON.parse(first.data).text).toBe(READING_STATUS);
  });
});
