import { NextResponse } from "next/server";
import {
  createOwnerSessionToken,
  OWNER_SESSION_COOKIE,
  ownerPinConfigured,
  ownerSessionCookieOptions,
} from "../../../../lib/owner-auth";
import { ownerPinAccepts } from "../../../../lib/owner-login";
import { httpFailure } from "../../../../lib/orders";
import {
  assertNotLocked,
  clearKey,
  clientKey,
  POLICIES,
  recordHit,
  RateLimitError,
  rateLimitedResponse,
} from "../../../../lib/rate-limit";

const GLOBAL_KEY = "owner-pin:all";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!ownerPinConfigured()) {
    return NextResponse.json({ error: "OWNER_PIN is not configured on the server" }, { status: 503 });
  }

  const ipKey = `owner-pin:${clientKey(request)}`;
  try {
    assertNotLocked(ipKey);
    assertNotLocked(GLOBAL_KEY);
  } catch (err) {
    if (err instanceof RateLimitError) return rateLimitedResponse(err.retryAfterSec, err.message);
    throw err;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "PIN is required" }, { status: 400 });
  }

  const pin =
    body !== null && typeof body === "object" && !Array.isArray(body) && "pin" in body
      ? (body as { pin: unknown }).pin
      : undefined;

  let accepted: boolean;
  try {
    accepted = await ownerPinAccepts(pin);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status >= 400 ? failure.status : 500 });
  }
  if (!accepted) {
    const wait = Math.max(recordHit(ipKey, POLICIES.ownerPin), recordHit(GLOBAL_KEY, POLICIES.ownerPinGlobal));
    if (wait > 0) {
      return rateLimitedResponse(wait, "Too many wrong PINs. Owner login is locked for a while.");
    }
    return NextResponse.json({ error: "Incorrect PIN" }, { status: 401 });
  }

  clearKey(ipKey);
  const token = createOwnerSessionToken();
  if (!token) {
    return NextResponse.json({ error: "OWNER_PIN is not configured on the server" }, { status: 503 });
  }

  const response = NextResponse.json({ ok: true });
  const secure = new URL(request.url).protocol === "https:";
  response.cookies.set(OWNER_SESSION_COOKIE, token, ownerSessionCookieOptions(secure));
  return response;
}
