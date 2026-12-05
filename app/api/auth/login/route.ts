import { NextResponse } from "next/server";
import { httpFailure } from "../../../../lib/orders";
import { HttpError } from "../../../../lib/http-error";
import { assertNotLocked, clearKey, clientKey, POLICIES, RateLimitError, rateLimitedResponse, recordHit } from "../../../../lib/rate-limit";
import { loginCustomer, setCustomerSessionCookie } from "../../../../lib/customer-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const record = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const ipKey = `login-ip:${clientKey(request)}`;
    const emailKey = `login-email:${typeof record.email === "string" ? record.email.trim().toLowerCase().slice(0, 254) : ""}`;
    assertNotLocked(ipKey);
    assertNotLocked(emailKey);
    let result;
    try {
      result = await loginCustomer({ email: record.email, password: record.password });
    } catch (err) {
      // Count only credential failures, so a config error does not lock anyone out.
      if (err instanceof HttpError && err.status === 401) {
        const wait = Math.max(recordHit(ipKey, POLICIES.customerLogin), recordHit(emailKey, POLICIES.customerLogin));
        if (wait > 0) throw new RateLimitError(wait);
      }
      throw err;
    }
    clearKey(emailKey);
    const response = NextResponse.json({ customer: result.customer });
    setCustomerSessionCookie(response, result.token, new URL(request.url).protocol === "https:");
    return response;
  } catch (err) {
    if (err instanceof RateLimitError) return rateLimitedResponse(err.retryAfterSec, err.message);
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
