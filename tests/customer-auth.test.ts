import { afterEach, describe, expect, it } from "vitest";
import {
  createCustomerSessionToken,
  CUSTOMER_SESSION_MAX_AGE_SEC,
  hashPassword,
  normalizeEmail,
  pathRequiresCustomerAuth,
  validatePassword,
  verifyCustomerSessionToken,
  verifyPassword,
} from "../lib/customer-auth";
import { pathRequiresOwnerAuth } from "../lib/owner-auth";

const PREV = process.env.SESSION_SECRET;

afterEach(() => {
  if (PREV === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = PREV;
});

describe("customer password helpers", () => {
  it("normalizes and validates email and password", () => {
    expect(normalizeEmail("  Ada@Shop.Example ")).toBe("ada@shop.example");
    expect(normalizeEmail("not-an-email")).toBeNull();
    expect(validatePassword("short")).toBeNull();
    expect(validatePassword("long-enough")).toBe("long-enough");
  });

  it("hashes and verifies passwords", () => {
    const stored = hashPassword("correct-horse");
    expect(verifyPassword("correct-horse", stored)).toBe(true);
    expect(verifyPassword("wrong-horse", stored)).toBe(false);
    expect(verifyPassword("correct-horse", "scrypt$bad$hash")).toBe(false);
  });
});

describe("customer session tokens", () => {
  it("rejects tokens when SESSION_SECRET is unset", () => {
    delete process.env.SESSION_SECRET;
    expect(
      createCustomerSessionToken({
        id: "11111111-1111-4111-8111-111111111111",
        shopId: "22222222-2222-4222-8222-222222222222",
        email: "ada@shop.example",
      }),
    ).toBeNull();
  });

  it("issues a session that verifies, and rejects bad or expired tokens", () => {
    process.env.SESSION_SECRET = "unit-test-secret";
    const now = Date.now();
    const token = createCustomerSessionToken(
      {
        id: "11111111-1111-4111-8111-111111111111",
        shopId: "22222222-2222-4222-8222-222222222222",
        email: "ada@shop.example",
      },
      now,
    );
    expect(token).toBeTruthy();
    const session = verifyCustomerSessionToken(token, now);
    expect(session).toMatchObject({
      customerId: "11111111-1111-4111-8111-111111111111",
      shopId: "22222222-2222-4222-8222-222222222222",
      email: "ada@shop.example",
    });
    expect(verifyCustomerSessionToken(`${token}x`, now)).toBeNull();
    expect(verifyCustomerSessionToken(token, now + (CUSTOMER_SESSION_MAX_AGE_SEC + 1) * 1000)).toBeNull();
  });

  it("invalidates sessions after SESSION_SECRET changes", () => {
    process.env.SESSION_SECRET = "secret-a";
    const token = createCustomerSessionToken({
      id: "11111111-1111-4111-8111-111111111111",
      shopId: "22222222-2222-4222-8222-222222222222",
      email: "ada@shop.example",
    });
    process.env.SESSION_SECRET = "secret-b";
    expect(verifyCustomerSessionToken(token)).toBeNull();
  });
});

describe("customer route gate", () => {
  it("requires a session for private counter APIs", () => {
    const empty = new URLSearchParams();
    expect(pathRequiresCustomerAuth("/api/inbound", empty)).toBe(true);
    expect(pathRequiresCustomerAuth("/api/chats", empty)).toBe(true);
    expect(pathRequiresCustomerAuth("/api/chats/abc", empty)).toBe(true);
    expect(pathRequiresCustomerAuth("/api/messages", new URLSearchParams("audience=customer"))).toBe(true);
    expect(
      pathRequiresCustomerAuth(
        "/api/messages",
        new URLSearchParams("audience=customer&order_id=11111111-1111-4111-8111-111111111111"),
      ),
    ).toBe(false);
    expect(pathRequiresCustomerAuth("/api/orders/abc/payment", empty)).toBe(true);
    expect(pathRequiresCustomerAuth("/api/auth/login", empty)).toBe(false);
    expect(pathRequiresCustomerAuth("/api/auth/signup", empty)).toBe(false);
    expect(pathRequiresCustomerAuth("/api/auth/reset-password", empty)).toBe(false);
    expect(pathRequiresCustomerAuth("/api/auth/language", empty)).toBe(true);
    expect(pathRequiresCustomerAuth("/api/shop", empty)).toBe(false);
    expect(pathRequiresCustomerAuth("/api/webhooks/telegram", empty)).toBe(false);
  });

  it("keeps owner desk separate from customer auth", () => {
    const empty = new URLSearchParams();
    expect(pathRequiresOwnerAuth("/owner", empty)).toBe(true);
    expect(pathRequiresCustomerAuth("/owner", empty)).toBe(false);
    expect(pathRequiresOwnerAuth("/api/products", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/owner/language", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/products/ATTA-5", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/activity", empty)).toBe(true);
    expect(pathRequiresOwnerAuth("/api/messages", new URLSearchParams("audience=owner"))).toBe(true);
    expect(pathRequiresCustomerAuth("/api/messages", new URLSearchParams("audience=owner"))).toBe(false);
  });
});
