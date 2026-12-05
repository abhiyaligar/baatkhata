import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => {
  // large-v3 is only in the chain when a deployment configures it.
  process.env.SIE_WHISPER_MODELS = "openai/whisper-large-v3-turbo,openai/whisper-large-v3";
  return { extract: vi.fn() };
});

vi.mock("@superlinked/sie-sdk", async (importActual) => {
  const actual = await importActual<typeof import("@superlinked/sie-sdk")>();
  class FakeClient {
    extract = sdk.extract;
  }
  return { ...actual, SIEClient: FakeClient };
});

import { RequestError, ServerError } from "@superlinked/sie-sdk";
import { resetWhisperFailureReports, sanitizeWhisperParams, transcribe, whisperExtractParams, WHISPER_LIST_PROMPT } from "../lib/agent/read";
import { SieRequestError } from "../lib/sie";

const TURBO = "openai/whisper-large-v3-turbo";
const V3 = "openai/whisper-large-v3";
const file = { bytes: Buffer.from([1, 2, 3, 4]), filename: "note.wav", mime: "audio/wav" };
const ok = (text: string) => [{ data: { text } }];
const saved = process.env.SIE_API_KEY;

beforeEach(() => {
  sdk.extract.mockReset();
  resetWhisperFailureReports();
  process.env.SIE_API_KEY = "test-key";
});
afterEach(() => {
  vi.restoreAllMocks();
  if (saved === undefined) delete process.env.SIE_API_KEY;
  else process.env.SIE_API_KEY = saved;
});

describe("transcribe", () => {
  it("sends the audio item, and instruction the way the SDK expects", async () => {
    sdk.extract.mockResolvedValueOnce(ok("Maggi 12 wala box"));
    expect(await transcribe(file)).toBe("Maggi 12 wala box");
    const [model, items, options] = sdk.extract.mock.calls[0]!;
    expect(model).toBe(TURBO);
    expect(items[0].audio.data).toBeInstanceOf(Uint8Array);
    expect(Array.from(items[0].audio.data)).toEqual([1, 2, 3, 4]);
    expect(items[0].audio.format).toBe("wav");
    expect(options.instruction).toBe(WHISPER_LIST_PROMPT);
    expect(options.adapterOptions).toBeUndefined();
  });

  it("never sends task, and only allowed keys reach adapterOptions", async () => {
    expect(whisperExtractParams()).toEqual({ instruction: WHISPER_LIST_PROMPT });
    expect(whisperExtractParams({ language: "kn" })).toEqual({ instruction: WHISPER_LIST_PROMPT, language: "kn" });
    expect(
      sanitizeWhisperParams({ task: "transcribe", language: "hi", temperature: 0, timestamp_granularities: ["word"], bogus: 1, instruction: "x" }),
    ).toEqual({ language: "hi", temperature: 0, timestamp_granularities: ["word"], instruction: "x" });
    sdk.extract.mockResolvedValueOnce(ok("hello"));
    await transcribe(file);
    const options = sdk.extract.mock.calls[0]![2];
    expect(options.adapterOptions ?? {}).not.toHaveProperty("task");
  });

  it("reports the turbo error, not a later MODEL_NOT_FOUND, when every model fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    sdk.extract
      .mockRejectedValueOnce(new ServerError("unsupported Whisper options: task", "INTERNAL", 500))
      .mockRejectedValueOnce(new RequestError("Model 'openai/whisper-large-v3' not found", "MODEL_NOT_FOUND", 404));
    await expect(transcribe(file)).rejects.toThrow(/unsupported Whisper options/);
  });

  it.each([
    ["404 MODEL_NOT_FOUND", new RequestError("model missing", "MODEL_NOT_FOUND", 404)],
    ["400 with MODEL_NOT_FOUND code", new RequestError("Model 'x' not served", "MODEL_NOT_FOUND", 400)],
    ["500", new ServerError("boom", "INTERNAL", 500)],
    ["503", new ServerError("loading", "UNAVAILABLE", 503)],
  ])("falls back to large-v3 when turbo fails with %s", async (_label, error) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    sdk.extract.mockRejectedValueOnce(error).mockResolvedValueOnce(ok("hello"));
    expect(await transcribe(file)).toBe("hello");
    expect(sdk.extract.mock.calls.map((call) => call[0])).toEqual([TURBO, V3]);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]![0]);
    expect(line).toContain(TURBO);
    expect(line).not.toContain("test-key");
  });

  it("does not fall back on a plain 400 bad request, and logs the reason once per process", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    sdk.extract.mockRejectedValue(new RequestError("bad audio", "invalid_request", 400));
    await expect(transcribe(file)).rejects.toBeInstanceOf(SieRequestError);
    await expect(transcribe(file)).rejects.toBeInstanceOf(SieRequestError);
    expect(sdk.extract).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/status 400.*bad audio.*no more models/);
  });

  it("clips the logged message and throws the last error when every model fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    sdk.extract.mockRejectedValue(new ServerError("x".repeat(500), "INTERNAL", 500));
    await expect(transcribe(file)).rejects.toBeInstanceOf(SieRequestError);
    expect(sdk.extract).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(2);
    for (const call of warn.mock.calls) expect(String(call[0]).length).toBeLessThan(300);
  });
});
