import { beforeEach, describe, expect, it, vi } from "vitest";

let authed = false;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", () => ({ hasValidOwnerSession: () => authed }));

import { recordRouting, resetRoutingStats } from "../lib/owner-ai-metrics";

describe("GET /api/owner/ai-routing-stats", () => {
  beforeEach(() => {
    resetRoutingStats();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  it("returns 401 without an owner session", async () => {
    authed = false;
    const { GET } = await import("../app/api/owner/ai-routing-stats/route");
    const res = await GET();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Owner PIN required" });
  });

  it("returns counters and latency with an owner session, and counters change", async () => {
    authed = true;
    const { GET } = await import("../app/api/owner/ai-routing-stats/route");
    const first = await (await GET()).json();
    expect(first).toMatchObject({
      tier1: { count: 0, p50_ms: null, p95_ms: null },
      gemma: { count: 0 },
      would_be_tier2: { count: 0 },
      total: 0,
      model_calls: 0,
      server_time: expect.any(String),
    });

    recordRouting({ tier: "tier1", intent: "daily_sales", latencyMs: 12, modelCalled: false });
    recordRouting({ tier: "gemma", intent: "other", latencyMs: 900, modelCalled: true });
    recordRouting({ tier: "would_be_tier2", intent: "greeting", latencyMs: 700, modelCalled: true });
    const res = await GET();
    expect(res.status).toBe(200);
    const next = await res.json();
    expect(next.tier1).toEqual({ count: 1, p50_ms: 12, p95_ms: 12 });
    expect(next.gemma.count).toBe(1);
    expect(next.would_be_tier2.count).toBe(1);
    expect(next.total).toBe(3);
    expect(next.model_calls).toBe(2);
    expect(JSON.stringify(next)).not.toContain("daily_sales");
  });
});
