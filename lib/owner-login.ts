import { pinMatches } from "./owner-auth";
import { verifyPinHash } from "./owner-pin";
import { loadOwnerPinHash } from "./orders";

/**
 * Check a PIN for login or PIN change. Once the owner has set a PIN in Settings, only that
 * hashed PIN is accepted; OWNER_PIN then remains the session signing secret. A database
 * error is not caught here, so a failed lookup never falls back to the older PIN.
 */
export async function ownerPinAccepts(provided: unknown): Promise<boolean> {
  const stored = await loadOwnerPinHash();
  if (stored) return verifyPinHash(provided, stored);
  return pinMatches(provided);
}
