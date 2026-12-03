import { NextResponse } from "next/server";
import { httpFailure } from "../../../../lib/orders";
import { resetCustomerPassword, setCustomerSessionCookie } from "../../../../lib/customer-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const record =
      body !== null && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    const result = await resetCustomerPassword({
      email: record.email,
      phone: record.phone,
      password: record.password,
    });
    const response = NextResponse.json({
      customer: result.customer,
      reset_email: result.reset_email,
    });
    setCustomerSessionCookie(response, result.token, new URL(request.url).protocol === "https:");
    return response;
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
