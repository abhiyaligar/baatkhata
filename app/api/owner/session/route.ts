import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { hasValidOwnerSession, ownerPinConfigured } from "../../../../lib/owner-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  if (!ownerPinConfigured()) {
    return NextResponse.json({ ok: false, configured: false }, { status: 503 });
  }

  const jar = await cookies();
  if (!hasValidOwnerSession(jar)) {
    return NextResponse.json({ ok: false, configured: true }, { status: 401 });
  }

  return NextResponse.json({ ok: true, configured: true });
}
