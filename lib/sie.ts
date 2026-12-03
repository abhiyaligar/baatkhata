/**
 * SIE client. Business rules do not live here.
 * Base URL defaults to https://api.superlinked.com. Override with SIE_BASE_URL.
 * Auth is Bearer SIE_API_KEY. A missing key throws before any fetch.
 */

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorText(body: unknown): string {
  if (!body || typeof body !== "object") return "SIE request failed";
  const record = body as Json;
  const detail = record.detail;
  if (detail && typeof detail === "object") {
    const message = (detail as Json).message;
    const code = (detail as Json).code;
    if (typeof message === "string") {
      return typeof code === "string" ? `${code}: ${message}` : message;
    }
  }
  const error = record.error;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const message = (error as Json).message;
    const code = (error as Json).code;
    if (typeof message === "string") {
      return typeof code === "string" ? `${code}: ${message}` : message;
    }
  }
  return "SIE request failed";
}

function isAuthStatus(status: number): boolean {
  return status === 401 || status === 402 || status === 403;
}

async function sieFetch(
  url: string,
  body: unknown,
  options: SieCallOptions = {},
): Promise<unknown> {
  const key = requireApiKey();
  const retry = options.retry !== false;
  const attemptTimeout = options.timeoutMs ?? ATTEMPT_TIMEOUT_MS;
  const started = Date.now();
  let networkTries = 0;

  for (;;) {
    const remaining = DEADLINE_MS - (Date.now() - started);
    if (remaining <= 0) {
      throw new SieRequestError("SIE timed out before a response arrived.", 504);
    }
    const timeoutMs = Math.min(attemptTimeout, remaining);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const raw = await response.text();
      let parsed: unknown = null;
      if (raw) {
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = { error: raw.slice(0, 500) };
        }
      }
      if (response.ok) return parsed;

      const message = errorText(parsed);
      if (isAuthStatus(response.status)) {
        throw new SieAuthError(`SIE rejected the API key (${response.status}): ${message}`, response.status);
      }

      const retryAfter = response.headers.get("retry-after");
      const fallback = response.headers.get("x-sie-fallback-error");
      const canRetry =
        retry &&
        (response.status === 429 || response.status === 503) &&
        retryAfter != null &&
        !fallback;
      if (canRetry) {
        const waitSec = Number(retryAfter);
        const waitMs = (Number.isFinite(waitSec) ? waitSec : 2) * 1000;
        if (Date.now() - started + waitMs >= DEADLINE_MS) {
          throw new SieRequestError(message, response.status);
        }
        await sleep(waitMs);
        continue;
      }
      throw new SieRequestError(message, response.status);
    } catch (err) {
      if (err instanceof SieConfigError || err instanceof SieAuthError || err instanceof SieRequestError) {
        throw err;
      }
      const aborted = err instanceof Error && err.name === "AbortError";
      if (aborted) {
        throw new SieRequestError("SIE request timed out.", 504);
      }
      networkTries += 1;
      if (!retry || networkTries > 3 || Date.now() - started > DEADLINE_MS) {
        const message = err instanceof Error ? err.message : "SIE network error";
        throw new SieRequestError(message, 503);
      }
      await sleep(500 * 2 ** (networkTries - 1));
    } finally {
      clearTimeout(timer);
    }
  }
}

export function isSieOutage(err: unknown): boolean {
  if (err instanceof SieConfigError || err instanceof SieAuthError) return false;
  if (err instanceof SieRequestError) {
    return err.status === 408 || err.status === 429 || err.status >= 500;
  }
  return false;
}

/** POST /v1/extract/{model}. Items carry text, base64 audio, or base64 images. */
export async function extract(
  model: string,
  items: ExtractItem[],
  params?: Record<string, unknown>,
  options?: SieCallOptions,
): Promise<{ model?: string; items: Array<Record<string, unknown>> }> {
  const payload: Json = { items };
  if (params && Object.keys(params).length > 0) payload.params = params;
  const result = await sieFetch(
    `${sieBaseUrl()}/v1/extract/${encodeURIComponent(model)}`,
    payload,
    options,
  );
  const record = (result ?? {}) as Json;
  const list = Array.isArray(record.items) ? (record.items as Array<Record<string, unknown>>) : [];
  return { model: typeof record.model === "string" ? record.model : model, items: list };
}

/** POST /v1/encode/{model} with dense vectors. */
export async function encode(
  model: string,
  texts: string[],
  options?: SieCallOptions,
): Promise<number[][]> {
  const result = await sieFetch(
    `${sieBaseUrl()}/v1/encode/${encodeURIComponent(model)}`,
    {
      items: texts.map((text) => ({ text })),
      params: { output_types: ["dense"] },
    },
    options,
  );
  const record = (result ?? {}) as Json;
  const items = Array.isArray(record.items) ? record.items : [];
  return items.map((item) => readDense(item));
}

function readDense(item: unknown): number[] {
  if (!item || typeof item !== "object") {
    throw new SieRequestError("SIE encode response did not include a dense vector.", 502);
  }
  const dense = (item as Json).dense;
  const values = Array.isArray(dense)
    ? dense
    : dense && typeof dense === "object" && Array.isArray((dense as Json).values)
      ? ((dense as Json).values as unknown[])
      : null;
  if (!values || values.length === 0) {
    throw new SieRequestError("SIE encode response did not include a dense vector.", 502);
  }
  const numbers = values.map((value) => Number(value));
  if (numbers.some((value) => !Number.isFinite(value))) {
    throw new SieRequestError("SIE encode returned a non-numeric vector.", 502);
  }
  return numbers;
}

export type ScoreRow = { itemId: string | null; score: number; rank: number };

/** POST /v1/score/{model}. Higher scores are more relevant. */
export async function score(
  model: string,
  query: string,
  items: Array<{ id: string; text: string }>,
  options?: SieCallOptions,
): Promise<ScoreRow[]> {
  const result = await sieFetch(
    `${sieBaseUrl()}/v1/score/${encodeURIComponent(model)}`,
    {
      query: { text: query },
      items: items.map((item) => ({ id: item.id, text: item.text })),
    },
    options,
  );
  const record = (result ?? {}) as Json;
  const rows = Array.isArray(record.scores) ? record.scores : [];
  return rows.map((row, index) => {
    const entry = (row ?? {}) as Json;
    return {
      itemId: typeof entry.item_id === "string" ? entry.item_id : typeof entry.id === "string" ? entry.id : null,
      score: Number(entry.score),
      rank: Number.isFinite(Number(entry.rank)) ? Number(entry.rank) : index,
    };
  });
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

/** POST /v1/chat/completions. Returns the assistant text and any tool calls. */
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
  const result = await sieFetch(`${sieBaseUrl()}/v1/chat/completions`, payload, options);
  const record = (result ?? {}) as Json;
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
 * POST /v1/generate/{model}. The generate route wants slashes replaced by __.
 * Used for MADLAD translation, which is not a chat model.
 */
export async function generate(
  model: string,
  prompt: string,
  params: { max_new_tokens?: number; temperature?: number } = {},
  options?: SieCallOptions,
): Promise<string> {
  const safeModel = model.replace(/\//g, "__");
  const result = await sieFetch(
    `${sieBaseUrl()}/v1/generate/${encodeURIComponent(safeModel)}`,
    {
      prompt,
      max_new_tokens: params.max_new_tokens ?? 256,
      temperature: params.temperature ?? 0,
    },
    options,
  );
  const record = (result ?? {}) as Json;
  const text = typeof record.text === "string" ? record.text : "";
  return stripThink(text).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}

function stripThink(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}
