/**
 * Boot and keep-warm SIE warm-up. Started from instrumentation.ts, never blocks startup,
 * never throws, logs one line per model (id, ok or fail, ms) and never logs secrets.
 *
 * Env:
 *   SIE_WARM_UP=0            disable boot warm-up entirely.
 *   SIE_WARM_UP_MEDIA=1      also warm whisper and OCR (heavier, rarely used).
 *   SIE_KEEP_WARM_MINUTES=N  re-warm chat primary + embed + rerank every N minutes (default off).
 *                            Each run is a few tiny billable calls.
 * Skipped when SIE_API_KEY is unset and under tests.
 */
import { models, chatFallbacks, whisperFallback } from "./config/models";
import { warmUp, type WarmUpTargets, type WarmUpResult } from "./sie";

/** Delay before the first run, so the server is listening and the health check passes first. */
export const BOOT_DELAY_MS = 3_000;

export function warmTargets(opts: { media?: boolean } = {}): WarmUpTargets {
  const targets: WarmUpTargets = {
    embed: models.embed,
    rerank: models.rerank,
    chat: [models.chat, ...chatFallbacks],
    guard: models.guard,
  };
  if (opts.media) {
    targets.whisper = [models.whisper, whisperFallback];
    targets.ocr = models.ocr;
  }
  return targets;
}

/** Narrow set for keep-warm: the models users wait on most. */
export function keepWarmTargets(): WarmUpTargets {
  return { embed: models.embed, rerank: models.rerank, chat: models.chat };
}

export function warmUpEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!env.SIE_API_KEY?.trim()) return false;
  if (env.SIE_WARM_UP?.trim() === "0") return false;
  if (env.NODE_ENV === "test" || env.VITEST) return false;
  return true;
}

export function keepWarmMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.SIE_KEEP_WARM_MINUTES);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

type Deps = { warm: (targets: WarmUpTargets) => Promise<WarmUpResult[]>; log: (line: string) => void };
const defaultDeps: Deps = { warm: (t) => warmUp(t), log: (line) => console.log(line) };

function logResults(results: WarmUpResult[], deps: Deps): void {
  for (const r of results) {
    deps.log(`sie warm-up: ${r.model} ${r.ok ? "ok" : "fail"} ${r.ms}ms`);
  }
}

async function runOnce(targets: WarmUpTargets, deps: Deps): Promise<void> {
  try {
    logResults(await deps.warm(targets), deps);
  } catch {
    deps.log("sie warm-up: error");
  }
}

/**
 * Schedule the boot warm-up (and optional keep-warm). Returns a stop function.
 * Timers are unref'd so they never keep the process alive.
 */
export function startWarmUp(
  env: NodeJS.ProcessEnv = process.env,
  deps: Deps = defaultDeps,
  delayMs: number = BOOT_DELAY_MS,
): () => void {
  if (!warmUpEnabled(env)) return () => {};
  let inFlight = false;
  const guarded = async (targets: WarmUpTargets): Promise<void> => {
    if (inFlight) return;
    inFlight = true;
    try {
      await runOnce(targets, deps);
    } finally {
      inFlight = false;
    }
  };
  const boot = setTimeout(() => {
    void guarded(warmTargets({ media: env.SIE_WARM_UP_MEDIA?.trim() === "1" }));
  }, delayMs);
  boot.unref();
  let keep: ReturnType<typeof setInterval> | undefined;
  const minutes = keepWarmMinutes(env);
  if (minutes > 0) {
    keep = setInterval(() => void guarded(keepWarmTargets()), minutes * 60_000);
    keep.unref();
  }
  return () => {
    clearTimeout(boot);
    if (keep) clearInterval(keep);
  };
}
