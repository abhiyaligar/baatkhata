import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  ctor: vi.fn(),
  encode: vi.fn(),
  score: vi.fn(),
  extract: vi.fn(),
  chatCompletions: vi.fn(),
  generate: vi.fn(),
  listModels: vi.fn(),
}));

vi.mock("@superlinked/sie-sdk", async (importActual) => {
  const actual = await importActual<typeof import("@superlinked/sie-sdk")>();
  class FakeClient {
    constructor(baseUrl?: string, options?: unknown) {
      sdk.ctor(baseUrl, options);
    }
    encode = sdk.encode;
    score = sdk.score;
    extract = sdk.extract;
    chatCompletions = sdk.chatCompletions;
    generate = sdk.generate;
    listModels = sdk.listModels;
  }
  return { ...actual, SIEClient: FakeClient };
});

import {
  RequestError,
  ServerError,
  SIEConnectionError,
  ProvisioningError,
} from "@superlinked/sie-sdk";
import {
  SieAuthError,
  SieConfigError,
  SieRequestError,
  chat,
  encode,
  extract,
  generate,
  isSieOutage,
  mapSdkError,
  missingConfiguredModels,
  score,
  warmUp,
} from "../lib/sie";

const savedKey = process.env.SIE_API_KEY;
const savedBase = process.env.SIE_BASE_URL;

beforeEach(() => {
  Object.values(sdk).forEach((fn) => fn.mockReset());
  process.env.SIE_API_KEY = "test-key";
  delete process.env.SIE_BASE_URL;
});

afterEach(() => {
  vi.useRealTimers();
  if (savedKey === undefined) delete process.env.SIE_API_KEY;
  else process.env.SIE_API_KEY = savedKey;
  if (savedBase === undefined) delete process.env.SIE_BASE_URL;
  else process.env.SIE_BASE_URL = savedBase;
});

