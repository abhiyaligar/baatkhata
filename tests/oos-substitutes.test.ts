import { describe, expect, it } from "vitest";
import { fallbackBody, proseAgrees } from "../lib/agent/reply";
import { suggestOosSubstitutes } from "../lib/agent/substitutes";
import { OWNER_SKU_TOOLS } from "../lib/owner-assistant";

describe("OOS brand substitutes", () => {
  it("suggests in-stock brands from the same substitute_group", () => {
    const map = suggestOosSubstitutes({
      held: [{ productId: "rice-oos", sku: "RICE-1" }],
      catalogue: [
        {
          id: "rice-oos",
          sku: "RICE-1",
          name: "India Gate Classic Rice 1kg",
          substituteGroup: "rice",
          onHand: 0,
        },
        {
          id: "rice-alt",
          sku: "RICE-DAAWAT",
          name: "Daawat Traditional Basmati 1kg",
          substituteGroup: "rice",
          onHand: 10,
        },
        {
          id: "brush-alt",
          sku: "BRUSH-ORALB",
          name: "Oral-B CrissCross Toothbrush",
          substituteGroup: "brush",
          onHand: 15,
        },
      ],
    });
    expect(map.get("rice-oos")).toEqual(["Daawat Traditional Basmati 1kg"]);
  });

  it("names substitutes on hold reply lines", () => {
    const facts = {
      language: "hinglish" as const,
      purpose: "rejected_stock" as const,
      lines: [
        {
          rawPhrase: "chawal",
          sku: "RICE-1",
          name: "India Gate Classic Rice 1kg",
          qty: 1,
          fulfilledQty: 0,
          pricePaise: 6000,
          lineTotalPaise: 0,
          decision: "hold" as const,
          substitutes: ["Daawat Traditional Basmati 1kg"],
        },
      ],
      totalPaise: 0,
    };
    const body = fallbackBody(facts);
    expect(body).toMatch(/stock mein nahi/i);
    expect(body).toContain("Daawat Traditional Basmati 1kg");
    expect(body).toMatch(/uske jagah/i);
    expect(proseAgrees(body, facts).ok).toBe(true);
  });

  it("exposes bulk_set_substitute_groups to Catalogue AI", () => {
    const names = OWNER_SKU_TOOLS.map((tool) => tool.function.name);
    expect(names).toContain("bulk_set_substitute_groups");
    const tool = OWNER_SKU_TOOLS.find((row) => row.function.name === "bulk_set_substitute_groups");
    expect(JSON.stringify(tool?.function.parameters)).toContain("substitute_group");
  });
});
