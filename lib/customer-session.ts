import { cookies } from "next/headers";
import {
  DEFAULT_CHAT_LANGUAGE,
  CHAT_LANGUAGE_PREFERENCE_ERROR,
  isChatLanguagePreference,
  parseChatLanguagePreference,
  type ChatLanguagePreference,
} from "./chat-language-preference";
import { getPool } from "./db";
import {
  CUSTOMER_SESSION_COOKIE,
  createCustomerSessionToken,
  customerAuthConfigured,
  customerSessionCookieOptions,
  hashPassword,
  normalizeEmail,
  readCustomerSession,
  type CustomerSession,
  validatePassword,
  verifyPassword,
} from "./customer-auth";
import { validatePhone } from "./customer-contact";
import { createChatThread, ensureDefaultChat } from "./chats";
import { HttpError } from "./http-error";
import { getShop } from "./orders";
import { mailConfigured } from "./mail";
import {
  consumeResetToken,
  formatResetToken,
  issueResetToken,
  normalizeResetToken,
  RESET_TOKEN_TTL_MS,
} from "./password-reset";
import { sendPasswordResetCodeEmail, sendPasswordResetNoticeEmail } from "./trust-email";

export type PublicCustomer = {
  id: string;
  shop_id: string;
  email: string;
  name: string;
  phone: string | null;
  language: ChatLanguagePreference;
};

function displayNameFromEmail(email: string): string {
  const local = email.split("@")[0]?.trim() || "Customer";
  return local.slice(0, 80);
}

export async function requireCustomerSession(): Promise<CustomerSession> {
  if (!customerAuthConfigured()) {
    throw new HttpError(503, "SESSION_SECRET is not configured on the server");
  }
  const jar = await cookies();
  const session = readCustomerSession(jar);
  if (!session) throw new HttpError(401, "Sign in required");
  return session;
}

export async function optionalCustomerSession(): Promise<CustomerSession | null> {
  if (!customerAuthConfigured()) return null;
  const jar = await cookies();
  return readCustomerSession(jar);
}

