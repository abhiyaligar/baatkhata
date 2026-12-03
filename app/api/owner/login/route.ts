import { NextResponse } from "next/server";
import {
  createOwnerSessionToken,
  OWNER_SESSION_COOKIE,
  ownerPinConfigured,
  ownerSessionCookieOptions,
  pinMatches,
} from "../../../../lib/owner-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!ownerPinConfigured()) {
    return NextResponse.json({ error: "OWNER_PIN is not configured on the server" }, { status: 503 });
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

  if (!pinMatches(pin)) {
    return NextResponse.json({ error: "Incorrect PIN" }, { status: 401 });
  }

  const token = createOwnerSessionToken();
  if (!token) {
    return NextResponse.json({ error: "OWNER_PIN is not configured on the server" }, { status: 503 });
  }

  const response = NextResponse.json({ ok: true });
  const secure = new URL(request.url).protocol === "https:";
  response.cookies.set(OWNER_SESSION_COOKIE, token, ownerSessionCookieOptions(secure));
  return response;
}
