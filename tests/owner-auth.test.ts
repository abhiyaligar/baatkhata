import { afterEach, describe, expect, it } from "vitest";
import {
  createOwnerSessionToken,
  OWNER_SESSION_MAX_AGE_SEC,
  pathRequiresOwnerAuth,
  pinMatches,
  verifyOwnerSessionToken,
} from "../lib/owner-auth";

const PREV = process.env.OWNER_PIN;

afterEach(() => {
  if (PREV === undefined) delete process.env.OWNER_PIN;
  else process.env.OWNER_PIN = PREV;
});

describe("owner PIN and session", () => {
  it("rejects a PIN when OWNER_PIN is unset", () => {
    delete process.env.OWNER_PIN;
    expect(pinMatches("1234")).toBe(false);
    expect(createOwnerSessionToken()).toBeNull();
  });

  it("accepts only the configured PIN", () => {
    process.env.OWNER_PIN = "2468";
    expect(pinMatches("2468")).toBe(true);
    expect(pinMatches("0000")).toBe(false);
    expect(pinMatches("24680")).toBe(false);
    expect(pinMatches(2468)).toBe(false);
  });

  it("issues a session that verifies, and rejects a bad or expired token", () => {
    process.env.OWNER_PIN = "1357";
    const now = Date.now();
    const token = createOwnerSessionToken(now);
    expect(token).toBeTruthy();
    expect(verifyOwnerSessionToken(token, now)).toBe(true);
    expect(verifyOwnerSessionToken(`${token}x`, now)).toBe(false);
    expect(verifyOwnerSessionToken("v1.1.not-a-sig", now)).toBe(false);
    expect(verifyOwnerSessionToken(token, now + (OWNER_SESSION_MAX_AGE_SEC + 1) * 1000)).toBe(false);
  });

  it("invalidates sessions after the PIN changes", () => {
    process.env.OWNER_PIN = "1111";
    const token = createOwnerSessionToken();
    process.env.OWNER_PIN = "2222";
    expect(verifyOwnerSessionToken(token)).toBe(false);
  });
});

describe("owner route gate", () => {
  it("keeps the counter and judge APIs out of the owner PIN gate", () => {
    const empty = new URLSearchParams();
    expect(pathRequiresOwnerAuth("/", empty)).toBe(false);
    expect(pathRequiresOwnerAuth("/api/health", empty)).toBe(false);
    expect(pathRequiresOwnerAuth("/api/inbound", empty)).toBe(false);
    expect(pathRequiresOwnerAuth("/api/shop", empty)).toBe(false);
    expect(pathRequiresOwnerAuth("/api/orders/abc", empty)).toBe(false);
    expect(pathRequiresOwnerAuth("/api/orders/abc/payment", empty)).toBe(false);
    expect(pathRequiresOwnerAuth("/api/messages", new URLSearchParams("audience=customer"))).toBe(false);
    expect(pathRequiresOwnerAuth("/api/auth/login", empty)).toBe(false);
    expect(pathRequiresOwnerAuth("/api/owner/login", empty)).toBe(false);
    expect(pathRequiresOwnerAuth("/api/owner/logout", empty)).toBe(false);
    expect(pathRequiresOwnerAuth("/api/owner/session", empty)).toBe(false);
  });

  it("marks the owner desk and owner APIs as protected", () => {
    const empty = new URLSearchParams();
    expect(pathRequiresOwnerAuth("/owner", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/reorders", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/reorders/run", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/suppliers", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/ledger", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/activity", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/analytics", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/autonomy", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/channels", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/orders", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/customers", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/products", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/products/BRUSH", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/owner/assistant", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/messages", new URLSearchParams("audience=owner"))).toBe(true);
  });
});
