import { NextResponse } from "next/server";
import { clearCustomerSessionCookie } from "../../../../lib/customer-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const response = NextResponse.json({ ok: true });
  clearCustomerSessionCookie(response, new URL(request.url).protocol === "https:");
  return response;
}
