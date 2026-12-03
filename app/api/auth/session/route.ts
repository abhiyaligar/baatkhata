import { NextResponse } from "next/server";
import { httpFailure } from "../../../../lib/orders";
import { loadSessionCustomer, optionalCustomerSession } from "../../../../lib/customer-session";
import { customerAuthConfigured } from "../../../../lib/customer-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    if (!customerAuthConfigured()) {
      return NextResponse.json({ authenticated: false, configured: false });
    }
    const session = await optionalCustomerSession();
    if (!session) return NextResponse.json({ authenticated: false, configured: true });
    const customer = await loadSessionCustomer(session);
    if (!customer) return NextResponse.json({ authenticated: false, configured: true });
    return NextResponse.json({ authenticated: true, configured: true, customer });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
