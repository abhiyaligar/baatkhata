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
import { models, chatFallbacks, whisperChain } from "./config/models";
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
    targets.whisper = [...whisperChain];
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

export type WarmupModelStatus = { model: string; ok: boolean; ms: number };
export type WarmupRun = { at: string; models: WarmupModelStatus[]; error: boolean };
type WarmupStore = { boot: WarmupRun | null; keepWarm: WarmupRun | null; nextKeepWarmAt: string | null };

export type WarmupStatus = {
  enabled: boolean;
  /** Why warm-up is off. Null when enabled. */
  disabled_reason: "no_api_key" | "disabled_by_env" | "test" | null;
  keep_warm_minutes: number;
  keep_warm: "off" | `${number} min`;
  boot: WarmupRun | null;
  last_keep_warm: WarmupRun | null;
  next_keep_warm_at: string | null;
};

// Next may bundle instrumentation and route handlers separately, so keep the store on globalThis.
const STORE_KEY = "__baatkhataWarmupStatus";
function store(): WarmupStore {
  const g = globalThis as unknown as Record<string, WarmupStore | undefined>;
  return (g[STORE_KEY] ??= { boot: null, keepWarm: null, nextKeepWarmAt: null });
}

/** Test helper: forget recorded runs. */
export function resetWarmupStatus(): void {
  Object.assign(store(), { boot: null, keepWarm: null, nextKeepWarmAt: null });
}

function disabledReason(env: NodeJS.ProcessEnv): WarmupStatus["disabled_reason"] {
  if (!env.SIE_API_KEY?.trim()) return "no_api_key";
  if (env.SIE_WARM_UP?.trim() === "0") return "disabled_by_env";
  if (env.NODE_ENV === "test" || env.VITEST) return "test";
  return null;
}

/** Read-only snapshot for the owner Health card. Holds no secrets, only booleans, times and model ids. */
export function getWarmupStatus(env: NodeJS.ProcessEnv = process.env): WarmupStatus {
  const minutes = keepWarmMinutes(env);
  const reason = disabledReason(env);
  const s = store();
  return {
    enabled: reason === null,
    disabled_reason: reason,
    keep_warm_minutes: minutes,
    keep_warm: minutes > 0 ? `${minutes} min` : "off",
    boot: s.boot,
    last_keep_warm: s.keepWarm,
    next_keep_warm_at: minutes > 0 && reason === null ? s.nextKeepWarmAt : null,
  };
}

type Deps = { warm: (targets: WarmUpTargets) => Promise<WarmUpResult[]>; log: (line: string) => void };
const defaultDeps: Deps = { warm: (t) => warmUp(t), log: (line) => console.log(line) };

function logResults(results: WarmUpResult[], deps: Deps): void {
  for (const r of results) {
    deps.log(`sie warm-up: ${r.model} ${r.ok ? "ok" : "fail"} ${r.ms}ms`);
  }
}

async function runOnce(targets: WarmUpTargets, deps: Deps, kind: "boot" | "keepWarm"): Promise<void> {
  const run: WarmupRun = { at: new Date().toISOString(), models: [], error: false };
  try {
    const results = await deps.warm(targets);
    run.models = results.map((r) => ({ model: r.model, ok: r.ok, ms: r.ms }));
    logResults(results, deps);
  } catch {
    run.error = true;
    deps.log("sie warm-up: error");
  }
  store()[kind] = run;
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
  const guarded = async (targets: WarmUpTargets, kind: "boot" | "keepWarm"): Promise<void> => {
    if (inFlight) return;
    inFlight = true;
    try {
      await runOnce(targets, deps, kind);
    } finally {
      inFlight = false;
    }
  };
  const boot = setTimeout(() => {
    void guarded(warmTargets({ media: env.SIE_WARM_UP_MEDIA?.trim() === "1" }), "boot");
  }, delayMs);
  boot.unref();
  let keep: ReturnType<typeof setInterval> | undefined;
  const minutes = keepWarmMinutes(env);
  if (minutes > 0) {
    const planNext = () => {
      store().nextKeepWarmAt = new Date(Date.now() + minutes * 60_000).toISOString();
    };
    planNext();
    keep = setInterval(() => {
      planNext();
      void guarded(keepWarmTargets(), "keepWarm");
    }, minutes * 60_000);
    keep.unref();
  }
  return () => {
    clearTimeout(boot);
    if (keep) clearInterval(keep);
  };
}
