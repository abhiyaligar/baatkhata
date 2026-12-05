import { describe, expect, it } from "vitest";
import { formatPercent, nextChatTitle, pluralize } from "../lib/format";

describe("formatPercent", () => {
  it("rounds ratios to whole percent", () => {
    expect(formatPercent(0.7142857142857143)).toBe("71%");
    expect(formatPercent(1)).toBe("100%");
    expect(formatPercent("0.5")).toBe("50%");
  });
  it("handles bad input", () => {
    expect(formatPercent(null)).toBe("—");
    expect(formatPercent(Number.NaN)).toBe("—");
    expect(formatPercent(3)).toBe("100%");
  });
});

describe("pluralize", () => {
  it("uses singular only for 1", () => {
    expect(pluralize(1, "unit")).toBe("1 unit");
    expect(pluralize(2, "unit")).toBe("2 units");
    expect(pluralize(0, "unit")).toBe("0 units");
  });
});

describe("nextChatTitle", () => {
  it("avoids duplicate titles", () => {
    expect(nextChatTitle([])).toBe("Chat 1");
    expect(nextChatTitle(["Chat 1"])).toBe("Chat 2");
    expect(nextChatTitle(["Chat 2", "Chat 3"])).toBe("Chat 4");
  });
});
