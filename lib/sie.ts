/**
 * SIE client, built on the official SDK (@superlinked/sie-sdk). Business rules do not live here.
 * Base URL defaults to https://api.superlinked.com. Override with SIE_BASE_URL.
 * Auth is Bearer SIE_API_KEY. A missing key throws before any network call.
 *
 * The exported functions, return shapes and error classes predate the SDK and are kept so
 * callers do not change. SDK errors are mapped into SieConfigError / SieAuthError /
 * SieRequestError (see mapSdkError). All five endpoints (extract, encode, score, chat,
 * generate) go through the SDK; no hand-written fetch remains.
 *
 * Timeouts and retries. The SDK has no per-call AbortSignal for encode / score / extract, so
 * each call builds a short-lived SIEClient configured from the call options:
 *   - timeoutMs          -> SDK per-attempt read timeout (default 150s).
 *   - retry !== false    -> SDK waitForCapacity (cold-start / Retry-After / MODEL_LOADING waits),
 *                           bounded by provisionTimeout = 4 min. retry: false means fail fast and
 *                           provisionTimeout = timeoutMs, so waits never exceed the caller budget.
 *   - A hard deadline (4 min with retry, timeoutMs without) races the SDK call, so the total
 *     never exceeds the budget even if SDK waits stack.
 * The SDK never re-sends a request after a read timeout, and never re-sends chat / generate
 * after a connection failure (billable, non-idempotent). The old client retried those up to
 * three times; this is the one intentional behavior change.
 */
import {
  SIEClient,
  SIEConnectionError,
  SIEError,
  RequestError,
  ServerError,
  type ChatCompletionRequest,
  type ExtractItem as SdkExtractItem,
} from "@superlinked/sie-sdk";

const DEFAULT_SIE_BASE = "https://api.superlinked.com";
const ATTEMPT_TIMEOUT_MS = 150_000;
const DEADLINE_MS = 4 * 60 * 1000;

/** Trim trailing slashes. Empty or missing SIE_BASE_URL uses the public default. */
export function sieBaseUrl(): string {
  const fromEnv = process.env.SIE_BASE_URL?.trim();
  if (!fromEnv) return DEFAULT_SIE_BASE;
  return fromEnv.replace(/\/+$/, "");
}

export class SieConfigError extends Error {
  constructor(message = "SIE_API_KEY is not set. Refusing to call SIE.") {
    super(message);
    this.name = "SieConfigError";
  }
}

export class SieAuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "SieAuthError";
    this.status = status;
  }
}

export class SieRequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "SieRequestError";
    this.status = status;
  }
}

export type SieCallOptions = {
  /** When false, a single attempt is made. Happy-path calls retry cold starts. */
  retry?: boolean;
  timeoutMs?: number;
};

type Json = Record<string, unknown>;

export type ChatToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type ChatToolDefinition = {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

export type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content?:
    | string
    | null
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      >;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ChatToolCall[];
};

export type ExtractItem = {
  id?: string;
  text?: string;
  images?: Array<{ data: string; format: string }>;
  audio?: { data: string; format: string };
};

function requireApiKey(): string {
  const key = process.env.SIE_API_KEY?.trim();
  if (!key) {
    throw new SieConfigError();
  }
  return key;
}

function errorMessage(err: { message: string; code?: string }): string {
  const message = err.message || "SIE request failed";
  if (err.code && !message.toLowerCase().includes(err.code.toLowerCase())) {
    return `${err.code}: ${message}`;
  }
  return message;
}

function isAuthStatus(status: number): boolean {
  return status === 401 || status === 402 || status === 403;
}

/** Map an SDK (or already-mapped) error into the SieConfigError / SieAuthError / SieRequestError family. */
export function mapSdkError(err: unknown): unknown {
  if (err instanceof SieConfigError || err instanceof SieAuthError || err instanceof SieRequestError) {
    return err;
  }
  if (err instanceof RequestError) {
    const status = err.statusCode ?? 400;
    const message = errorMessage(err);
    if (isAuthStatus(status)) {
      return new SieAuthError(`SIE rejected the API key (${status}): ${message}`, status);
    }
    return new SieRequestError(message, status);
  }
  if (err instanceof ServerError) {
    return new SieRequestError(errorMessage(err), err.statusCode ?? 503);
  }
  if (err instanceof SIEConnectionError) {
    if (err.kind === "timeout") return new SieRequestError("SIE request timed out.", 504);
    return new SieRequestError(err.message || "SIE network error", 503);
  }
  if (err instanceof SIEError) {
    // ProvisioningError, ModelLoadingError, LoraLoadingError, PoolError and other capacity signals
    // that outlived the retry budget are outages. Anything else from the SDK is a bad gateway.
    const capacity = /^(Provisioning|ModelLoading|LoraLoading|Pool)Error$/.test(err.constructor.name);
    return new SieRequestError(err.message || "SIE request failed", capacity ? 503 : 502);
  }
  return err;
}

