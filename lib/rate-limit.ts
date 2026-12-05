import { NextResponse } from "next/server";
import { HttpError } from "./http-error";

/**
 * In-memory limiter with lockout. State lives in one server process, which matches the
 * single Render web service. A restart clears it, so it slows guessing and does not replace
 * strong secrets. Keys are caller supplied (for example "owner-login:<ip>"). Never put a
 * secret into a key.
 */

export type RateLimitPolicy = {
  /** Failures (or requests, for `hit`) allowed inside the window. */
  limit: number;
  windowMs: number;
  /** How long a key stays locked after it goes over the limit. */
  lockMs: number;
};

type Entry = { hits: number[]; lockedUntil: number };

const buckets = new Map<string, Entry>();
const MAX_KEYS = 5000;

export class RateLimitError extends HttpError {
  retryAfterSec: number;
  constructor(retryAfterSec: number, message = "Too many attempts. Try again later.") {
    super(429, message);
    this.name = "RateLimitError";
    this.retryAfterSec = retryAfterSec;
  }
}

function prune(now: number): void {
  if (buckets.size < MAX_KEYS) return;
  for (const [key, entry] of buckets) {
    if (entry.lockedUntil <= now && entry.hits.every((t) => t <= now - 3_600_000)) buckets.delete(key);
  }
  if (buckets.size >= MAX_KEYS) buckets.clear();
}

function entryFor(key: string): Entry {
  let entry = buckets.get(key);
  if (!entry) {
    entry = { hits: [], lockedUntil: 0 };
    buckets.set(key, entry);
  }
  return entry;
}

/** Seconds until the key is usable again, or 0 when it is not locked. */
export function lockedForSec(key: string, now = Date.now()): number {
  const entry = buckets.get(key);
  if (!entry || entry.lockedUntil <= now) return 0;
  return Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000));
}

/** Count one event. Locks the key when it goes over the limit. Returns seconds locked (0 = fine). */
export function recordHit(key: string, policy: RateLimitPolicy, now = Date.now()): number {
  prune(now);
  const entry = entryFor(key);
  if (entry.lockedUntil > now) return lockedForSec(key, now);
  entry.hits = entry.hits.filter((t) => t > now - policy.windowMs);
  entry.hits.push(now);
  if (entry.hits.length > policy.limit) {
    entry.lockedUntil = now + policy.lockMs;
    entry.hits = [];
    return Math.ceil(policy.lockMs / 1000);
  }
  return 0;
}

/** Throw RateLimitError when the key is locked, without counting. */
export function assertNotLocked(key: string, now = Date.now()): void {
  const sec = lockedForSec(key, now);
  if (sec > 0) throw new RateLimitError(sec);
}

/** Count a request and throw RateLimitError once the key is over its limit. */
export function hitOrThrow(key: string, policy: RateLimitPolicy, now = Date.now()): void {
  const sec = recordHit(key, policy, now);
  if (sec > 0) throw new RateLimitError(sec);
}

/** Forget a key, for example after a successful login. */
export function clearKey(key: string): void {
  buckets.delete(key);
}

export function resetRateLimits(): void {
  buckets.clear();
}

/**
 * Best-effort client address for keys. Each trusted proxy appends the address it saw, so the
 * client-controlled entries are on the left. Count back TRUSTED_PROXY_HOPS entries (default 1,
 * the Render proxy) from the right. Reading the first entry would let a caller rotate a fake
 * X-Forwarded-For value to dodge every per-address limit.
 */
export function clientKey(request: Request): string {
  const parsed = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? "", 10);
  const hops = Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
  const chain = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const forwarded = chain.length > 0 ? chain[Math.max(0, chain.length - hops)] : "";
  const ip = forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
  return ip.slice(0, 64);
}

/** 429 response with Retry-After. */
export function rateLimitedResponse(retryAfterSec: number, message?: string): NextResponse {
  return NextResponse.json(
    { error: message ?? "Too many attempts. Try again later.", retry_after_sec: retryAfterSec },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
  );
}

export const POLICIES = {
  /** Owner PIN: 5 wrong PINs per 15 min, then 15 min lockout. */
  ownerPin: { limit: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
  /** All owner PIN failures from any address: a wider backstop against spoofed addresses. */
  ownerPinGlobal: { limit: 30, windowMs: 15 * 60_000, lockMs: 5 * 60_000 },
  customerLogin: { limit: 10, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
  signup: { limit: 10, windowMs: 60 * 60_000, lockMs: 60 * 60_000 },
  resetRequest: { limit: 3, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
  resetConfirm: { limit: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
} as const satisfies Record<string, RateLimitPolicy>;
