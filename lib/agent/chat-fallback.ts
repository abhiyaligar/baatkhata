import { chatFallbacks, models } from "../config/models";
import { extractPrimaryCall, textModelCall } from "../config/timeouts";
import { chat, SieRequestError } from "../sie";

type ChatBody = Parameters<typeof chat>[0];
type ChatResult = Awaited<ReturnType<typeof chat>>;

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
  options: { onFallback?: () => void; models?: readonly string[] } = {},
): Promise<ChatResult> {
  const chain = (options.models ?? [models.chat, ...chatFallbacks]).filter(
    (id, index, all) => Boolean(id) && all.indexOf(id) === index,
  );
  let lastError: unknown = null;
  for (let index = 0; index < chain.length; index += 1) {
    const call = index === 0 ? extractPrimaryCall : textModelCall;
    try {
      try {
        return await chat({ ...body, model: chain[index]! }, call);
      } catch (err) {
        // One cold-start retry on the primary before dropping to the weaker fallback model.
        if (index !== 0 || !(err instanceof SieRequestError) || err.status !== 504) throw err;
        options.onFallback?.();
        return await chat({ ...body, model: chain[index]! }, call);
      }
    } catch (err) {
      lastError = err;
      if (index < chain.length - 1 && shouldTryNextModel(err)) {
        options.onFallback?.();
        continue;
      }
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new SieRequestError("Chat failed.", 502);
}
