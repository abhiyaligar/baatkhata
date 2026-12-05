import { createHash, timingSafeEqual } from "crypto";

/** True when the request carries `Authorization: Bearer <CRON_SECRET>`. False when the secret is unset. */
export function cronSecretMatches(authorization: string | null, secret = process.env.CRON_SECRET?.trim() ?? ""): boolean {
  if (!secret || !authorization) return false;
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!match) return false;
  const a = createHash("sha256").update(match[1]!).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}
