import { describe, expect, it } from "vitest";
import { hashPin, validateNewPin, verifyPinHash } from "../lib/owner-pin";
import { parseShopProfile } from "../lib/shop-profile";
import { pathRequiresOwnerAuth } from "../lib/owner-auth";

describe("owner PIN hashing", () => {
  it("verifies the right PIN and rejects others, without storing the PIN", async () => {
    const hash = await hashPin("482913");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(hash).not.toContain("482913");
    expect(await verifyPinHash("482913", hash)).toBe(true);
    expect(await verifyPinHash("482914", hash)).toBe(false);
    expect(await verifyPinHash(undefined, hash)).toBe(false);
    expect(await verifyPinHash("482913", null)).toBe(false);
    expect(await verifyPinHash("482913", "garbage")).toBe(false);
  });

  it("salts each hash", async () => {
    expect(await hashPin("1234")).not.toBe(await hashPin("1234"));
  });

  it("only accepts 4 to 12 digit new PINs", () => {
    expect(validateNewPin("1234")).toBe("1234");
    for (const bad of ["123", "1234567890123", "12a4", "", 1234, null]) {
      expect(() => validateNewPin(bad)).toThrow();
    }
  });
});

describe("parseShopProfile", () => {
  it("accepts a full profile and normalises GST case", () => {
    expect(
      parseShopProfile({ name: " Sharma  Store ", upi_vpa: "sharma@okbank", hours: "8 to 9", gst_number: "29abcde1234f1z5" }),
    ).toEqual({ name: "Sharma Store", upiVpa: "sharma@okbank", hours: "8 to 9", gstNumber: "29ABCDE1234F1Z5" });
  });

  it("treats hours and GST as optional", () => {
    expect(parseShopProfile({ name: "A", upi_vpa: "ab@upi" })).toMatchObject({ hours: "", gstNumber: "" });
  });

  it("rejects missing name, bad UPI ID and bad GSTIN", () => {
    expect(() => parseShopProfile({ name: "", upi_vpa: "ab@upi" })).toThrow();
    expect(() => parseShopProfile({ name: "A", upi_vpa: "nope" })).toThrow();
    expect(() => parseShopProfile({ name: "A", upi_vpa: "ab@upi", gst_number: "123" })).toThrow();
  });
});

describe("PIN change route auth", () => {
  it("requires an owner session", () => {
    expect(pathRequiresOwnerAuth("/api/owner/pin", new URLSearchParams())).toBe(true);
  });
});
