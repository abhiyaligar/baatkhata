import { describe, expect, it } from "vitest";
import { filterCommandItems, fuzzyScore, type CommandItemBase } from "../lib/command-palette";

const items: CommandItemBase[] = [
  { id: "1", label: "New chat", group: "Actions", keywords: ["create"] },
  { id: "2", label: "Ask about my order", group: "Orders", keywords: ["bill", "status"] },
  { id: "3", label: "Parle-G Biscuits", hint: "PARLE-G", group: "Catalogue", keywords: ["biscuit"] },
  { id: "4", label: "Stock", group: "Desk" },
  { id: "5", label: "Restock Maggi", hint: "MAGGI-1", group: "Restock" },
];

describe("command palette fuzzy search", () => {
  it("scores exact and prefix matches highest", () => {
    expect(fuzzyScore("stock", "Stock")).toBeGreaterThan(fuzzyScore("st", "Restock Maggi"));
    expect(fuzzyScore("new", "New chat")).toBeGreaterThan(0);
  });

  it("matches subsequences across words", () => {
    expect(fuzzyScore("pgb", "Parle-G Biscuits")).toBeGreaterThan(0);
    expect(fuzzyScore("rstk", "Restock Maggi")).toBeGreaterThan(0);
  });

  it("filters and ranks by label, hint, group, and keywords", () => {
    const hit = filterCommandItems(items, "biscuit");
    expect(hit.map((row) => row.id)).toEqual(["3"]);

    const order = filterCommandItems(items, "order");
    expect(order[0]?.id).toBe("2");

    const restock = filterCommandItems(items, "mag");
    expect(restock.some((row) => row.id === "5")).toBe(true);
  });

  it("returns all items for empty query", () => {
    expect(filterCommandItems(items, "   ")).toHaveLength(items.length);
  });

  it("drops non-matches", () => {
    expect(filterCommandItems(items, "zzzz-nope")).toHaveLength(0);
  });
});
