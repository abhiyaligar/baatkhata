/**
 * In-stock brand alternatives for OOS holds, keyed by products.substitute_group.
 */

export type SubstituteProduct = {
  id: string;
  sku: string;
  name: string;
  substituteGroup: string | null;
  onHand: number;
};

export function normalizeSubstituteGroup(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * For each OOS product id, return up to `limit` in-stock names from the same
 * substitute_group (excluding the OOS SKU itself).
 */
export function suggestOosSubstitutes(input: {
  held: Array<{ productId: string; sku: string | null }>;
  catalogue: SubstituteProduct[];
  limit?: number;
}): Map<string, string[]> {
  const limit = input.limit ?? 3;
  const byId = new Map(input.catalogue.map((row) => [row.id, row]));
  const inStockByGroup = new Map<string, SubstituteProduct[]>();

  for (const row of input.catalogue) {
    const group = normalizeSubstituteGroup(row.substituteGroup);
    if (!group || row.onHand <= 0) continue;
    const list = inStockByGroup.get(group) ?? [];
    list.push(row);
    inStockByGroup.set(group, list);
  }

  for (const list of inStockByGroup.values()) {
    list.sort((a, b) => a.sku.localeCompare(b.sku));
  }

  const out = new Map<string, string[]>();
  for (const held of input.held) {
    const product = byId.get(held.productId);
    const group = normalizeSubstituteGroup(product?.substituteGroup);
    if (!group) continue;
    const names = (inStockByGroup.get(group) ?? [])
      .filter((row) => row.id !== held.productId && row.sku !== held.sku)
      .map((row) => row.name)
      .filter(Boolean)
      .slice(0, limit);
    if (names.length > 0) out.set(held.productId, names);
  }
  return out;
}

export function formatSubstituteHint(names: string[], language: "hi" | "hinglish"): string {
  if (names.length === 0) return "";
  const joined = names.join(language === "hi" ? " / " : " / ");
  if (language === "hi") {
    return ` विकल्प: ${joined} — “उसके जगह …” लिख सकते हैं।`;
  }
  return ` Iske badle ${joined} le sakte ho, bolo "uske jagah …".`;
}
