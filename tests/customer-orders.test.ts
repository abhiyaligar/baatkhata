import { describe, expect, it } from "vitest";
import {
  buildReorderText,
  fulfillmentEditable,
  orderProgress,
  parseDeliveryNote,
  parseFulfillment,
} from "../lib/customer-orders";

describe("buildReorderText", () => {
  it("turns last-order lines into parser text", () => {
    expect(
      buildReorderText([
        { name: "Maggi 70g", qty: 2 },
        { name: " Tata Salt 1kg ", qty: 1 },
        { name: "Milk", qty: 0.5 },
      ]),
    ).toBe("2 Maggi 70g, 1 Tata Salt 1kg, 0.5 Milk");
  });

  it("drops lines without a name or a positive quantity", () => {
    expect(buildReorderText([{ name: null, qty: 2 }, { name: "Rice", qty: 0 }, { name: "Dal", qty: Number.NaN }])).toBe("");
  });
});

describe("fulfillment", () => {
  it("accepts pickup and delivery only", () => {
    expect(parseFulfillment("pickup")).toBe("pickup");
    expect(parseFulfillment("delivery")).toBe("delivery");
    expect(() => parseFulfillment("courier")).toThrow();
  });

  it("requires an address for delivery and ignores it for pickup", () => {
    expect(parseDeliveryNote("pickup", "anything")).toBeNull();
    expect(parseDeliveryNote("delivery", "  12  MG Road ")).toBe("12 MG Road");
    expect(() => parseDeliveryNote("delivery", "  ")).toThrow();
    expect(() => parseDeliveryNote("delivery", "x".repeat(201))).toThrow();
  });

  it("allows changes only before the order is closed", () => {
    expect(fulfillmentEditable("held_for_counter")).toBe(true);
    expect(fulfillmentEditable("paid")).toBe(false);
    expect(fulfillmentEditable("cancelled")).toBe(false);
  });
});

describe("orderProgress", () => {
  it("marks earlier steps done and the current step", () => {
    const steps = orderProgress("confirmed");
    expect(steps.map((s) => s.state)).toEqual(["done", "done", "current", "todo"]);
  });

  it("shows a single end state for cancelled and rejected orders", () => {
    expect(orderProgress("cancelled")).toEqual([{ id: "cancelled", label: "Cancelled", state: "current" }]);
    expect(orderProgress("rejected")).toHaveLength(1);
  });

  it("starts at placed while choosing payment", () => {
    expect(orderProgress("awaiting_payment_choice")[0].state).toBe("current");
  });
});
