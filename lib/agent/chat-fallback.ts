import { chatFallbacks, models } from "../config/models";
import { extractPrimaryCall, textModelCall } from "../config/timeouts";
import { chat, SieRequestError } from "../sie";

type ChatBody = Parameters<typeof chat>[0];
type ChatResult = Awaited<ReturnType<typeof chat>> & { servedBy: string };

/** Short, secret-free reason for a failed model call: status plus a clipped message. Never headers or keys.
 * Only the SIE error text is logged, which describes the model or request failure, not customer input. */
const reportedMissing = new Set<string>();

/** Test hook: forget which missing models were already reported. */
export function resetMissingModelReports(): void {
  reportedMissing.clear();
}

export function failureReason(err: unknown): string {
  if (err instanceof SieRequestError) {
    // model_not_found lists every valid id (long). Print it once per model per process, then a short line.
    // The listed ids are never used automatically: the configured id in lib/config/models.ts is the only source.
    if (/MODEL_NOT_FOUND/i.test(err.message)) {
      const model = /Model '([^']+)'/.exec(err.message)?.[1] ?? "unknown";
      if (reportedMissing.has(model)) return `status ${err.status}: model_not_found for '${model}' (details logged earlier)`;
      reportedMissing.add(model);
      return `status ${err.status}: ${err.message.replace(/\s+/g, " ").slice(0, 800)}`;
    }
    return `status ${err.status}: ${err.message.replace(/\s+/g, " ").slice(0, 160)}`;
  }
  return err instanceof Error ? err.name : "unknown error";
}

/** Model missing, erroring, or too slow: the next model in the chain may still answer. */
export function shouldTryNextModel(err: unknown): boolean {
  if (!(err instanceof SieRequestError)) return false;
  if (/MODEL_NOT_FOUND/i.test(err.message)) return true;
  return err.status === 404 || err.status === 408 || err.status === 429 || err.status >= 500;
}

/**
 * Chat with a fallback chain (models.chat, then chatFallbacks), like whisper -> whisperFallback.
 * The primary gets the longer per-attempt budget; fallbacks get the standard text budget.
 */
export async function chatWithFallback(
  body: Omit<ChatBody, "model">,
  options: {
    /** Called before a retry or fallback, with the model that will be tried next. */
    onFallback?: (nextModel: string) => void;
    models?: readonly string[];
    log?: (message: string) => void;
  } = {},
): Promise<ChatResult> {
  const chain = (options.models ?? [models.chat, ...chatFallbacks]).filter(
    (id, index, all) => Boolean(id) && all.indexOf(id) === index,
  );
  const log = options.log ?? ((message: string) => console.info(message));
  let lastError: unknown = null;
  for (let index = 0; index < chain.length; index += 1) {
    const call = index === 0 ? extractPrimaryCall : textModelCall;
    try {
      const model = chain[index]!;
      try {
        const started = Date.now();
        const result = await chat({ ...body, model }, call);
        log(`[extract] served by ${model} in ${Date.now() - started}ms${index > 0 ? ` (fallback #${index})` : ""}`);
        return { ...result, servedBy: model };
      } catch (err) {
        // One cold-start retry on the primary before dropping to the weaker fallback model.
        if (index !== 0 || !(err instanceof SieRequestError) || err.status !== 504) throw err;
        log(`[extract] ${model} failed (${failureReason(err)}); retrying once`);
        options.onFallback?.(model);
        const started = Date.now();
        const result = await chat({ ...body, model }, call);
        log(`[extract] served by ${model} in ${Date.now() - started}ms (after retry)`);
        return { ...result, servedBy: model };
      }
    } catch (err) {
      lastError = err;
      if (index < chain.length - 1 && shouldTryNextModel(err)) {
        log(`[extract] ${chain[index]} failed (${failureReason(err)}); falling back to ${chain[index + 1]}`);
        options.onFallback?.(chain[index + 1]!);
        continue;
      }
      log(`[extract] ${chain[index]} failed (${failureReason(err)}); no more models`);
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new SieRequestError("Chat failed.", 502);
}
