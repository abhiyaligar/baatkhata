import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { models, whisperFallback } from "../lib/config/models";

const src = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8");

describe("landing page", () => {
  it("links to counter and owner and mentions Infer-a-Thon", () => {
    expect(src).toContain('href="/counter"');
    expect(src).toContain('href="/owner"');
    expect(src).toContain("Infer-a-Thon");
  });

  it("lists the models in use but not the unused translator", () => {
    for (const key of ["chat", "embed", "rerank", "guard", "ocr"]) {
      expect(src).toContain(`models.${key}`);
    }
    expect(src).toContain("whisperFallback");
    expect(whisperFallback).toContain("whisper");
    expect(src).not.toMatch(/madlad/i);
    expect(src).not.toContain("\u2014");
  });
});
