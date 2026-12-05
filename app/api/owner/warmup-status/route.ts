import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { getWarmupStatus } from "../../../../lib/sie-warmup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only, read-only. SIE warm-up status for the Health tab. No secrets. */
export async function GET() {
  if (!hasValidOwnerSession(await cookies())) {
    return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
  }
  return NextResponse.json({ ...getWarmupStatus(), server_time: new Date().toISOString() });
}
