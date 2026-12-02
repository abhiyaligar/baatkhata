import { afterEach, describe, expect, it } from "vitest";
import { sieBaseUrl } from "../lib/sie";

describe("sieBaseUrl", () => {
  const previous = process.env.SIE_BASE_URL;

  afterEach(() => {
    if (previous === undefined) {
      delete process.env.SIE_BASE_URL;
    } else {
      process.env.SIE_BASE_URL = previous;
    }
  });

  it("defaults to the public Superlinked API", () => {
    delete process.env.SIE_BASE_URL;
    expect(sieBaseUrl()).toBe("https://api.superlinked.com");
  });

  it("uses SIE_BASE_URL and strips a trailing slash", () => {
    process.env.SIE_BASE_URL = "https://example.test/sie/";
    expect(sieBaseUrl()).toBe("https://example.test/sie");
  });
});
