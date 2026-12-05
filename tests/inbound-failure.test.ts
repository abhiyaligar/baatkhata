import { describe, expect, it } from "vitest";
import { httpFailure, SIE_PUBLIC_ERROR } from "../lib/orders";
import { SieRequestError } from "../lib/sie";

describe("customer-facing SIE errors", () => {
  it("never returns a raw SIE message", () => {
    const raw = "MODEL_NOT_FOUND: Model 'openai/whisper-large-v3' not found. Did you mean 'openai/whisper-large-v3-turbo'?";
    const failure = httpFailure(new SieRequestError(raw, 404));
    expect(failure.status).toBe(502);
    expect(failure.body.error).toBe(SIE_PUBLIC_ERROR);
    expect(JSON.stringify(failure.body)).not.toMatch(/MODEL_NOT_FOUND|whisper/i);
  });
});
