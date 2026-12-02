import { describe, expect, it } from "vitest";
import { decideStock } from "../../lib/rules/stock";

describe("decideStock", () => {
  it("accepts a full stock line and fulfills the requested qty", () => {
    const onHand = 12;
    const qty = 5;

    expect(decideStock(onHand, qty)).toEqual({
      decision: "accept",
      fulfilledQty: 5,
    });
    expect(onHand).toBe(12);
    expect(qty).toBe(5);
  });

  it("accepts when on hand equals the requested qty", () => {
    expect(decideStock(4, 4)).toEqual({
      decision: "accept",
      fulfilledQty: 4,
    });
  });

  it("part-fills a short stock line with the quantity on hand", () => {
    const onHand = 3;
    const qty = 8;

    expect(decideStock(onHand, qty)).toEqual({
      decision: "part_fill",
      fulfilledQty: 3,
    });
    expect(onHand).toBe(3);
    expect(qty).toBe(8);
  });

  it("holds a line when stock is zero", () => {
    expect(decideStock(0, 6)).toEqual({
      decision: "hold",
      fulfilledQty: 0,
    });
  });

  it("returns a fresh decision object on each call", () => {
    const first = decideStock(9, 2);
    const second = decideStock(9, 2);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
  });
});
