import { createHmac, timingSafeEqual } from "crypto";

export const OWNER_SESSION_COOKIE = "bk_owner";
export const OWNER_SESSION_MAX_AGE_SEC = 60 * 60 * 12;

type CookieReader = { get(name: string): { value: string } | undefined };

function configuredPin(): string | null {
  const pin = process.env.OWNER_PIN?.trim() ?? "";
  return pin || null;
}

function signingKey(pin: string): string {
  return createHmac("sha256", "baatkhata-owner-v1").update(pin).digest("hex");
}

function sign(payload: string, pin: string): string {
  return createHmac("sha256", signingKey(pin)).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    const dummy = createHmac("sha256", "baatkhata-owner-v1").update(a).digest();
    timingSafeEqual(dummy, dummy);
    return false;
  }
  return timingSafeEqual(left, right);
}

/** True when OWNER_PIN is set in the environment. */
export function ownerPinConfigured(): boolean {
  return configuredPin() != null;
}

/** Constant-time PIN check against OWNER_PIN. */
export function pinMatches(provided: unknown): boolean {
  const expected = configuredPin();
  if (!expected) return false;
  if (typeof provided !== "string") return false;
  return safeEqual(provided, expected);
}

/** Build a signed, expiring session token. Null when OWNER_PIN is unset. */
export function createOwnerSessionToken(nowMs = Date.now()): string | null {
  const pin = configuredPin();
  if (!pin) return null;
  const exp = Math.floor(nowMs / 1000) + OWNER_SESSION_MAX_AGE_SEC;
  const payload = `v1.${exp}`;
  return `${payload}.${sign(payload, pin)}`;
}

/** Verify a session token against the current OWNER_PIN. */
export function verifyOwnerSessionToken(token: string | null | undefined, nowMs = Date.now()): boolean {
  const pin = configuredPin();
  if (!pin || typeof token !== "string" || !token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [version, expRaw, signature] = parts;
  if (version !== "v1") return false;
  const exp = Number(expRaw);
  if (!Number.isInteger(exp) || exp * 1000 <= nowMs) return false;
  const payload = `${version}.${expRaw}`;
  return safeEqual(signature, sign(payload, pin));
}

/** Sign an arbitrary short payload with the owner key (used for download links). Null when OWNER_PIN is unset. */
export function signOwnerPayload(payload: string): string | null {
  const pin = configuredPin();
  return pin ? sign(payload, pin) : null;
}

export function verifyOwnerPayload(payload: string, signature: string): boolean {
  const pin = configuredPin();
  return pin != null && typeof signature === "string" && safeEqual(signature, sign(payload, pin));
}

export function readOwnerSessionCookie(cookies: CookieReader): string | undefined {
  return cookies.get(OWNER_SESSION_COOKIE)?.value;
}

export function hasValidOwnerSession(cookies: CookieReader, nowMs = Date.now()): boolean {
  return verifyOwnerSessionToken(readOwnerSessionCookie(cookies), nowMs);
}

export function ownerSessionCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: OWNER_SESSION_MAX_AGE_SEC,
  };
}

/**
 * Paths that need an owner session. Counter, health, inbound, shop, and
 * per-order judge routes stay public. Owner-audience messages are gated.
 */
export function pathRequiresOwnerAuth(pathname: string, searchParams: URLSearchParams): boolean {
  if (
    pathname === "/api/owner/login" ||
    pathname === "/api/owner/logout" ||
    pathname === "/api/owner/session"
  ) {
    return false;
  }
  if (
    pathname === "/api/owner/language" ||
    pathname === "/api/owner/pin" ||
    pathname === "/api/owner/match-corrections" ||
    pathname === "/api/owner/unmatched"
  ) {
    return true;
  }
  if (pathname === "/api/owner/counts" || pathname === "/api/owner/overview" || pathname === "/api/owner/overview-layout") return true;
  if (pathname === "/api/owner/orders" || pathname.startsWith("/api/owner/orders/")) return true;
  if (pathname === "/api/owner/udhaar" || pathname.startsWith("/api/owner/udhaar/")) return true;
  if (pathname === "/api/owner/connectors" || pathname.startsWith("/api/owner/connectors/")) return true;
  if (pathname === "/api/owner/daily-brief" || pathname.startsWith("/api/owner/daily-brief/")) return true;
  if (pathname === "/api/owner/vendor-payables" || pathname.startsWith("/api/owner/vendor-payables/")) return true;
  if (pathname === "/api/owner/expenses" || pathname.startsWith("/api/owner/expenses/")) return true;
  if (pathname === "/api/owner/counter-purchase" || pathname.startsWith("/api/owner/counter-purchase/")) return true;
  if (pathname === "/owner" || pathname.startsWith("/owner/")) return true;
  if (
    pathname === "/api/ledger" ||
    pathname === "/api/activity" ||
    pathname === "/api/analytics" ||
    pathname === "/api/autonomy" ||
    pathname === "/api/orders" ||
    pathname === "/api/customers" ||
    pathname === "/api/products" ||
    pathname === "/api/owner/assistant"
  ) {
    return true;
  }
  if (
    pathname.startsWith("/api/reorders") ||
    pathname.startsWith("/api/suppliers") ||
    pathname.startsWith("/api/channels") ||
    pathname.startsWith("/api/products/")
  ) {
    return true;
  }
  if (pathname === "/api/messages" && searchParams.get("audience") === "owner") return true;
  return false;
}
