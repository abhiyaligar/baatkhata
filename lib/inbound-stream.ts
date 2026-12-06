import { models } from "./config/models";
import type { LanguageId } from "./languages";
import { counterStatusLabel, isCounterStage } from "./progress-labels";
import { matchingShelfLabel, checkingReplyLabel, sieLabel } from "./model-display";

export const READING_STATUS = sieLabel(models.chat, "is reading the list…");
export const ITEMS_STATUS = sieLabel(models.chat, "is pulling out the items…");
export const MATCHING_STATUS = matchingShelfLabel();
export const REPLY_STATUS = checkingReplyLabel();
export const STILL_READING_STATUS = sieLabel(models.chat, "is still reading the list…");

export type StatusInfo = { model?: string; stage?: string };
export type StatusEmitter = (text: string, info?: StatusInfo) => void;

const KNOWN_STATUS: Record<string, Required<StatusInfo>> = {
  [READING_STATUS]: { model: models.chat, stage: "reading" },
  [ITEMS_STATUS]: { model: models.chat, stage: "items" },
  [STILL_READING_STATUS]: { model: models.chat, stage: "still_reading" },
  [MATCHING_STATUS]: { model: models.embed, stage: "matching" },
  [REPLY_STATUS]: { model: models.guard, stage: "reply" },
};

/** Status label for a model that serves the item extraction after the primary failed. */
export function stillReadingStatus(modelId: string): string {
  return sieLabel(modelId, "is still reading the list…");
}

export type SseEvent = { event: string; data: string };

export function encodeSse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function takeSseEvents(buffer: string): { events: SseEvent[]; rest: string } {
  const events: SseEvent[] = [];
  let rest = buffer;
  while (true) {
    const splitAt = rest.indexOf("\n\n");
    if (splitAt < 0) break;
    const raw = rest.slice(0, splitAt);
    rest = rest.slice(splitAt + 2);
    let event = "message";
    const dataLines: string[] = [];
    for (const line of raw.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) events.push({ event, data: dataLines.join("\n") });
  }
  return { events, rest };
}

/** Keep the counter alive while a slow SIE call is still running. */
export async function withStatusTicks<T>(
  emit: StatusEmitter | undefined,
  stages: string[],
  work: () => Promise<T>,
  intervalMs = 8_000,
): Promise<T> {
  if (!emit || stages.length === 0) return work();
  let index = 0;
  emit(stages[0]!);
  const timer = setInterval(() => {
    index = Math.min(index + 1, stages.length - 1);
    emit(stages[index]!);
  }, intervalMs);
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}

export type StatusPayload = { text: string; model?: string; stage?: string };

/** Generic SSE progress stream: `status` events while `work` runs, then one `result` (or `error`) event. */
export function openStatusStream(
  work: (emitStatus: StatusEmitter) => Promise<Record<string, unknown>>,
  options: { initial?: string; shape?: (text: string, info: StatusInfo) => StatusPayload } = {},
): Response {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(next) {
      controller = next;
    },
  });
  let closed = false;
  const emitStatus: StatusEmitter = (text, info) => {
    if (closed || !text.trim()) return;
    const payload = options.shape ? options.shape(text, info ?? {}) : { text, ...info };
    const { text: shown, model, stage } = payload;
    try {
      controller.enqueue(
        encoder.encode(encodeSse("status", { text: shown, ...(model ? { model } : {}), ...(stage ? { stage } : {}) })),
      );
    } catch {
      // Stream already closed by the client.
    }
  };
  if (options.initial) emitStatus(options.initial);
  Promise.resolve()
    .then(() => work(emitStatus))
    .then((result) => {
      controller.enqueue(encoder.encode(encodeSse("result", result)));
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : "Send failed.";
      controller.enqueue(encoder.encode(encodeSse("error", { error: message })));
    })
    .finally(() => {
      closed = true;
      controller.close();
    });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

/**
 * Counter stream. Emitters pass the English constants above (they identify the stage and model). When a reply
 * language is given, the text sent to the client is rebuilt in that language; the "SIE · <Model>" prefix stays as is.
 */
export function openInboundStream(
  work: (emitStatus: StatusEmitter) => Promise<Record<string, unknown>>,
  language?: LanguageId,
): Response {
  return openStatusStream(work, {
    initial: READING_STATUS,
    shape: (text, info) => {
      const known = KNOWN_STATUS[text];
      const model = info.model ?? known?.model;
      const stage = info.stage ?? known?.stage;
      const shown = language && model && isCounterStage(stage) ? counterStatusLabel(stage, language, model) : text;
      return { text: shown, model, stage };
    },
  });
}

export async function readInboundStream(
  response: Response,
  onStatus: (text: string, info?: StatusInfo) => void,
): Promise<Record<string, unknown>> {
  if (!response.body) throw new Error("The shop did not send a stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let result: Record<string, unknown> | null = null;
  let failure: string | null = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    rest += decoder.decode(value, { stream: true });
    const taken = takeSseEvents(rest);
    rest = taken.rest;
    for (const item of taken.events) {
      const payload = JSON.parse(item.data) as Record<string, unknown>;
      if (item.event === "status" && typeof payload.text === "string") {
        onStatus(payload.text, {
          ...(typeof payload.model === "string" ? { model: payload.model } : {}),
          ...(typeof payload.stage === "string" ? { stage: payload.stage } : {}),
        });
      }
      if (item.event === "result") result = payload;
      if (item.event === "error") failure = typeof payload.error === "string" ? payload.error : "Send failed.";
    }
  }
  if (failure && !result) throw new Error(failure);
  if (!result) throw new Error("The shop reply did not arrive.");
  return result;
}
