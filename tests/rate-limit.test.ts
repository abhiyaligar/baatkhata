import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// No database in unit tests: no stored PIN hash, so OWNER_PIN is the PIN.
vi.mock("../lib/orders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/orders")>()),
  loadOwnerPinHash: async () => null,
}));

import { POST as ownerLogin } from "../app/api/owner/login/route";
import { POST as resetPost } from "../app/api/auth/reset-password/route";
import {
  assertNotLocked,
  clearKey,
  hitOrThrow,
  lockedForSec,
  RateLimitError,
  recordHit,
  resetRateLimits,
} from "../lib/rate-limit";

const policy = { limit: 3, windowMs: 1000, lockMs: 5000 };
const PREV_PIN = process.env.OWNER_PIN;

beforeEach(() => resetRateLimits());
afterEach(() => {
  if (PREV_PIN === undefined) delete process.env.OWNER_PIN;
  else process.env.OWNER_PIN = PREV_PIN;
});

describe("rate limiter", () => {
  it("locks after the limit and reports seconds left", () => {
    for (let i = 0; i < 3; i += 1) expect(recordHit("k", policy, 100)).toBe(0);
    expect(recordHit("k", policy, 100)).toBe(5);
    expect(lockedForSec("k", 2100)).toBe(3);
    expect(() => assertNotLocked("k", 2100)).toThrow(RateLimitError);
    expect(lockedForSec("k", 6000)).toBe(0);
  });

  it("forgets old hits outside the window and can be cleared", () => {
    recordHit("k", policy, 0);
    recordHit("k", policy, 0);
    recordHit("k", policy, 0);
    expect(recordHit("k", policy, 5000)).toBe(0);
    clearKey("k");
    expect(lockedForSec("k", 5001)).toBe(0);
  });

  it("hitOrThrow raises 429 with retryAfterSec", () => {
    for (let i = 0; i < 3; i += 1) hitOrThrow("z", policy, 0);
    try {
      hitOrThrow("z", policy, 0);
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(RateLimitError);
      expect((err as RateLimitError).status).toBe(429);
      expect((err as RateLimitError).retryAfterSec).toBe(5);
    }
  });
});

function pinRequest(pin: string, ip = "9.9.9.9"): Request {
  return new Request("http://localhost/api/owner/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ pin }),
  });
}

describe("owner PIN lockout", () => {
  it("returns 401 for the first wrong PINs, then 429 with Retry-After, even for the right PIN", async () => {
    process.env.OWNER_PIN = "246810";
    for (let i = 0; i < 5; i += 1) expect((await ownerLogin(pinRequest("000000"))).status).toBe(401);
    const locked = await ownerLogin(pinRequest("000000"));
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await ownerLogin(pinRequest("246810"))).status).toBe(429);
    // Another address is not locked by the per-address counter.
    expect((await ownerLogin(pinRequest("246810", "8.8.8.8"))).status).toBe(200);
  });

  it("a correct PIN resets the failure count", async () => {
    process.env.OWNER_PIN = "246810";
    for (let i = 0; i < 4; i += 1) await ownerLogin(pinRequest("000000", "7.7.7.7"));
    expect((await ownerLogin(pinRequest("246810", "7.7.7.7"))).status).toBe(200);
    for (let i = 0; i < 4; i += 1) expect((await ownerLogin(pinRequest("000000", "7.7.7.7"))).status).toBe(401);
  });

  it("does not echo the PIN in the response", async () => {
    process.env.OWNER_PIN = "246810";
    const res = await ownerLogin(pinRequest("135790"));
    expect(JSON.stringify(await res.json())).not.toContain("135790");
  });
});

describe("reset endpoint throttle", () => {
  it("answers 429 after repeated requests from one address", async () => {
    const send = () =>
      resetPost(
        new Request("http://localhost/api/auth/reset-password", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "5.5.5.5" },
          // Malformed token field forces the confirm path, which fails before any DB call.
          body: JSON.stringify({ email: "not-an-email", token: "x", password: "longenough" }),
        }),
      );
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) statuses.push((await send()).status);
    expect(statuses.slice(0, 5)).not.toContain(429);
    expect(statuses[5]).toBe(429);
  });
});

describe("clientKey", () => {
  const req = (xff: string) => new Request("http://localhost/x", { headers: { "x-forwarded-for": xff } });

  it("ignores client-supplied left-hand entries and uses the address the proxy appended", async () => {
    const { clientKey } = await import("../lib/rate-limit");
    expect(clientKey(req("1.1.1.1, 9.9.9.9"))).toBe("9.9.9.9");
    expect(clientKey(req("2.2.2.2, 9.9.9.9"))).toBe("9.9.9.9");
    expect(clientKey(req("9.9.9.9"))).toBe("9.9.9.9");
  });

  it("counts back TRUSTED_PROXY_HOPS entries", async () => {
    const { clientKey } = await import("../lib/rate-limit");
    process.env.TRUSTED_PROXY_HOPS = "2";
    try {
      expect(clientKey(req("1.1.1.1, 8.8.8.8, 10.0.0.1"))).toBe("8.8.8.8");
    } finally {
      delete process.env.TRUSTED_PROXY_HOPS;
    }
  });
});
