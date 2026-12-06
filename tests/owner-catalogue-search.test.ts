import { describe, expect, it } from "vitest";
import { filterCatalogue, stockStatus } from "../app/owner/catalogue-search";

const rows = [
  { sku: "RICE-5", name: "Basmati Rice 5kg", aliases: ["chawal", "चावल"], unit: "bag", supplier_name: "Gupta Traders", on_hand: 12 },
  { sku: "OIL-1", name: "Sunflower Oil", aliases: ["tel"], unit: "ltr", supplier_name: "Shah Oils", on_hand: 0 },
  { sku: "DAL-1", name: "Toor Dal", aliases: [], unit: "kg", supplier_name: "Gupta Traders", on_hand: 3 },
];
const reasons = new Map([["DAL-1", "low_cover"]]);
const skus = (r: Record<string, unknown>[]) => r.map((x) => x.sku);

describe("filterCatalogue", () => {
  it("returns all rows for an empty query", () => {
    expect(filterCatalogue(rows, "  ")).toHaveLength(3);
  });
  it("matches name, sku, alias, vendor, unit", () => {
    expect(skus(filterCatalogue(rows, "basmati"))).toEqual(["RICE-5"]);
    expect(skus(filterCatalogue(rows, "oil-1"))).toEqual(["OIL-1"]);
    expect(skus(filterCatalogue(rows, "TEL"))).toEqual(["OIL-1"]);
    expect(skus(filterCatalogue(rows, "gupta"))).toEqual(["RICE-5", "DAL-1"]);
    expect(skus(filterCatalogue(rows, "ltr"))).toEqual(["OIL-1"]);
  });
  it("matches native script and tolerates extra whitespace", () => {
    expect(skus(filterCatalogue(rows, "चावल"))).toEqual(["RICE-5"]);
    expect(skus(filterCatalogue(rows, "  gupta    dal "))).toEqual(["DAL-1"]);
  });
  it("filters by stock status", () => {
    expect(skus(filterCatalogue(rows, "", "out", reasons))).toEqual(["OIL-1"]);
    expect(skus(filterCatalogue(rows, "", "low", reasons))).toEqual(["DAL-1"]);
    expect(skus(filterCatalogue(rows, "", "in_stock", reasons))).toEqual(["RICE-5"]);
    expect(skus(filterCatalogue(rows, "gupta", "low", reasons))).toEqual(["DAL-1"]);
  });
  it("derives status from on_hand without alerts", () => {
    expect(stockStatus(rows[1]!)).toBe("out");
    expect(stockStatus(rows[0]!)).toBe("in_stock");
  });
});
