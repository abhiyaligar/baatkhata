import { createHmac, randomInt } from "crypto";

/** Emailed one-time reset code. Only the hash is stored. */
export const RESET_TOKEN_TTL_MS = 15 * 60_000;

// No 0/O/1/I so the code survives being read off an email.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TOKEN_LEN = 12;

export function generateResetToken(): string {
  let out = "";
  for (let i = 0; i < TOKEN_LEN; i += 1) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** Normalise what the user typed: trim, drop spaces and dashes, upper-case. Null when malformed. */
export function normalizeResetToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.replace(/[\s-]/g, "").toUpperCase();
  if (token.length !== TOKEN_LEN) return null;
  for (const ch of token) if (!ALPHABET.includes(ch)) return null;
  return token;
}

export function hashResetToken(token: string, secret: string): string {
  return createHmac("sha256", `baatkhata-reset-v1:${secret}`).update(token).digest("hex");
}

/** Show the code as XXXX-XXXX-XXXX in email. */
export function formatResetToken(token: string): string {
  return token.match(/.{1,4}/g)?.join("-") ?? token;
}

export type ResetDb = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
};

/**
 * Store a fresh code for a customer. Earlier unused codes for that customer stop working,
 * so only the newest emailed code is valid.
 */
export async function issueResetToken(
  db: ResetDb,
  customerId: string,
  secret: string,
  ttlMs = RESET_TOKEN_TTL_MS,
): Promise<string> {
  const token = generateResetToken();
  await db.query(`UPDATE password_reset_tokens SET used_at = now() WHERE customer_id = $1 AND used_at IS NULL`, [
    customerId,
  ]);
  await db.query(
    `INSERT INTO password_reset_tokens (customer_id, token_hash, expires_at)
     VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval)`,
    [customerId, hashResetToken(token, secret), String(ttlMs)],
  );
  return token;
}

/**
 * Spend a code. One atomic UPDATE checks owner, expiry and unused state and marks it used,
 * so a wrong, expired, or already-used code returns false and a code cannot be spent twice.
 */
export async function consumeResetToken(
  db: ResetDb,
  customerId: string,
  token: string,
  secret: string,
): Promise<boolean> {
  const res = await db.query(
    `UPDATE password_reset_tokens
     SET used_at = now()
     WHERE token_hash = $1 AND customer_id = $2 AND used_at IS NULL AND expires_at > now()
     RETURNING id`,
    [hashResetToken(token, secret), customerId],
  );
  return res.rows.length > 0;
}