export async function signupCustomer(input: {
  email: unknown;
  password: unknown;
  name?: unknown;
  phone?: unknown;
  language?: unknown;
}): Promise<{ customer: PublicCustomer; token: string }> {
  if (!customerAuthConfigured()) {
    throw new HttpError(503, "SESSION_SECRET is not configured on the server");
  }
  const email = normalizeEmail(input.email);
  const password = validatePassword(input.password);
  const phone = validatePhone(input.phone);
  if (!email) throw new HttpError(400, "A valid email is required");
  if (!password) throw new HttpError(400, "Password must be at least 8 characters");
  if (!phone) throw new HttpError(400, "A valid contact number is required");
  let language = DEFAULT_CHAT_LANGUAGE;
  if (input.language != null && !(typeof input.language === "string" && !input.language.trim())) {
    const raw = typeof input.language === "string" ? input.language.trim() : "";
    if (!isChatLanguagePreference(raw)) {
      throw new HttpError(400, CHAT_LANGUAGE_PREFERENCE_ERROR);
    }
    language = raw;
  }

  const name =
    typeof input.name === "string" && input.name.trim()
      ? input.name.trim().slice(0, 80)
      : displayNameFromEmail(email);

  const shop = await getShop(null);
  const shopId = String(shop.id);
  const passwordHash = hashPassword(password);

  let customerId: string;
  try {
    const inserted = await getPool().query(
      `INSERT INTO customers (shop_id, name, phone, language, email, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [shopId, name, phone, language, email, passwordHash],
    );
    customerId = String(inserted.rows[0].id);
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : "";
    if (code === "23505") throw new HttpError(409, "An account with that email already exists");
    throw err;
  }

  await createChatThread(customerId, shopId, "Chat 1");

  const token = createCustomerSessionToken({ id: customerId, shopId, email });
  if (!token) throw new HttpError(503, "SESSION_SECRET is not configured on the server");

  return {
    customer: { id: customerId, shop_id: shopId, email, name, phone, language },
    token,
  };
}

export async function loginCustomer(input: {
  email: unknown;
  password: unknown;
}): Promise<{ customer: PublicCustomer; token: string }> {
  if (!customerAuthConfigured()) {
    throw new HttpError(503, "SESSION_SECRET is not configured on the server");
  }
  const email = normalizeEmail(input.email);
  const password = typeof input.password === "string" ? input.password : "";
  if (!email || !password) throw new HttpError(400, "Email and password are required");

  const shop = await getShop(null);
  const shopId = String(shop.id);
  const found = await getPool().query(
    `SELECT id, name, phone, email, language, password_hash
     FROM customers
     WHERE shop_id = $1 AND lower(email) = $2
     LIMIT 1`,
    [shopId, email],
  );
  if (found.rows.length === 0) throw new HttpError(401, "Incorrect email or password");
  const row = found.rows[0];
  const hash = typeof row.password_hash === "string" ? row.password_hash : "";
  if (!hash || !verifyPassword(password, hash)) {
    throw new HttpError(401, "Incorrect email or password");
  }

  const customerId = String(row.id);
  await ensureDefaultChat(customerId, shopId);

  const token = createCustomerSessionToken({ id: customerId, shopId, email });
  if (!token) throw new HttpError(503, "SESSION_SECRET is not configured on the server");

  return {
    customer: {
      id: customerId,
      shop_id: shopId,
      email,
      name: String(row.name ?? displayNameFromEmail(email)),
      phone: row.phone ? String(row.phone) : null,
      language: parseChatLanguagePreference(row.language),
    },
    token,
  };
}

/**
 * Step 1 of reset: email a one-time code. Always resolves the same way whether or not the
 * account exists, so the response does not reveal which emails are registered.
 * Throws 503 only when mail is not configured on the server.
 */
export async function requestPasswordReset(input: { email: unknown }): Promise<{ ok: true }> {
  if (!customerAuthConfigured()) {
    throw new HttpError(503, "SESSION_SECRET is not configured on the server");
  }
  const email = normalizeEmail(input.email);
  if (!email) throw new HttpError(400, "A valid email is required");
  if (!mailConfigured()) {
    throw new HttpError(503, "Password reset email is not set up on this server. Ask the shop owner.");
  }
  const secret = process.env.SESSION_SECRET!.trim();
  const shop = await getShop(null);
  const shopId = String(shop.id);
  const found = await getPool().query(
    `SELECT id, name FROM customers
     WHERE shop_id = $1 AND lower(email) = $2 AND password_hash IS NOT NULL
     LIMIT 1`,
    [shopId, email],
  );
  if (found.rows.length === 0) return { ok: true };
  const customerId = String(found.rows[0].id);
  const code = await issueResetToken(getPool(), customerId, secret);
  try {
    await sendPasswordResetCodeEmail({
      shopId,
      shopName: String(shop.name ?? "BaatKhata"),
      customerId,
      customerEmail: email,
      customerName: String(found.rows[0].name ?? displayNameFromEmail(email)),
      code: formatResetToken(code),
      ttlMinutes: Math.round(RESET_TOKEN_TTL_MS / 60_000),
    });
  } catch (err) {
    console.error("password reset code email failed", err instanceof Error ? err.message : "error");
  }
  return { ok: true };
}

/**
 * Step 2 of reset: spend the emailed code and set a new password.
 * A wrong, expired, or already-used code fails with the same 401.
 * After a successful change, a confirmation email is attempted (soft-fail if mail unset).
 */
export async function resetCustomerPassword(input: {
  email: unknown;
  token: unknown;
  password: unknown;
}): Promise<{ customer: PublicCustomer; token: string; reset_email: Record<string, unknown> }> {
  if (!customerAuthConfigured()) {
    throw new HttpError(503, "SESSION_SECRET is not configured on the server");
  }
  const email = normalizeEmail(input.email);
  const code = normalizeResetToken(input.token);
  const password = validatePassword(input.password);
  if (!email) throw new HttpError(400, "A valid email is required");
  if (!password) throw new HttpError(400, "Password must be at least 8 characters");
  const invalid = new HttpError(401, "That reset code is wrong, expired, or already used");
  if (!code) throw invalid;

  const secret = process.env.SESSION_SECRET!.trim();
  const shop = await getShop(null);
  const shopId = String(shop.id);
  const found = await getPool().query(
    `SELECT id, name, phone, email, language, password_hash
     FROM customers
     WHERE shop_id = $1 AND lower(email) = $2 AND password_hash IS NOT NULL
     LIMIT 1`,
    [shopId, email],
  );
  if (found.rows.length === 0) throw invalid;
  const row = found.rows[0];
  const customerId = String(row.id);
  if (!(await consumeResetToken(getPool(), customerId, code, secret))) throw invalid;

  const passwordHash = hashPassword(password);
  await getPool().query(`UPDATE customers SET password_hash = $1 WHERE id = $2 AND shop_id = $3`, [
    passwordHash,
    customerId,
    shopId,
  ]);

  await ensureDefaultChat(customerId, shopId);

  const token = createCustomerSessionToken({ id: customerId, shopId, email });
  if (!token) throw new HttpError(503, "SESSION_SECRET is not configured on the server");

  const customerName = String(row.name ?? displayNameFromEmail(email));
  let reset_email: Record<string, unknown> = { sent: false, reason: "skipped" };
  try {
    const mailResult = await sendPasswordResetNoticeEmail({
      shopId,
      shopName: String(shop.name ?? "BaatKhata"),
      customerId,
      customerEmail: email,
      customerName,
    });
    reset_email = mailResult.ok
      ? { sent: true, provider: mailResult.provider }
      : { sent: false, reason: mailResult.reason };
  } catch (err) {
    console.error("password reset email failed", err instanceof Error ? err.message : err);
    reset_email = { sent: false, reason: "provider_error" };
  }

  return {
    customer: {
      id: customerId,
      shop_id: shopId,
      email,
      name: customerName,
      phone: row.phone ? String(row.phone) : null,
      language: parseChatLanguagePreference(row.language),
    },
    token,
    reset_email,
  };
}

export async function loadSessionCustomer(session: CustomerSession): Promise<PublicCustomer | null> {
  const found = await getPool().query(
    `SELECT id, shop_id, name, phone, email, language
     FROM customers
     WHERE id = $1 AND shop_id = $2 AND lower(email) = $3
     LIMIT 1`,
    [session.customerId, session.shopId, session.email],
  );
  if (found.rows.length === 0) return null;
  const row = found.rows[0];
  return {
    id: String(row.id),
    shop_id: String(row.shop_id),
    email: String(row.email),
    name: String(row.name),
    phone: row.phone ? String(row.phone) : null,
    language: parseChatLanguagePreference(row.language),
  };
}

/** Persist the signed-in customer's default chat language (Settings). */
export async function updateCustomerLanguage(language: ChatLanguagePreference): Promise<PublicCustomer> {
  const session = await requireCustomerSession();
  const updated = await getPool().query(
    `UPDATE customers
     SET language = $1, language_locked = true
     WHERE id = $2 AND shop_id = $3 AND lower(email) = $4
     RETURNING id, shop_id, name, phone, email, language`,
    [language, session.customerId, session.shopId, session.email],
  );
  if (updated.rows.length === 0) throw new HttpError(401, "Sign in required");
  const row = updated.rows[0];
  return {
    id: String(row.id),
    shop_id: String(row.shop_id),
    email: String(row.email),
    name: String(row.name),
    phone: row.phone ? String(row.phone) : null,
    language: parseChatLanguagePreference(row.language),
  };
}

export function setCustomerSessionCookie(
  response: { cookies: { set: (name: string, value: string, options: object) => void } },
  token: string,
  secure: boolean,
): void {
  response.cookies.set(CUSTOMER_SESSION_COOKIE, token, customerSessionCookieOptions(secure));
}

export function clearCustomerSessionCookie(
  response: { cookies: { set: (name: string, value: string, options: object) => void } },
  secure: boolean,
): void {
  response.cookies.set(CUSTOMER_SESSION_COOKIE, "", {
    ...customerSessionCookieOptions(secure),
    maxAge: 0,
  });
}
