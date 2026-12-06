import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { HttpError } from "./http-error";

const VERSION = "v1";
const SALT = "baatkhata.secret-box.v1";

/** 32 byte AES key derived from SESSION_SECRET. Throws a plain 503 when the server has no secret. */
function key(): Buffer {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret) throw new HttpError(503, "SESSION_SECRET is not configured on the server, so secrets cannot be stored.");
  return scryptSync(secret, SALT, 32);
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<cipher>, each part base64. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

/** Returns null for anything that does not authenticate (tampered, wrong key, bad format). */
export function decryptSecret(stored: string): string | null {
  try {
    const [version, iv, tag, body] = stored.split(".");
    if (version !== VERSION || !iv || !tag || !body) return null;
    const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
