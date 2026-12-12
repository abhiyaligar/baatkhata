/**
 * Owner AI counter purchases. record_counter_purchase only proposes a plan; the purchase is saved after the owner's
 * Confirm (confirm_pending_action), like add_vendor_bill. Saving raises stock, sets each item's cost to the unit cost
 * (latest cost replaces the old one), and either adds to what the shop owes the vendor (credit) or records a bill plus
 * a payment (cash or upi). See lib/owner-counter-purchase.ts. Owner-only: the name is listed in lib/counter-guardrails.ts.
 */
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import { formatPaiseDisplay } from "./analytics";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { cleanSupplierName, createCounterPurchase, parseQty, MAX_PURCHASE_LINES, type PurchasePayment } from "./owner-counter-purchase";
import { planFromSteps, type OpsToolResult, type PendingOwnerStep } from "./owner-assistant-ops";
import { matchByName } from "./owner-assistant-reports";
import { skuNamedByOwner } from "./owner-product-ref";
import { MAX_ENTRY_PAISE } from "./udhaar";
import { rupeesToPaise as parseRupeesToPaise } from "./udhaar-input";
import { getBalance } from "./vendor-payables";

export const COUNTER_PURCHASE_TOOL_NAMES: readonly string[] = ["record_counter_purchase"];

export const OWNER_COUNTER_PURCHASE_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "record_counter_purchase",
      description:
        "Record stock the owner bought at the counter from a supplier ('Sharma se 10 atta 230 mein liya, udhaar', 'bought 5 kg sugar at 42 per kg, paid UPI'). Pass vendor (supplier name), items [{ product (name or SKU), qty, and EITHER unit_cost_rupees OR total_rupees }] and payment (cash, upi or credit; ask if the owner did not say). A price said as 'X mein' or 'for X' or 'total X' is the LINE TOTAL for that quantity: pass it as total_rupees and never guess a unit cost; a price said 'per kg' or 'each' is unit_cost_rupees. If it is unclear whether a price is a total or per unit, ask. Stock goes up, each item's cost becomes the new unit cost, and credit adds to what the shop owes the vendor. add_to_vendor_list (default true) saves a supplier that is not in the vendor list yet; credit needs a supplier in the list. Not for selling or for paying a vendor's existing bill (that is record_vendor_payment). Needs the owner's Confirm before anything is written.",
      parameters: {
        type: "object",
        properties: {
          vendor: { type: "string", description: "Supplier name" },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                product: { type: "string", description: "Catalogue product name or SKU code" },
                qty: { type: "number" },
                unit_cost_rupees: { type: "number", description: "Cost per unit in rupees" },
                total_rupees: { type: "number", description: "Total for this line in rupees ('230 mein')" },
              },
              required: ["product", "qty"],
              additionalProperties: false,
            },
          },
          payment: { type: "string", enum: ["cash", "upi", "credit"] },
          add_to_vendor_list: { type: "boolean", description: "Save a new supplier to the vendor list. Default true." },
        },
        required: ["vendor", "items", "payment"],
        additionalProperties: false,
      },
    },
  },
];

export const COUNTER_PURCHASE_SYSTEM_ADDON = `Counter purchases (stock bought at the counter: "liya", "kharida", "bought", "purchase", "kharidi", ಖರೀದಿ, खरीदा): record_counter_purchase only proposes a plan, nothing is written until the owner confirms. Pass each item with qty and either unit_cost_rupees (per unit) or total_rupees (the price for the whole quantity). A phrase like "10 atta 230 mein" means 230 for all 10, so use total_rupees; the confirm text shows the unit cost it works out to. Ask if you cannot tell total from per unit, and ask cash, UPI or credit if not said. Credit adds to what the shop owes that vendor. This is not a vendor payment (record_vendor_payment) and not a counter expense (add_expense). Quote amounts from summary_sentence only.`;

type ReadResult = { ok: boolean; content: string; summary: string };