type CallConfig = {
  attemptTimeoutMs: number;
  budgetMs: number;
  waitForCapacity: boolean;
};

/**
 * Run one SDK call under the call options. Throws SieConfigError before building a client
 * when the key is missing.
 */
async function withClient<T>(
  options: SieCallOptions | undefined,
  run: (client: SIEClient, config: CallConfig) => Promise<T>,
): Promise<T> {
  const apiKey = requireApiKey();
  const waitForCapacity = options?.retry !== false;
  const attemptTimeoutMs = options?.timeoutMs ?? ATTEMPT_TIMEOUT_MS;
  const budgetMs = waitForCapacity ? DEADLINE_MS : attemptTimeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const client = new SIEClient(sieBaseUrl(), {
      apiKey,
      timeoutMs: attemptTimeoutMs,
      waitForCapacity,
      provisionTimeout: budgetMs,
    });
    const work = run(client, { attemptTimeoutMs, budgetMs, waitForCapacity });
    // The SDK cannot be aborted for encode / score / extract, so race it against the budget.
    work.catch(() => undefined);
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new SieRequestError("SIE timed out before a response arrived.", 504)),
        budgetMs,
      );
    });
    return await Promise.race([work, deadline]);
  } catch (err) {
    throw mapSdkError(err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function isSieOutage(err: unknown): boolean {
  if (err instanceof SieConfigError || err instanceof SieAuthError) return false;
  if (err instanceof SieRequestError) {
    return err.status === 408 || err.status === 429 || err.status >= 500;
  }
  return false;
}

function base64Bytes(data: string): Uint8Array {
  return new Uint8Array(Buffer.from(data, "base64"));
}

const IMAGE_FORMATS = new Set(["jpeg", "png", "webp"]);

function toSdkExtractItem(item: ExtractItem): SdkExtractItem {
  const out: SdkExtractItem = {};
  if (item.id !== undefined) out.id = item.id;
  if (item.text !== undefined) out.text = item.text;
  if (item.images) {
    out.images = item.images.map((image) => {
      const lower = image.format.toLowerCase();
      const format = lower === "jpg" ? "jpeg" : lower;
      return {
        data: base64Bytes(image.data),
        format: (IMAGE_FORMATS.has(format) ? format : "jpeg") as "jpeg" | "png" | "webp",
      };
    });
  }
  if (item.audio) out.audio = { data: base64Bytes(item.audio.data), format: item.audio.format };
  return out;
}

/**
 * Extract items via the SDK. `params.instruction` maps to the SDK `instruction`; every other
 * param (for example Whisper `task`) is sent as a runtime option (`params.options` on the wire).
 */
export async function extract(
  model: string,
  items: ExtractItem[],
  params?: Record<string, unknown>,
  options?: SieCallOptions,
): Promise<{ model?: string; items: Array<Record<string, unknown>> }> {
  const { instruction, ...rest } = params ?? {};
  const sdkOptions: { instruction?: string; adapterOptions?: Record<string, unknown> } = {};
  if (typeof instruction === "string") sdkOptions.instruction = instruction;
  if (Object.keys(rest).length > 0) sdkOptions.adapterOptions = rest;
  const results = await withClient(options, (client) =>
    client.extract(model, items.map(toSdkExtractItem), sdkOptions),
  );
  const list = results.map((result) => {
    const row: Record<string, unknown> = { ...result };
    delete row.request;
    return row;
  });
  return { model: results[0]?.model ?? model, items: list };
}

/** Dense vectors for each text, as plain number arrays (the SDK returns Float32Array). */
export async function encode(
  model: string,
  texts: string[],
  options?: SieCallOptions,
): Promise<number[][]> {
  const results = await withClient(options, (client) =>
    client.encode(
      model,
      texts.map((text) => ({ text })),
      { outputTypes: ["dense"] },
    ),
  );
  return results.map((result) => readDense(result.dense));
}

function readDense(dense: ArrayLike<number> | undefined): number[] {
  if (!dense || dense.length === 0) {
    throw new SieRequestError("SIE encode response did not include a dense vector.", 502);
  }
  const numbers = Array.from(dense, (value) => Number(value));
  if (numbers.some((value) => !Number.isFinite(value))) {
    throw new SieRequestError("SIE encode returned a non-numeric vector.", 502);
  }
  return numbers;
}

export type ScoreRow = { itemId: string | null; score: number; rank: number };

/** Rerank items against a query. Higher scores are more relevant. */
export async function score(
  model: string,
  query: string,
  items: Array<{ id: string; text: string }>,
  options?: SieCallOptions,
): Promise<ScoreRow[]> {
  const result = await withClient(options, (client) =>
    client.score(
      model,
      { text: query },
      items.map((item) => ({ id: item.id, text: item.text })),
    ),
  );
  return result.scores.map((row, index) => ({
    itemId: typeof row.itemId === "string" ? row.itemId : null,
    score: Number(row.score),
    rank: Number.isFinite(Number(row.rank)) ? Number(row.rank) : index,
  }));
}

export type ChatCompletion = {
  content: string;
  finishReason: string | null;
  toolCalls: ChatToolCall[];
  message: ChatMessage;
  raw: unknown;
};

function readToolCalls(message: Json): ChatToolCall[] {
  const raw = message.tool_calls;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Json;
    const fn = (row.function ?? {}) as Json;
    const id = typeof row.id === "string" ? row.id : "";
    const name = typeof fn.name === "string" ? fn.name : "";
    if (!id || !name) return [];
    const args = typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments ?? {});
    return [{ id, type: "function" as const, function: { name, arguments: args } }];
  });
}

