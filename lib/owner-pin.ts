import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { HttpError } from "./http-error";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

const KEY_LEN = 32;
export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 12;

/** New PINs are 4 to 12 digits. The value is never logged or returned. */
export function validateNewPin(pin: unknown): string {
  if (typeof pin !== "string" || !new RegExp(`^[0-9]{${PIN_MIN_LENGTH},${PIN_MAX_LENGTH}}$`).test(pin)) {
    throw new HttpError(400, `New PIN must be ${PIN_MIN_LENGTH} to ${PIN_MAX_LENGTH} digits`);
  }
  return pin;
}

/** scrypt hash in the form `scrypt$<salt hex>$<hash hex>`. */
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(pin, salt, KEY_LEN);
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export async function verifyPinHash(pin: unknown, stored: string | null | undefined): Promise<boolean> {
  if (typeof pin !== "string" || !stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1]!, "hex");
  const expected = Buffer.from(parts[2]!, "hex");
  if (salt.length === 0 || expected.length !== KEY_LEN) return false;
  const actual = await scrypt(pin, salt, KEY_LEN);
  return timingSafeEqual(actual, expected);
}
