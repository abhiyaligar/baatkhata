import { HttpError } from "./http-error";

export type ShopProfileInput = {
  name?: unknown;
  upi_vpa?: unknown;
  hours?: unknown;
  gst_number?: unknown;
};

export type ShopProfile = {
  name: string;
  upiVpa: string;
  hours: string;
  gstNumber: string;
};

const UPI_RE = /^[a-z0-9._-]{2,64}@[a-z][a-z0-9.-]{1,31}$/i;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function text(value: unknown, label: string, max: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new HttpError(400, `${label} must be text`);
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed.length > max) throw new HttpError(400, `${label} must be at most ${max} characters`);
  return trimmed;
}

/** True when the value (after trimming) looks like name@bank. Same rule the server applies on save. */
export function isValidUpiVpa(value: string): boolean {
  return UPI_RE.test(value.replace(/\s+/g, " ").trim());
}

/** Validate the owner-editable shop profile. Hours and GST are optional. */
export function parseShopProfile(input: ShopProfileInput): ShopProfile {
  const name = text(input.name, "name", 80);
  if (!name) throw new HttpError(400, "name is required");
  const upiVpa = text(input.upi_vpa, "upi_vpa", 80);
  if (!UPI_RE.test(upiVpa)) throw new HttpError(400, "upi_vpa must look like name@bank");
  const hours = text(input.hours, "hours", 120);
  const gstNumber = text(input.gst_number, "gst_number", 15).toUpperCase();
  if (gstNumber && !GSTIN_RE.test(gstNumber)) throw new HttpError(400, "gst_number must be a 15 character GSTIN");
  return { name, upiVpa, hours, gstNumber };
}

/** The VPA the seed and the first migration shipped with. It is not a real account, so it counts as unset. */
export const PLACEHOLDER_UPI_VPA = "shop@upi";

/** True when the shop has no UPI ID or still has the default placeholder. UPI drafts then cannot pay the owner. */
export function upiVpaNeedsSetup(vpa: string | null | undefined): boolean {
  const value = (vpa ?? "").trim().toLowerCase();
  return value === "" || value === PLACEHOLDER_UPI_VPA;
}

export const UPI_SETUP_WARNING = "Shop UPI ID is not set. UPI drafts still go out, but payments cannot reach you until you set it on the Channels tab.";
