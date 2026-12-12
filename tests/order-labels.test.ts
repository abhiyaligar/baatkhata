import { describe, expect, it } from "vitest";
import {
  orderStatusLabel,
  parseUpiLink,
  payMethodLabel,
} from "../lib/order-labels";

describe("order labels", () => {
  it("humanizes status and pay method", () => {
    expect(orderStatusLabel("confirming_done")).toBe("Anything else?");
    expect(orderStatusLabel("awaiting_payment_choice")).toBe("Choose payment");
    expect(orderStatusLabel("held_for_counter")).toBe("Cash on delivery (held)");
    expect(orderStatusLabel("upi_draft")).toBe("UPI draft ready");
    expect(payMethodLabel("upi")).toBe("Contactless UPI");
    expect(payMethodLabel("counter")).toBe("Cash on delivery");
    expect(payMethodLabel(null)).toBeNull();
  });

  it("parses UPI draft links", () => {
    const parsed = parseUpiLink("upi://pay?pa=shop@upi&am=12.50&cu=INR&tn=order-1");
    expect(parsed.href).toBe("upi://pay?pa=shop@upi&am=12.50&cu=INR&tn=order-1");
    expect(parsed.vpa).toBe("shop@upi");
    expect(parsed.amount).toBe("12.50");
    expect(parsed.note).toBe("order-1");
  });
});
