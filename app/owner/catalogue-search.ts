export type StockFilter = "all" | "in_stock" | "low" | "out";
export type StockStatus = "in_stock" | "low" | "out";

type Row = Record<string, unknown>;

function norm(value: unknown): string {
  return String(value ?? "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

function aliasList(product: Row): string[] {
  return Array.isArray(product.aliases) ? product.aliases.map((a) => String(a)) : [];
}

/** Stock status for a row. `alertReasons` maps sku to the stock alert reason, so status matches the alerts panel. */
export function stockStatus(product: Row, alertReasons?: ReadonlyMap<string, string>): StockStatus {
  const onHand = Number(product.on_hand ?? 0);
  const reason = alertReasons?.get(String(product.sku ?? ""));
  if (reason === "out_of_stock" || onHand <= 0) return "out";
  if (reason === "low_cover") return "low";
  return "in_stock";
}

export function filterCatalogue(
  products: Row[],
  query: string,
  stockFilter: StockFilter = "all",
  alertReasons?: ReadonlyMap<string, string>,
): Row[] {
  const terms = norm(query).split(" ").filter(Boolean);
  return products.filter((product) => {
    if (stockFilter !== "all" && stockStatus(product, alertReasons) !== (stockFilter as StockStatus)) return false;
    if (terms.length === 0) return true;
    const hay = norm(
      [product.name, product.sku, product.supplier_name, product.unit, product.barcode, product.pack_size, ...aliasList(product)].join(" "),
    );
    return terms.every((term) => hay.includes(term));
  });
}