describe("lib/sie on the SDK: errors", () => {
  it("throws SieConfigError before building a client when the key is missing", async () => {
    delete process.env.SIE_API_KEY;
    await expect(encode("m", ["a"])).rejects.toBeInstanceOf(SieConfigError);
    expect(sdk.ctor).not.toHaveBeenCalled();
    expect(sdk.encode).not.toHaveBeenCalled();
  });

  it("maps 401 and 403 to SieAuthError, which is not an outage", async () => {
    sdk.encode.mockRejectedValueOnce(new RequestError("bad key", "unauthorized", 401));
    const err = await encode("m", ["a"]).catch((e) => e);
    expect(err).toBeInstanceOf(SieAuthError);
    expect(err.status).toBe(401);
    expect(isSieOutage(err)).toBe(false);

    sdk.score.mockRejectedValueOnce(new RequestError("nope", undefined, 403));
    await expect(score("m", "q", [{ id: "1", text: "t" }])).rejects.toBeInstanceOf(SieAuthError);
  });

  it("keeps MODEL_NOT_FOUND detectable in the message and as a 404", async () => {
    sdk.chatCompletions.mockRejectedValueOnce(new RequestError("model x not found", "MODEL_NOT_FOUND", 404));
    const err = await chat({ model: "x", messages: [{ role: "user", content: "hi" }] }).catch((e) => e);
    expect(err).toBeInstanceOf(SieRequestError);
    expect(err.status).toBe(404);
    expect(err.message).toMatch(/MODEL_NOT_FOUND/);
    expect(isSieOutage(err)).toBe(false);
  });

  it("does not duplicate the code when the message already carries it", () => {
    const err = mapSdkError(new RequestError("MODEL_NOT_FOUND: gone", "MODEL_NOT_FOUND", 404)) as Error;
    expect(err.message).toBe("MODEL_NOT_FOUND: gone");
  });

  it("maps connection read timeouts to a 504 outage", () => {
    const err = mapSdkError(new SIEConnectionError("aborted", "timeout")) as SieRequestError;
    expect(err).toBeInstanceOf(SieRequestError);
    expect(err.status).toBe(504);
    expect(isSieOutage(err)).toBe(true);
  });

  it("maps connect failures, 5xx and capacity errors to outages", () => {
    const connect = mapSdkError(new SIEConnectionError("ECONNREFUSED", "connect")) as SieRequestError;
    expect(connect.status).toBe(503);
    const server = mapSdkError(new ServerError("boom", "INTERNAL", 500)) as SieRequestError;
    expect(server.status).toBe(500);
    expect(isSieOutage(server)).toBe(true);
    const prov = mapSdkError(new ProvisioningError("no gpu")) as SieRequestError;
    expect(prov.status).toBe(503);
    expect(isSieOutage(prov)).toBe(true);
  });

  it("treats 429 as an outage and 400 as a plain request error", () => {
    expect(isSieOutage(mapSdkError(new RequestError("slow", "rate", 429)))).toBe(true);
    expect(isSieOutage(mapSdkError(new RequestError("bad", "invalid", 400)))).toBe(false);
  });

  it("returns a 504 when the SDK outlives the call budget", async () => {
    vi.useFakeTimers();
    sdk.encode.mockReturnValueOnce(new Promise(() => undefined));
    const pending = encode("m", ["a"], { retry: false, timeoutMs: 4000 }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(4001);
    const err = await pending;
    expect(err).toBeInstanceOf(SieRequestError);
    expect(err.status).toBe(504);
  });
});

describe("lib/sie on the SDK: option mapping", () => {
  it("passes key, base URL, timeout and fail-fast retry to the client", async () => {
    sdk.encode.mockResolvedValueOnce([{ dense: new Float32Array([1]) }]);
    await encode("m", ["a"], { retry: false, timeoutMs: 4000 });
    expect(sdk.ctor).toHaveBeenCalledWith("https://api.superlinked.com", {
      apiKey: "test-key",
      timeoutMs: 4000,
      waitForCapacity: false,
      provisionTimeout: 4000,
    });
  });

  it("uses SIE_BASE_URL and a 4 minute budget when retrying", async () => {
    process.env.SIE_BASE_URL = "https://sie.example.test/";
    sdk.encode.mockResolvedValueOnce([{ dense: new Float32Array([1]) }]);
    await encode("m", ["a"]);
    expect(sdk.ctor).toHaveBeenCalledWith("https://sie.example.test", {
      apiKey: "test-key",
      timeoutMs: 150_000,
      waitForCapacity: true,
      provisionTimeout: 240_000,
    });
  });
});

describe("lib/sie on the SDK: results", () => {
  it("converts Float32Array dense vectors to number[]", async () => {
    sdk.encode.mockResolvedValueOnce([
      { dense: new Float32Array([0.5, -0.25, 2]) },
      { dense: new Float32Array([1, 2, 3]) },
    ]);
    const out = await encode("BAAI/bge-m3", ["a", "b"]);
    expect(out).toEqual([
      [0.5, -0.25, 2],
      [1, 2, 3],
    ]);
    expect(Array.isArray(out[0])).toBe(true);
    expect(`[${out[0].join(",")}]`).toBe("[0.5,-0.25,2]");
    expect(sdk.encode.mock.calls[0][1]).toEqual([{ text: "a" }, { text: "b" }]);
    expect(sdk.encode.mock.calls[0][2]).toEqual({ outputTypes: ["dense"] });
  });

  it("rejects a missing or non-finite dense vector as a 502", async () => {
    sdk.encode.mockResolvedValueOnce([{}]);
    await expect(encode("m", ["a"])).rejects.toMatchObject({ status: 502 });
    sdk.encode.mockResolvedValueOnce([{ dense: new Float32Array([NaN]) }]);
    await expect(encode("m", ["a"])).rejects.toMatchObject({ status: 502 });
  });

  it("maps score results to ScoreRow", async () => {
    sdk.score.mockResolvedValueOnce({
      scores: [
        { itemId: "b", score: 0.9, rank: 0 },
        { itemId: "a", score: 0.1, rank: 1 },
      ],
    });
    const rows = await score("rr", "q", [
      { id: "a", text: "x" },
      { id: "b", text: "y" },
    ]);
    expect(rows).toEqual([
      { itemId: "b", score: 0.9, rank: 0 },
      { itemId: "a", score: 0.1, rank: 1 },
    ]);
    expect(sdk.score.mock.calls[0][1]).toEqual({ text: "q" });
  });

  it("sends extract bytes and splits instruction from runtime options", async () => {
    sdk.extract.mockResolvedValueOnce([{ id: "0", data: { text: "hello" }, entities: [], request: { x: 1 } }]);
    const out = await extract(
      "openai/whisper-large-v3",
      [{ audio: { data: Buffer.from("abc").toString("base64"), format: "wav" } }],
      { task: "transcribe", instruction: "prior" },
    );
    const [, items, opts] = sdk.extract.mock.calls[0];
    expect(Buffer.from(items[0].audio.data).toString()).toBe("abc");
    expect(items[0].audio.format).toBe("wav");
    expect(opts).toEqual({ instruction: "prior", adapterOptions: { task: "transcribe" } });
    expect(out.items[0]).toEqual({ id: "0", data: { text: "hello" }, entities: [] });
    expect(out.model).toBe("openai/whisper-large-v3");
  });

  it("normalises image formats for OCR", async () => {
    sdk.extract.mockResolvedValueOnce([{ entities: [], data: "ok" }]);
    await extract("zai-org/GLM-OCR", [{ images: [{ data: "AAAA", format: "jpg" }] }]);
    expect(sdk.extract.mock.calls[0][1][0].images[0].format).toBe("jpeg");
    expect(sdk.extract.mock.calls[0][2]).toEqual({});
  });
});

describe("lib/sie on the SDK: chat and generate", () => {
  const model = "google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec";

  it("passes json_schema, tools and the ':' model id through, and returns tool calls", async () => {
    sdk.chatCompletions.mockResolvedValueOnce({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            content: "<think>x</think>ok",
            tool_calls: [{ id: "c1", type: "function", function: { name: "find", arguments: '{"q":"a"}' } }],
          },
        },
      ],
    });
    const format = { type: "json_schema", json_schema: { name: "s", strict: true, schema: { type: "object" } } };
    const tools = [{ type: "function" as const, function: { name: "find", parameters: { type: "object" } } }];
    const out = await chat(
      { model, messages: [{ role: "user", content: "hi" }], response_format: format, tools, tool_choice: "auto" },
      { retry: false, timeoutMs: 20_000 },
    );
    const [req, opts] = sdk.chatCompletions.mock.calls[0];
    expect(req.model).toBe(model);
    expect(req.response_format).toEqual(format);
    expect(req.tools).toEqual(tools);
    expect(req.tool_choice).toBe("auto");
    expect(req.temperature).toBe(0);
    expect(req.max_tokens).toBe(512);
    expect(opts).toEqual({ timeoutMs: 20_000, waitForCapacity: false, provisionTimeoutMs: 20_000 });
    expect(out.content).toBe("ok");
    expect(out.finishReason).toBe("tool_calls");
    expect(out.toolCalls).toEqual([
      { id: "c1", type: "function", function: { name: "find", arguments: '{"q":"a"}' } },
    ]);
    expect(out.message.tool_calls).toHaveLength(1);
  });

  it("generate strips think blocks and unescapes entities", async () => {
    sdk.generate.mockResolvedValueOnce({ text: "<think>t</think> a &amp; b " });
    const text = await generate("google/madlad400-3b-mt", "<2hi> hello", { max_new_tokens: 64 }, { retry: false, timeoutMs: 9000 });
    expect(text).toBe("a & b");
    expect(sdk.generate.mock.calls[0][0]).toBe("google/madlad400-3b-mt");
    expect(sdk.generate.mock.calls[0][2]).toMatchObject({ maxNewTokens: 64, temperature: 0, timeoutMs: 9000, waitForCapacity: false });
  });
});

