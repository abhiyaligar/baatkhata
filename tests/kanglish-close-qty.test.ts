import { describe, expect, it } from "vitest";
import { isDoneOrderingText, isFinishPhrase } from "../lib/payment-choice";
import { parseListByRules } from "../lib/agent/rule-parse";

describe("Kannada/Kanglish closers", () => {
  it.each([
    "bas", "saaku", "saku", "illa saaku", "bill madi", "bill maadi", "bill madu", "aytu", "ayitu", "illa",
    "ಸಾಕು", "ಬಿಲ್ ಮಾಡಿ", "ಆಯ್ತು", "ಇಲ್ಲ", "ಇಲ್ಲ ಸಾಕು", "Saaku.",
  ])("finish: %s", (t) => {
    expect(isFinishPhrase(t)).toBe(true);
    expect(isDoneOrderingText(t)).toBe(true);
  });
  it("bare illa closes the same way as no and nahi", () => {
    for (const t of ["no", "nahi", "illa", "ಇಲ್ಲ"]) expect(isDoneOrderingText(t)).toBe(true);
  });
  it("cart add still wins", () => {
    expect(isDoneOrderingText("2 maggi beku")).toBe(false);
  });
});

describe("Kannada quantity words", () => {
  it.each([
    ["Onda Parle - G", 1], ["ondu Parle - G", 1], ["eradu Parle - G", 2], ["mooru Parle - G", 3],
    ["naalku Parle - G", 4], ["aidu Parle - G", 5], ["ಎರಡು Parle - G", 2],
  ])("%s", (t, q) => {
    const r = parseListByRules(t);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]!.qty).toBe(q);
    expect(r.lines[0]!.phrase.toLowerCase()).toContain("parle");
    expect(r.lines[0]!.explicitQty).toBe(true);
  });
});

describe("extractOrder rules path", () => {
  it("Onda Parle - G resolves without the model", async () => {
    const { extractOrder } = await import("../lib/agent/extract");
    const out = await extractOrder("Onda Parle - G");
    expect(out.lines).toHaveLength(1);
    expect(out.lines[0]!.qty).toBe(1);
    expect(out.lines[0]!.phrase.toLowerCase()).toContain("parle");
  });
});
