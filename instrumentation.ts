/**
 * Next.js instrumentation hook: register() runs once per server process at startup.
 * Starts the background SIE warm-up (lib/sie-warmup.ts) and the daily brief scheduler
 * (lib/daily-brief-scheduler.ts, skipped under tests). Skipped in the edge runtime
 * and during `next build`. Never blocks startup or throws.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  try {
    const { startWarmUp } = await import("./lib/sie-warmup");
    startWarmUp();
  } catch {
    // warm-up is best effort
  }
  try {
    const { startDailyBriefScheduler } = await import("./lib/daily-brief-scheduler");
    startDailyBriefScheduler();
  } catch {
    // the brief scheduler is best effort
  }
}