describe("lib/sie on the SDK: model check and warm-up", () => {
  it("reports configured ids that are not listed, ignoring profile suffixes", async () => {
    sdk.listModels.mockResolvedValueOnce([{ name: "BAAI/bge-m3" }, { name: "google/gemma-4-31B-it" }]);
    const out = await missingConfiguredModels(["BAAI/bge-m3", "google/gemma-4-31B-it:prof", "nope/model"]);
    expect(out).toEqual({ missing: ["nope/model"], checked: true });
  });

  it("does not throw when listing fails", async () => {
    sdk.listModels.mockRejectedValueOnce(new RequestError("no", "x", 500));
    expect(await missingConfiguredModels(["a"])).toEqual({ missing: [], checked: false });
  });

  it("warmUp sends one small request per model and reports failures", async () => {
    sdk.encode.mockResolvedValueOnce([{ dense: new Float32Array([1]) }]);
    sdk.score.mockRejectedValueOnce(new RequestError("gone", "MODEL_NOT_FOUND", 404));
    sdk.chatCompletions.mockResolvedValueOnce({ choices: [{ message: { content: "h" } }] });
    const out = await warmUp({ embed: "e", rerank: "r", chat: "c" });
    expect(out.map((r) => [r.model, r.ok])).toEqual([
      ["e", true],
      ["r", false],
      ["c", true],
    ]);
    expect(sdk.chatCompletions.mock.calls[0][0].max_tokens).toBe(1);
  });
});
