import { NextResponse, type NextRequest } from "next/server";
import {
  pathRequiresCustomerAuth,
  readCustomerSession,
} from "./lib/customer-auth";
import { hasValidOwnerSession, pathRequiresOwnerAuth } from "./lib/owner-auth";

export function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  if (pathRequiresOwnerAuth(pathname, searchParams)) {
    if (hasValidOwnerSession(request.cookies)) {
      return NextResponse.next();
    }
    // HTML for /owner: let the page render the PIN form.
    if (pathname === "/owner" || pathname.startsWith("/owner/")) {
      return NextResponse.next();
    }
    return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
  }

  if (pathRequiresCustomerAuth(pathname, searchParams)) {
    if (readCustomerSession(request.cookies)) {
      return NextResponse.next();
    }
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/owner",
    "/owner/:path*",
    "/api/owner/:path*",
    "/api/auth/:path*",
    "/api/chats",
    "/api/chats/:path*",
    "/api/inbound",
    "/api/reorders",
    "/api/reorders/:path*",
    "/api/suppliers",
    "/api/suppliers/:path*",
    "/api/ledger",
    "/api/activity",
    "/api/analytics",
    "/api/autonomy",
    "/api/channels",
    "/api/channels/:path*",
    "/api/orders",
    "/api/orders/:path*",
    "/api/customers",
    "/api/products",
    "/api/products/:path*",
    "/api/messages",
  ],
};
