import { NextResponse, type NextRequest } from "next/server";
import { hasValidOwnerSession, pathRequiresOwnerAuth } from "./lib/owner-auth";

export function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  if (!pathRequiresOwnerAuth(pathname, searchParams)) {
    return NextResponse.next();
  }

  if (hasValidOwnerSession(request.cookies)) {
    return NextResponse.next();
  }

  // HTML for /owner: let the page render the PIN form.
  if (pathname === "/owner" || pathname.startsWith("/owner/")) {
    return NextResponse.next();
  }

  return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
}

export const config = {
  matcher: [
    "/owner",
    "/owner/:path*",
    "/api/owner/:path*",
    "/api/reorders",
    "/api/reorders/:path*",
    "/api/suppliers",
    "/api/suppliers/:path*",
    "/api/ledger",
    "/api/activity",
    "/api/autonomy",
    "/api/channels",
    "/api/channels/:path*",
    "/api/orders",
    "/api/messages",
  ],
};
