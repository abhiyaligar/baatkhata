/**
 * Counter quick staples. The shop API lists products by SKU, so with a large catalogue the first eight
 * would be six attas and two waters. Lead instead with one in-stock SKU per everyday staple group:
 * the SKU whose aliases include the group word ("milk" on Amul Taaza), else the first in SKU order.
 * Everything else follows in the incoming order, so no product is dropped.
 */
export const STAPLE_GROUPS = ["milk", "atta", "rice", "dal", "sugar", "tea", "biscuit", "noodles"] as const;

export type StapleCandidate = {
  sku: string;
  aliases?: readonly string[];
  substituteGroup?: string | null;
  onHand: number;
};

export function orderQuickStaples<T extends StapleCandidate>(products: readonly T[]): T[] {
  const inStock = products.filter((product) => product.onHand > 0);
  const picked: T[] = [];
  for (const group of STAPLE_GROUPS) {
    const members = inStock.filter((product) => product.substituteGroup?.trim().toLowerCase() === group);
    const usual = members.find((product) => (product.aliases ?? []).some((alias) => alias.trim().toLowerCase() === group));
    const choice = usual ?? members[0];
    if (choice) picked.push(choice);
  }
  const chosen = new Set(picked);
  return [...picked, ...products.filter((product) => !chosen.has(product))];
}
