import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", () => ({ hasValidOwnerSession: () => true }));

describe("GET /api/owner/warmup-status with an owner session", () => {
  it("returns status JSON with no secrets", async () => {
    process.env.SIE_API_KEY = "super-secret-key";
    const { GET } = await import("../app/api/owner/warmup-status/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain("super-secret-key");
    expect(JSON.parse(text)).toMatchObject({ keep_warm: expect.any(String), server_time: expect.any(String) });
    delete process.env.SIE_API_KEY;
  });
});
