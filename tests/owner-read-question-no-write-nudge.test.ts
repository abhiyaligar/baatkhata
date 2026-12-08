import { describe, expect, it } from "vitest";
import { claimsWriteSuccess, isAnsweredReadQuestion } from "../lib/owner-assistant";

describe("a read-only price question is not nudged to call a write tool (QA row 101)", () => {
  const trace = [{ name: "suggest_price", ok: true, summary: "Suggested price for ATTA-5" }];

  it("'is my price for ATTA-5 right?' answered by suggest_price skips the write-tool nudge", () => {
    expect(claimsWriteSuccess("Your ATTA-5 price of ₹240 is priced right: the suggested price matches.")).toBe(true);
    expect(isAnsweredReadQuestion("is my price for ATTA-5 right?", trace)).toBe(true);
  });

  it("a write request still gets the nudge", () => {
    expect(isAnsweredReadQuestion("update price of ATTA-5 to 250", trace)).toBe(false);
    expect(isAnsweredReadQuestion("set ATTA-5 price to 250", trace)).toBe(false);
  });

  it("a plain product lookup does not count as an answer", () => {
    expect(isAnsweredReadQuestion("is my price for ATTA-5 right?", [{ name: "search_products", ok: true, summary: "Found 1" }])).toBe(false);
  });
});
