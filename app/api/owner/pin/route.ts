import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { hasValidOwnerSession, ownerPinConfigured } from "../../../../lib/owner-auth";
import { ownerPinAccepts } from "../../../../lib/owner-login";
import { hashPin, validateNewPin } from "../../../../lib/owner-pin";
import { httpFailure, storeOwnerPinHash } from "../../../../lib/orders";
import {
  assertNotLocked,
  clearKey,
  clientKey,
  POLICIES,
  RateLimitError,
  rateLimitedResponse,
  recordHit,
} from "../../../../lib/rate-limit";

// Same keys as owner login, so wrong current PINs here count toward the same lockout.
const GLOBAL_KEY = "owner-pin:all";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    if (!ownerPinConfigured()) {
      return NextResponse.json({ error: "OWNER_PIN is not configured on the server" }, { status: 503 });
    }
    const jar = await cookies();
    if (!hasValidOwnerSession(jar)) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const ipKey = `owner-pin:${clientKey(request)}`;
    try {
      assertNotLocked(ipKey);
      assertNotLocked(GLOBAL_KEY);
    } catch (err) {
      if (err instanceof RateLimitError) return rateLimitedResponse(err.retryAfterSec, err.message);
      throw err;
    }
    const body = await request.json().catch(() => null);
    const record = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const nextPin = validateNewPin(record.new_pin);
    if (!(await ownerPinAccepts(record.current_pin))) {
      const wait = Math.max(recordHit(ipKey, POLICIES.ownerPin), recordHit(GLOBAL_KEY, POLICIES.ownerPinGlobal));
      if (wait > 0) return rateLimitedResponse(wait, "Too many wrong PINs. PIN changes are locked for a while.");
      return NextResponse.json({ error: "Current PIN is incorrect" }, { status: 401 });
    }
    clearKey(ipKey);
    await storeOwnerPinHash(await hashPin(nextPin));
    return NextResponse.json({ ok: true });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
