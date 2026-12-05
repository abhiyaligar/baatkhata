import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "crypto";

export const CUSTOMER_SESSION_COOKIE = "bk_customer";
export const CUSTOMER_SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 14;

const MIN_PASSWORD_LEN = 8;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;

type CookieReader = { get(name: string): { value: string } | undefined };

export type CustomerSession = {
  customerId: string;
  shopId: string;
  email: string;
  exp: number;
};

function sessionSecret(): string | null {
  const secret = process.env.SESSION_SECRET?.trim() ?? "";
  return secret || null;
}

function signingKey(secret: string): string {
  return createHmac("sha256", "baatkhata-customer-v1").update(secret).digest("hex");
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", signingKey(secret)).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    const dummy = createHmac("sha256", "baatkhata-customer-v1").update(a).digest();
    timingSafeEqual(dummy, dummy);
    return false;
  }
  return timingSafeEqual(left, right);
}

/** True when SESSION_SECRET is configured. */
export function customerAuthConfigured(): boolean {
  return sessionSecret() != null;
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (!email || !EMAIL_RE.test(email) || email.length > 254) return null;
  return email;
}

export function validatePassword(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length < MIN_PASSWORD_LEN || value.length > 200) return null;
  return value;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expected] = parts;
  if (!salt || !expected) return false;
  const actual = scryptSync(password, salt, 64).toString("hex");
  return safeEqual(actual, expected);
}

function encodeEmail(email: string): string {
  return Buffer.from(email, "utf8").toString("base64url");
}

function decodeEmail(value: string): string | null {
  try {
    const email = Buffer.from(value, "base64url").toString("utf8").toLowerCase();
    return EMAIL_RE.test(email) ? email : null;
  } catch {
    return null;
  }
}

/** Build a signed customer session token. Null when SESSION_SECRET is unset. */
export function createCustomerSessionToken(
  customer: { id: string; shopId: string; email: string },
  nowMs = Date.now(),
): string | null {
  const secret = sessionSecret();
  if (!secret) return null;
  const exp = Math.floor(nowMs / 1000) + CUSTOMER_SESSION_MAX_AGE_SEC;
  const payload = `v1.${customer.id}.${customer.shopId}.${encodeEmail(customer.email)}.${exp}`;
  return `${payload}.${sign(payload, secret)}`;
}

/** Verify and parse a customer session token. */
export function verifyCustomerSessionToken(
  token: string | null | undefined,
  nowMs = Date.now(),
): CustomerSession | null {
  const secret = sessionSecret();
  if (!secret || typeof token !== "string" || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 6) return null;
  const [version, customerId, shopId, emailEnc, expRaw, signature] = parts;
  if (version !== "v1") return null;
  const exp = Number(expRaw);
  if (!Number.isInteger(exp) || exp * 1000 <= nowMs) return null;
  const payload = `${version}.${customerId}.${shopId}.${emailEnc}.${expRaw}`;
  if (!safeEqual(signature, sign(payload, secret))) return null;
  const email = decodeEmail(emailEnc);
  if (!customerId || !shopId || !email) return null;
  return { customerId, shopId, email, exp };
}

export function readCustomerSessionCookie(cookies: CookieReader): string | undefined {
  return cookies.get(CUSTOMER_SESSION_COOKIE)?.value;
}

export function readCustomerSession(cookies: CookieReader, nowMs = Date.now()): CustomerSession | null {
  return verifyCustomerSessionToken(readCustomerSessionCookie(cookies), nowMs);
}

export function customerSessionCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: CUSTOMER_SESSION_MAX_AGE_SEC,
  };
}

/**
 * Paths that need a customer session for the web counter.
 * Owner desk, bot webhooks, health, shop, and judge order views stay open.
 */
export function pathRequiresCustomerAuth(pathname: string, searchParams: URLSearchParams): boolean {
  if (
    pathname === "/api/auth/signup" ||
    pathname === "/api/auth/login" ||
    pathname === "/api/auth/logout" ||
    pathname === "/api/auth/session" ||
    pathname === "/api/auth/reset-password"
  ) {
    return false;
  }
  if (pathname === "/api/auth/language") return true;
  if (pathname === "/api/inbound") return true;
  if (pathname === "/api/chats" || pathname.startsWith("/api/chats/")) return true;
  // Judge order view may load one order's messages with order_id. The counter thread needs auth.
  if (
    pathname === "/api/messages" &&
    searchParams.get("audience") === "customer" &&
    !searchParams.get("order_id")
  ) {
    return true;
  }
  if (pathname.startsWith("/api/orders/") && pathname.endsWith("/payment")) return true;
  return false;
}
