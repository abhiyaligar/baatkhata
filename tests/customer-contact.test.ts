import { describe, expect, it } from "vitest";
import { normalizePhone, phonesMatch, resolveOrderCustomerName, validatePhone } from "../lib/customer-contact";

describe("customer contact helpers", () => {
  it("normalizes phone digits and rejects short values", () => {
    expect(normalizePhone("98765 43210")).toBe("9876543210");
    expect(normalizePhone("+91-98765-43210")).toBe("919876543210");
    expect(normalizePhone("12345")).toBeNull();
    expect(validatePhone("")).toBeNull();
  });

  it("matches phones with or without country code", () => {
    expect(phonesMatch("9876543210", "98765 43210")).toBe(true);
    expect(phonesMatch("9876543210", "+91-98765-43210")).toBe(true);
    expect(phonesMatch("9876543210", "9123456789")).toBe(false);
    expect(phonesMatch("", "9876543210")).toBe(false);
  });

  it("uses the login-session name when the list has no spoken name", () => {
    expect(resolveOrderCustomerName(null, "Demo")).toBe("Demo");
    expect(resolveOrderCustomerName("  ", "Demo")).toBe("Demo");
    expect(resolveOrderCustomerName("chotu", "Demo")).toBe("chotu");
    expect(resolveOrderCustomerName(null, null)).toBeNull();
  });
});
