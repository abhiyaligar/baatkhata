/**
 * Pack sizes read from catalogue names ("Eggs 12 pack", "Atta 5kg", "Maggi 12-pack") and from what a customer
 * says ("dozen ande", "6 wala", "half dozen", "5 kg atta"). A phrase that states a size picks the one sibling
 * of that size, so "ek dozen ande" is one Eggs 12 pack instead of a question.
 */
import type { CatalogProduct, MatchCandidate } from "./match";

/** count = pieces in a pack, weight = grams, volume = millilitres. */
export type PackSize = { kind: "count" | "weight" | "volume"; value: number };

const COUNT_NAME = /(?:^|[^\d.])(\d{1,3})\s*-?\s*(?:pack|packs|pcs|pc|pieces|piece|tray)\b/i;
const TRAY_OF = /\b(?:pack|tray)\s+of\s+(\d{1,3})\b/i;
const WEIGHT = /(?:^|[^\d.])(\d+(?:\.\d+)?)\s*-?\s*(kg|kgs|kilo|kilos|gm|gms|gram|grams|g)\b/i;
const VOLUME = /(?:^|[^\d.])(\d+(?:\.\d+)?)\s*-?\s*(l|ltr|litre|liter|litres|liters|ml)\b/i;

function weightOrVolume(text: string): PackSize | null {
  const weight = text.match(WEIGHT);
  if (weight) {
    const unit = weight[2]!.toLowerCase();
    return { kind: "weight", value: Math.round(Number(weight[1]) * (unit.startsWith("k") ? 1000 : 1)) };
  }
  const volume = text.match(VOLUME);
  if (volume) {
    const unit = volume[2]!.toLowerCase();
    return { kind: "volume", value: Math.round(Number(volume[1]) * (unit === "ml" ? 1 : 1000)) };
  }
  return null;
}

/** The pack size in a product name, or null when the name has none. */
export function packSizeOfName(name: string): PackSize | null {
  const count = name.match(COUNT_NAME) ?? name.match(TRAY_OF);
  if (count) return { kind: "count", value: Number(count[1]) };
  return weightOrVolume(name);
}

const HALF_DOZEN = /\b(?:half|aadha|adha|aadhi|aadhaa)\s+(?:dozen|darjan|darzan|darzen|dzn)\b/i;
const DOZEN = /\b(?:dozen|darjan|darzan|darzen|dzn)\b|दर्जन|ಡಜನ್/i;
const COUNT_PHRASE = /(?:^|[^\d.])(\d{1,3})\s*-?\s*(?:wala|wale|wali|pack|packs|pcs|pc|pieces|piece|tray)\b/i;

/** The pack size a customer's phrase states, or null. A bare number is a count to buy, never a size. */
export function packSizeOfPhrase(phrase: string): PackSize | null {
  const text = phrase.toLowerCase();
  if (HALF_DOZEN.test(text)) return { kind: "count", value: 6 };
  if (DOZEN.test(text)) return { kind: "count", value: 12 };
  const count = text.match(COUNT_PHRASE);
  if (count) return { kind: "count", value: Number(count[1]) };
  return weightOrVolume(text);
}

/**
 * "2 kilo rice" against a 1kg pack is two packs. Only a stated weight or volume that is a whole multiple (2 or
 * more) of the matched product's single pack, with no separate count from the customer (qty 1), changes the
 * quantity. "5 kilo atta" on a 5kg pack, "2 kilo" on a 5kg pack and count phrases stay as they are.
 */
export function qtyFromPhraseWeight(phrase: string, productName: string, qty: number): number {
  if (qty !== 1) return qty;
  const wanted = packSizeOfPhrase(phrase);
  const pack = packSizeOfName(productName);
  if (!wanted || !pack || wanted.kind === "count" || wanted.kind !== pack.kind || pack.value <= 0) return qty;
  if (wanted.value % pack.value !== 0) return qty;
  const multiple = wanted.value / pack.value;
  return multiple >= 2 && multiple <= 100 ? multiple : qty;
}

function same(a: PackSize, b: PackSize): boolean {
  return a.kind === b.kind && a.value === b.value;
}

/**
 * The one sibling (same substitute group as `anchor`) whose pack size equals the phrase's size, or null when the
 * phrase states no size, no sibling or more than one sibling has it. Never crosses substitute groups.
 */
export function pickByPackSize(
  phrase: string,
  anchor: CatalogProduct | null,
  candidates: MatchCandidate[],
): CatalogProduct | null {
  const wanted = packSizeOfPhrase(phrase);
  const group = anchor?.substituteGroup ?? null;
  if (!wanted || !group) return null;
  const pool = new Map<string, CatalogProduct>();
  for (const item of [anchor!, ...candidates.map((row) => row.product)]) {
    if (item.substituteGroup === group) pool.set(item.id, item);
  }
  const hits = [...pool.values()].filter((item) => {
    const size = packSizeOfName(item.name);
    return size != null && same(size, wanted);
  });
  return hits.length === 1 ? hits[0]! : null;
}
