/**
 * In-memory routing metrics for Owner AI questions since process start.
 * Counts how many questions each tier answered and latency p50/p95 per tier.
 * Never stores question text. Per-process only: a restart or another server instance starts from zero.
 */

export type RoutingTier = "tier1" | "gemma" | "would_be_tier2" | "other";

export type RoutingSample = {
  tier: RoutingTier;
  intent: string;
  latencyMs: number;
  modelCalled: boolean;
};

export type TierStats = { count: number; p50_ms: number | null; p95_ms: number | null };

export type RoutingStats = {
  tier1: TierStats;
  gemma: TierStats;
  /** Greetings, "what can you do" and "explain that": answered by the model today, candidates for a later small-model tier. */
  would_be_tier2: TierStats;
  /** Deterministic replies that need neither a tier-1 tool nor the model (cancel, confirm, make-it follow-ups, draft questions). */
  other: TierStats;
  total: number;
  model_calls: number;
};

const MAX_SAMPLES_PER_TIER = 2000;
const TIERS: RoutingTier[] = ["tier1", "gemma", "would_be_tier2", "other"];

const latencies = new Map<RoutingTier, number[]>(TIERS.map((tier) => [tier, []]));
const counts = new Map<RoutingTier, number>(TIERS.map((tier) => [tier, 0]));
let modelCalls = 0;

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))]!;
}

export function recordRouting(sample: RoutingSample): void {
  const list = latencies.get(sample.tier)!;
  list.push(Math.max(0, Math.round(sample.latencyMs)));
  if (list.length > MAX_SAMPLES_PER_TIER) list.shift();
  counts.set(sample.tier, (counts.get(sample.tier) ?? 0) + 1);
  if (sample.modelCalled) modelCalls += 1;
  // No question text, only the routing facts.
  console.log(
    `[owner-ai] tier=${sample.tier} intent=${sample.intent} latency_ms=${Math.round(sample.latencyMs)} model_called=${sample.modelCalled}`,
  );
}

function statsFor(tier: RoutingTier): TierStats {
  const sorted = [...latencies.get(tier)!].sort((a, b) => a - b);
  return { count: counts.get(tier) ?? 0, p50_ms: percentile(sorted, 50), p95_ms: percentile(sorted, 95) };
}

export function getRoutingStats(): RoutingStats {
  const tier1 = statsFor("tier1");
  const gemma = statsFor("gemma");
  const would = statsFor("would_be_tier2");
  const other = statsFor("other");
  return {
    tier1,
    gemma,
    would_be_tier2: would,
    other,
    total: tier1.count + gemma.count + would.count + other.count,
    model_calls: modelCalls,
  };
}

export function resetRoutingStats(): void {
  for (const tier of TIERS) {
    latencies.set(tier, []);
    counts.set(tier, 0);
  }
  modelCalls = 0;
}
