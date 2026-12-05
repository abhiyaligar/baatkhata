import { NextResponse } from "next/server";
import { httpFailure } from "../../../../lib/orders";
import { setCustomerSessionCookie, signupCustomer } from "../../../../lib/customer-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const record = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const result = await signupCustomer({
      email: record.email,
      password: record.password,
      name: record.name,
      phone: record.phone,
      language: record.language,
    });
    const response = NextResponse.json({ customer: result.customer });
    setCustomerSessionCookie(response, result.token, new URL(request.url).protocol === "https:");
    return response;
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
