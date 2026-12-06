import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { getRoutingStats } from "../../../../lib/owner-ai-metrics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-only, read-only. In-memory Owner AI routing counts and latency since server start. No question text. */
export async function GET() {
  if (!hasValidOwnerSession(await cookies())) {
    return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
  }
  return NextResponse.json({ ...getRoutingStats(), server_time: new Date().toISOString() });
}
