import { NextResponse } from "next/server";
import { httpFailure } from "../../../../lib/orders";
import {
  clientKey,
  hitOrThrow,
  POLICIES,
  RateLimitError,
  rateLimitedResponse,
} from "../../../../lib/rate-limit";
import {
  requestPasswordReset,
  resetCustomerPassword,
  setCustomerSessionCookie,
} from "../../../../lib/customer-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Two steps on one path.
 * { email }                      -> emails a one-time code (same reply for unknown emails)
 * { email, token, password }     -> spends the code, sets the password, signs in
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const record =
      body !== null && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    const ip = clientKey(request);
    const email = typeof record.email === "string" ? record.email.trim().toLowerCase().slice(0, 254) : "";

    if (record.token === undefined) {
      hitOrThrow(`reset-request-ip:${ip}`, POLICIES.resetRequest);
      hitOrThrow(`reset-request-email:${email}`, POLICIES.resetRequest);
      await requestPasswordReset({ email: record.email });
      return NextResponse.json({
        ok: true,
        message: "If that email has an account, a reset code is on its way. It expires in 15 minutes.",
      });
    }

    hitOrThrow(`reset-confirm-ip:${ip}`, POLICIES.resetConfirm);
    hitOrThrow(`reset-confirm-email:${email}`, POLICIES.resetConfirm);
    const result = await resetCustomerPassword({
      email: record.email,
      token: record.token,
      password: record.password,
    });
    const response = NextResponse.json({
      customer: result.customer,
      reset_email: result.reset_email,
    });
    setCustomerSessionCookie(response, result.token, new URL(request.url).protocol === "https:");
    return response;
  } catch (err) {
    if (err instanceof RateLimitError) return rateLimitedResponse(err.retryAfterSec, err.message);
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
