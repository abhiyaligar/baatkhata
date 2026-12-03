export const READING_STATUS = "Reading the list…";
export const ITEMS_STATUS = "Pulling out the items…";
export const MATCHING_STATUS = "Matching the shelf…";
export const REPLY_STATUS = "Writing the reply…";
export const STILL_READING_STATUS = "Still reading the list…";

export type SseEvent = { event: string; data: string };
export type StatusEmitter = (text: string) => void;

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

export function openInboundStream(
  work: (emitStatus: StatusEmitter) => Promise<Record<string, unknown>>,
): Response {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(next) {
      controller = next;
    },
  });
  let closed = false;
  const emitStatus: StatusEmitter = (text) => {
    if (closed || !text.trim()) return;
    try {
      controller.enqueue(encoder.encode(encodeSse("status", { text })));
    } catch {
      // Stream already closed by the client.
    }
  };
  emitStatus(READING_STATUS);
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

export async function readInboundStream(
  response: Response,
  onStatus: (text: string) => void,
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
      if (item.event === "status" && typeof payload.text === "string") onStatus(payload.text);
      if (item.event === "result") result = payload;
      if (item.event === "error") failure = typeof payload.error === "string" ? payload.error : "Send failed.";
    }
  }
  if (failure && !result) throw new Error(failure);
  if (!result) throw new Error("The shop reply did not arrive.");
  return result;
}