function fail(error: string): OpsToolResult {
  return { ok: false, content: JSON.stringify({ error, summary_sentence: error }), summary: error };
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function rupeesToPaise(raw: unknown): number | null {
  try {
    return parseRupeesToPaise(raw);
  } catch {
    return null;
  }
}

type ProductRow = { sku: string; name: string };

/** The one active product a reference names: a SKU the owner typed, an exact SKU, then name or alias. Null result carries the message. */
export async function pickProduct(shopId: string, rawRef: unknown, ownerText: string): Promise<{ product: ProductRow } | { error: string }> {
  const ref = typeof rawRef === "string" ? rawRef.trim() : "";
  if (!ref) return { error: "Each item needs a product name or SKU." };
  const typed = await skuNamedByOwner(shopId, ownerText, ref);
  const exact = await getPool().query(
    `SELECT sku, name FROM products WHERE shop_id = $1 AND active = true AND upper(sku) = upper($2) LIMIT 1`,
    [shopId, typed ?? ref],
  );
  if (exact.rows[0]) return { product: { sku: String(exact.rows[0].sku), name: String(exact.rows[0].name) } };
  const like = `%${ref.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await getPool().query(
    `SELECT sku, name FROM products
     WHERE shop_id = $1 AND active = true
       AND (name ILIKE $2 OR sku ILIKE $2 OR EXISTS (SELECT 1 FROM unnest(coalesce(aliases, '{}'::text[])) AS a(alias) WHERE a.alias ILIKE $2))
     ORDER BY sku LIMIT 6`,
    [shopId, like],
  );
  if (rows.rows.length === 0) return { error: `No product matched "${ref}". Ask the owner which catalogue item they mean.` };
  if (rows.rows.length > 1) {
    const names = rows.rows.map((row) => `${String(row.name)} (${String(row.sku)})`).join(", ");
    return { error: `Several products match "${ref}": ${names}. Ask the owner which one.` };
  }
  return { product: { sku: String(rows.rows[0]!.sku), name: String(rows.rows[0]!.name) } };
}

async function pickVendor(shopId: string, name: string): Promise<{ id: string; name: string } | { ambiguous: string[] } | null> {
  const rows = await getPool().query(`SELECT id, name FROM suppliers WHERE shop_id = $1 ORDER BY name ASC LIMIT 5000`, [shopId]);
  const items = rows.rows.map((row) => ({ id: String(row.id), name: String(row.name) }));
  const match = matchByName(name, items);
  if (match.kind === "none") return null;
  if (match.kind === "one") return match.item;
  return { ambiguous: match.items.map((item) => item.name) };
}

/** Proposes the purchase. Nothing is written. */
export async function recordCounterPurchaseTool(shopId: string, args: Record<string, unknown>, ownerText = ""): Promise<OpsToolResult> {
  const typedName = cleanSupplierNameSafe(args.vendor ?? args.supplier);
  if (!typedName) return fail("Ask the owner which supplier this was bought from.");
  const paymentRaw = typeof args.payment === "string" ? args.payment.trim().toLowerCase() : "";
  if (paymentRaw !== "cash" && paymentRaw !== "upi" && paymentRaw !== "credit") return fail("Ask the owner whether it was paid now by cash or UPI, or bought on credit.");
  const payment = paymentRaw as PurchasePayment;
  if (!Array.isArray(args.items) || args.items.length === 0) return fail("Pass at least one item with its quantity and cost.");
  if (args.items.length > MAX_PURCHASE_LINES) return fail(`A purchase can have at most ${MAX_PURCHASE_LINES} items.`);

  const items: Array<{ sku: string; name: string; qty: number; unit_cost_paise: number; line_total_paise: number }> = [];
  for (const [index, raw] of args.items.entries()) {
    const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const label = `Item ${index + 1}`;
    const qty = parseQty(row.qty);
    if (qty == null) return fail(`${label}: give a quantity above zero, with at most three decimals.`);
    const hasUnit = row.unit_cost_rupees != null && row.unit_cost_rupees !== "";
    const hasTotal = row.total_rupees != null && row.total_rupees !== "";
    if (hasUnit === hasTotal) return fail(`${label}: give either the cost per unit or the total for the line. Ask the owner if it is unclear which one they said.`);
    let unit: number;
    let lineTotal: number;
    if (hasUnit) {
      const cost = rupeesToPaise(row.unit_cost_rupees);
      if (cost == null) return fail(`${label}: give the unit cost in rupees, above zero, with at most two decimals.`);
      unit = cost;
      lineTotal = Math.round(qty * cost);
    } else {
      const total = rupeesToPaise(row.total_rupees);
      if (total == null) return fail(`${label}: give the line total in rupees, above zero, with at most two decimals.`);
      lineTotal = total;
      unit = Math.round(total / qty);
    }
    if (lineTotal > MAX_ENTRY_PAISE) return fail(`${label}: that amount is too large.`);
    const picked = await pickProduct(shopId, row.product ?? row.sku ?? row.name, ownerText);
    if ("error" in picked) return fail(picked.error);
    items.push({ sku: picked.product.sku, name: picked.product.name, qty, unit_cost_paise: unit, line_total_paise: lineTotal });
  }
  const total = items.reduce((sum, item) => sum + item.line_total_paise, 0);
  if (total > MAX_ENTRY_PAISE) return fail("That purchase total is too large.");

  const found = await pickVendor(shopId, typedName);
  if (found && "ambiguous" in found) return fail(`Several vendors match "${typedName}": ${found.ambiguous.join(", ")}. Ask the owner which one.`);
  const addToList = args.add_to_vendor_list !== false;
  if (!found && payment === "credit" && !addToList) return fail("Credit needs a supplier from the vendor list. Ask the owner whether to add this supplier to the list, or pay now.");

  const vendorName = found ? found.name : typedName;
  const lineText = items.map((item) => `${item.qty} x ${item.name} at ${formatPaiseDisplay(item.unit_cost_paise)} each (${formatPaiseDisplay(item.line_total_paise)})`).join(", ");
  const supplierNote = found ? "" : addToList ? `; ${vendorName} is not in the vendor list and will be added` : `; ${vendorName} is not in the vendor list and is kept by name only`;
  let dues = "";
  if (found) {
    const balance = (await getBalance(shopId, found.id)).balance_paise;
    dues = payment === "credit" ? `. The shop owes them ${formatPaiseDisplay(balance)} now and ${formatPaiseDisplay(balance + total)} after` : `. The shop's dues to them stay at ${formatPaiseDisplay(balance)}`;
  } else if (payment === "credit") {
    dues = `. The shop will owe them ${formatPaiseDisplay(total)}`;
  }
  const how = payment === "credit" ? "on credit" : `paid now by ${payment}`;
  const summary = `Record a counter purchase from ${vendorName}: ${lineText}, total ${formatPaiseDisplay(total)}, ${how}${supplierNote}${dues}. Stock goes up and each item's cost becomes the unit cost shown`;
  const pending = planFromSteps(
    [
      {
        tool: "record_counter_purchase",
        summary,
        args: {
          vendor_id: found ? found.id : null,
          supplier_name: vendorName,
          add_to_vendor_list: found ? false : addToList,
          payment,
          items,
          total_paise: total,
        },
      },
    ],
    summary,
  );
  return {
    ok: true,
    content: JSON.stringify({ needs_confirmation: true, plan: pending, summary_sentence: `${summary}. Waiting for your Confirm.` }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
  };
}

function cleanSupplierNameSafe(value: unknown): string {
  try {
    return cleanSupplierName(value);
  } catch {
    return "";
  }
}

/** Run the counter purchase tool; null when the name is not it. */
export async function tryRunCounterPurchaseTool(shopId: string, call: ChatToolCall, ownerText = ""): Promise<OpsToolResult | ReadResult | null> {
  if (!COUNTER_PURCHASE_TOOL_NAMES.includes(call.function.name)) return null;
  return recordCounterPurchaseTool(shopId, parseArgs(call.function.arguments), ownerText);
}

function bad(message: string): OpsToolResult {
  return { ok: false, content: JSON.stringify({ error: message }), summary: message };
}

/** Confirmed step: saves the purchase. */
export async function runCounterPurchaseStep(shopId: string, step: PendingOwnerStep): Promise<OpsToolResult> {
  const payment = step.args.payment;
  const items = Array.isArray(step.args.items) ? step.args.items : [];
  const name = typeof step.args.supplier_name === "string" ? step.args.supplier_name : "";
  if ((payment !== "cash" && payment !== "upi" && payment !== "credit") || items.length === 0 || !name) return bad("Invalid counter purchase plan");
  try {
    const lines = items.map((raw) => {
      const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
      return {
        sku: String(row.sku ?? ""),
        qty: Number(row.qty),
        unitCostPaise: Number(row.unit_cost_paise),
        lineTotalPaise: row.line_total_paise == null ? null : Number(row.line_total_paise),
      };
    });
    const saved = await createCounterPurchase(shopId, {
      vendorId: typeof step.args.vendor_id === "string" ? step.args.vendor_id : null,
      supplierName: name,
      addToVendorList: step.args.add_to_vendor_list === true,
      payment,
      lines,
      createdBy: step.args.source === "telegram" ? "telegram" : "ai",
    });
    const how = payment === "credit" ? "on credit" : `paid by ${payment}`;
    let line = `Recorded a ${formatPaiseDisplay(saved.total_paise)} counter purchase from ${saved.supplier_name} (${how}). Stock and item costs are updated`;
    if (payment === "credit" && saved.vendor_balance_paise != null) line += `. The shop now owes them ${formatPaiseDisplay(saved.vendor_balance_paise)}`;
    if (saved.vendor_created) line += `. ${saved.supplier_name} was added to the vendor list`;
    return { ok: true, content: JSON.stringify({ purchase_id: saved.id, summary_sentence: `${line}.` }), summary: line, activity_line: line };
  } catch (err) {
    return bad(err instanceof HttpError || err instanceof Error ? err.message : "Nothing was recorded");
  }
}