/**
 * Chat completion through the SDK (/v1/chat/completions). The body is forwarded as-is, so
 * json_schema response_format, tools and tool_choice pass through unchanged, and a model id
 * with a ":" profile suffix stays in the JSON body. Returns the assistant text and tool calls.
 */
export async function chat(
  body: {
    model: string;
    messages: ChatMessage[];
    temperature?: number;
    max_tokens?: number;
    response_format?: unknown;
    tools?: ChatToolDefinition[];
    tool_choice?: "auto" | "none" | "required" | { type: "function"; function: { name: string } };
  },
  options?: SieCallOptions,
): Promise<ChatCompletion> {
  const payload: Json = {
    model: body.model,
    messages: body.messages,
    temperature: body.temperature ?? 0,
    max_tokens: body.max_tokens ?? 512,
  };
  if (body.response_format) payload.response_format = body.response_format;
  if (body.tools && body.tools.length > 0) payload.tools = body.tools;
  if (body.tool_choice) payload.tool_choice = body.tool_choice;
  const result = await withClient(options, (client, config) =>
    client.chatCompletions(payload as unknown as ChatCompletionRequest, {
      timeoutMs: config.attemptTimeoutMs,
      waitForCapacity: config.waitForCapacity,
      provisionTimeoutMs: config.budgetMs,
    }),
  );
  const record = (result ?? {}) as unknown as Json;
  const choices = Array.isArray(record.choices) ? record.choices : [];
  const choice = (choices[0] ?? {}) as Json;
  const message = (choice.message ?? {}) as Json;
  const contentRaw = typeof message.content === "string" ? message.content : "";
  const content = stripThink(contentRaw);
  const finish = typeof choice.finish_reason === "string" ? choice.finish_reason : null;
  const toolCalls = readToolCalls(message);
  const assistant: ChatMessage = {
    role: "assistant",
    content: content || null,
    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
  };
  return { content, finishReason: finish, toolCalls, message: assistant, raw: result };
}

/**
 * Native text generation (SDK generate). The SDK replaces "/" with "__" in the route itself.
 * Used for MADLAD translation, which is not a chat model.
 */
export async function generate(
  model: string,
  prompt: string,
  params: { max_new_tokens?: number; temperature?: number } = {},
  options?: SieCallOptions,
): Promise<string> {
  const result = await withClient(options, (client, config) =>
    client.generate(model, prompt, {
      maxNewTokens: params.max_new_tokens ?? 256,
      temperature: params.temperature ?? 0,
      timeoutMs: config.attemptTimeoutMs,
      waitForCapacity: config.waitForCapacity,
    }),
  );
  const text = typeof result.text === "string" ? result.text : "";
  return stripThink(text).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}

function stripThink(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

/**
 * Compare configured model ids with what SIE lists. Returns ids that are not served.
 * A ":profile" suffix is ignored when the listing carries only base ids. Never throws,
 * logs nothing and reads no secret: callers decide how to warn.
 */
export async function missingConfiguredModels(
  configured: string[],
  options?: SieCallOptions,
): Promise<{ missing: string[]; checked: boolean }> {
  try {
    const listed = await withClient(options ?? { retry: false, timeoutMs: 10_000 }, (client) =>
      client.listModels(),
    );
    const names = new Set(listed.map((model) => model.name));
    const bases = new Set(listed.map((model) => model.name.split(":")[0]));
    const missing = configured.filter((id) => !names.has(id) && !bases.has(id.split(":")[0]));
    return { missing, checked: true };
  } catch {
    return { missing: [], checked: false };
  }
}

export type WarmUpTargets = {
  embed?: string;
  rerank?: string;
  /** One or more chat model ids (primary, then fallbacks). Each gets a 1-token request. */
  chat?: string | readonly string[];
  /** Safety classifier, a chat-style model. */
  guard?: string;
  /** Heavier, opt-in: a 0.1s silent WAV. */
  whisper?: string | readonly string[];
  /** Heavier, opt-in: a 1x1 PNG. */
  ocr?: string;
};

export type WarmUpResult = { model: string; ok: boolean; ms: number; error?: string };

/** 0.1s of 16 kHz mono 16-bit silence, base64 WAV. */
function silentWavBase64(): string {
  const samples = 1600;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16_000, 24);
  buf.writeUInt32LE(32_000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples * 2, 40);
  return buf.toString("base64");
}

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/**
 * Best-effort warm-up. The TypeScript SDK has no warm_up method (the Python SDK does), so each
 * model gets one tiny real request, which loads it on a cold deployment. Results are returned
 * per model with the elapsed ms, never thrown, and carry no secrets. Costs a few tokens per
 * model, so callers opt in (lib/sie-warmup.ts at boot, scripts/sie-doctor.ts --warm).
 */
export async function warmUp(
  targets: WarmUpTargets,
  options: SieCallOptions = { retry: true, timeoutMs: 120_000 },
): Promise<WarmUpResult[]> {
  const jobs: Array<[string, () => Promise<unknown>]> = [];
  const chatCall = (model: string): [string, () => Promise<unknown>] => [
    model,
    () => chat({ model, messages: [{ role: "user", content: "hi" }], max_tokens: 1 }, options),
  ];
  if (targets.embed) jobs.push([targets.embed, () => encode(targets.embed!, ["warmup"], options)]);
  if (targets.rerank) {
    jobs.push([targets.rerank, () => score(targets.rerank!, "warmup", [{ id: "a", text: "warmup" }], options)]);
  }
  const chats = typeof targets.chat === "string" ? [targets.chat] : [...(targets.chat ?? [])];
  for (const model of chats) if (model) jobs.push(chatCall(model));
  if (targets.guard) jobs.push(chatCall(targets.guard));
  const whispers = typeof targets.whisper === "string" ? [targets.whisper] : [...(targets.whisper ?? [])];
  for (const model of whispers) {
    jobs.push([
      model,
      () => extract(model, [{ audio: { data: silentWavBase64(), format: "wav" } }], undefined, options),
    ]);
  }
  if (targets.ocr) {
    jobs.push([
      targets.ocr,
      () => extract(targets.ocr!, [{ images: [{ data: TINY_PNG_BASE64, format: "png" }] }], undefined, options),
    ]);
  }
  return Promise.all(
    jobs.map(async ([model, run]): Promise<WarmUpResult> => {
      const started = Date.now();
      try {
        await run();
        return { model, ok: true, ms: Date.now() - started };
      } catch (err) {
        return {
          model,
          ok: false,
          ms: Date.now() - started,
          error: err instanceof Error ? err.message.slice(0, 200) : "failed",
        };
      }
    }),
  );
}
