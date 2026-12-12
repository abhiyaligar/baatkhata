/**
 * Owner AI counter sales. create_counter_order only proposes a sale; the order is saved after the owner's Confirm
 * (confirm_pending_action), like record_counter_purchase. Saving calls createOwnerCounterSale in lib/owner-counter-sale.ts,
 * the same function the Sell at counter dialog uses, so stock, sales_daily, the udhaar ledger and the welcome email
 * behave the same. Owner-only: the name is listed in lib/counter-guardrails.ts.
 */
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import { formatPaiseDisplay } from "./analytics";
import { normalizeEmail } from "./customer-auth";
import { isReachableEmail } from "./customer-contact";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { pickProduct } from "./owner-assistant-counter-purchase";
import { planFromSteps, type OpsToolResult, type PendingOwnerStep } from "./owner-assistant-ops";
import { ambiguousCustomerResult, findUdhaarCustomer } from "./owner-assistant-reports";
import { MAX_COUNTER_LINES, createOwnerCounterSale, parseCounterSaleBody, toE164, type CounterPayment } from "./owner-counter-sale";
import { PHONE_KEY_SQL, maskPhone, phoneKey } from "./phone-key";
import { MAX_ENTRY_PAISE } from "./udhaar";
import { rupeesToPaise as parseRupeesToPaise } from "./udhaar-input";

export const COUNTER_ORDER_TOOL_NAMES: readonly string[] = ["create_counter_order"];

const PAYMENT_ARGS = ["paid_cash", "paid_upi", "cash_on_delivery", "udhaar"] as const;
type PaymentArg = (typeof PAYMENT_ARGS)[number];
const PAYMENT_MAP: Record<PaymentArg, CounterPayment> = { paid_cash: "cash", paid_upi: "upi", cash_on_delivery: "cod", udhaar: "udhaar" };
const PAYMENT_LABEL: Record<CounterPayment, string> = { cash: "Paid in cash", upi: "Paid by UPI", cod: "Cash on delivery", udhaar: "On udhaar" };

export const OWNER_COUNTER_ORDER_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "create_counter_order",
      description:
        "Ring up a sale the owner made at the counter, the same as the Sell at counter button ('Ravi ko 2 Parle-G aur 1 atta becha, cash diya', 'sold 3 milk to Sita 98xxxxxx10 on udhaar'). Pass customer_name, phone (optional when the customer is already saved under that name), email (optional; a new customer with an email gets a welcome email), items [{ product (name or SKU), qty, unit_price_rupees (optional, only when the owner names a price different from the catalogue price) }] and payment: paid_cash ('cash diya', 'paid'), paid_upi ('UPI'), cash_on_delivery ('COD', 'baad mein dega') or udhaar ('udhaar', 'khate mein'). If the owner did not say how the customer pays, ask one short question; never guess. A new customer needs a name and a phone number; ask for what is missing. Stock goes down when saved and the tool says if stock is short. Not for stock the shop bought (record_counter_purchase) or for adding udhaar without a sale (add_udhaar). Needs the owner's Confirm before anything is written.",
      parameters: {
        type: "object",
        properties: {
          customer_name: { type: "string", description: "Customer name" },
          phone: { type: "string", description: "Customer phone, 10 digits or with country code" },
          email: { type: "string", description: "Customer email, optional" },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                product: { type: "string", description: "Catalogue product name or SKU code" },
                qty: { type: "number" },
                unit_price_rupees: { type: "number", description: "Selling price per unit in rupees, only to override the catalogue price" },
              },
              required: ["product", "qty"],
              additionalProperties: false,
            },
          },
          payment: { type: "string", enum: [...PAYMENT_ARGS] },
        },
        required: ["items", "payment"],
        additionalProperties: false,
      },
    },
  },
];

export const COUNTER_ORDER_SYSTEM_ADDON = `Counter sales (the owner sold something at the shop: "becha", "bika", "diya", "sold", "ko ... de diya", ಮಾರಿದೆ, बेचा): create_counter_order only proposes the sale, nothing is written until the owner confirms. It needs a payment method: paid_cash ("cash diya", "paid"), paid_upi ("UPI"), cash_on_delivery ("COD", "baad mein dega") or udhaar ("udhaar", "khate mein"). If the owner did not say, ask one short question and do not guess. A new customer needs a name and a phone number, so ask for what is missing. Pass items with qty; add unit_price_rupees only when the owner names a price. If the tool says stock is short or several products or customers match, tell the owner and ask. This is not a purchase from a supplier (record_counter_purchase). Quote amounts from summary_sentence only.`;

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

function qtyOf(raw: unknown): number | null {
  const qty = Number(raw);
  if (!Number.isFinite(qty) || qty <= 0 || qty > 100000 || Math.round(qty * 1000) / 1000 !== qty) return null;
  return qty;
}

function trimNum(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

type Customer = { name: string; phone: string; existing: boolean };

/** Who the sale is for. A message result means the owner must answer something first. */
async function resolveCustomer(shopId: string, args: Record<string, unknown>): Promise<{ customer: Customer; email: string | null } | { result: OpsToolResult }> {
  const typedName = typeof args.customer_name === "string" ? args.customer_name.trim().replace(/\s+/g, " ") : "";
  const rawPhone = typeof args.phone === "string" ? args.phone.trim() : "";
  const rawEmail = typeof args.email === "string" ? args.email.trim() : "";
  let email: string | null = null;
  if (rawEmail) {
    email = normalizeEmail(rawEmail);
    if (!email || !isReachableEmail(email)) return { result: { ...fail("That email address is not valid. Ask the owner for a valid email or to skip it.") } };
  }
  if (!typedName && !rawPhone) {
    return { result: fail("Ask the owner who the customer is: a name and a phone number. A counter sale is saved under a customer.") };
  }
  if (rawPhone) {
    const phone = toE164(rawPhone);
    if (!phone) return { result: fail("That phone number is not valid. Ask the owner for 10 digits, or the number with country code.") };
    const hit = await getPool().query(
      `SELECT name FROM customers WHERE shop_id = $1 AND merged_into IS NULL AND phone IS NOT NULL AND ${PHONE_KEY_SQL} = $2
       ORDER BY archived_at IS NOT NULL, created_at, id LIMIT 1`,
      [shopId, phoneKey(phone)],
    );
    if (hit.rows[0]) return { customer: { name: String(hit.rows[0].name), phone, existing: true }, email };
    if (!typedName) return { result: fail("This phone number is not saved yet. Ask the owner for the customer's name.") };
    return { customer: { name: typedName, phone, existing: false }, email };
  }
  const found = await findUdhaarCustomer(shopId, { name: typedName });
  if (found.kind === "ambiguous") {
    const asked = ambiguousCustomerResult(typedName, found.customers);
    return { result: { ok: true, content: asked.content, summary: asked.summary } };
  }
  if (found.kind === "one") {
    const phone = found.customer.phone ? toE164(found.customer.phone) : null;
    if (!phone) return { result: fail(`${found.customer.name} has no phone number saved. Ask the owner for the phone number to ring up this sale.`) };
    return { customer: { name: found.customer.name, phone, existing: true }, email };
  }
  return { result: fail(`No saved customer matches "${typedName}". Ask the owner for their phone number, so a new customer can be added.`) };
}

/** Proposes the sale. Nothing is written. */
export async function createCounterOrderTool(shopId: string, args: Record<string, unknown>, ownerText = ""): Promise<OpsToolResult> {
  const paymentRaw = typeof args.payment === "string" ? args.payment.trim().toLowerCase() : "";
  if (!(PAYMENT_ARGS as readonly string[]).includes(paymentRaw)) {
    return fail("Ask the owner one short question: did the customer pay cash, pay by UPI, take it as cash on delivery, or is it udhaar?");
  }
  const payment = PAYMENT_MAP[paymentRaw as PaymentArg];
  if (!Array.isArray(args.items) || args.items.length === 0) return fail("Pass at least one item with its quantity.");
  if (args.items.length > MAX_COUNTER_LINES) return fail(`A sale can have at most ${MAX_COUNTER_LINES} items.`);

  const wanted: Array<{ sku: string; qty: number; priceOverride: number | null }> = [];
  for (const [index, raw] of args.items.entries()) {
    const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const label = `Item ${index + 1}`;
    const qty = qtyOf(row.qty);
    if (qty == null) return fail(`${label}: give a quantity above zero, with at most three decimals.`);
    let priceOverride: number | null = null;
    if (row.unit_price_rupees != null && row.unit_price_rupees !== "") {
      try {
        priceOverride = parseRupeesToPaise(row.unit_price_rupees);
      } catch {
        priceOverride = null;
      }
      if (priceOverride == null) return fail(`${label}: give the price in rupees, above zero, with at most two decimals.`);
    }
    // A SKU code typed in the message decides a single-item sale. With several items the code cannot tell which line it belongs to.
    const picked = await pickProduct(shopId, row.product ?? row.sku ?? row.name, args.items.length === 1 ? ownerText : "");
    if ("error" in picked) return fail(picked.error);
    wanted.push({ sku: picked.product.sku, qty, priceOverride });
  }

  const who = await resolveCustomer(shopId, args);
  if ("result" in who) return who.result;

  // One line per SKU, so stock is checked against the total asked for.
  const merged = new Map<string, { qty: number; priceOverride: number | null }>();
  for (const line of wanted) {
    const prior = merged.get(line.sku);
    if (prior && prior.priceOverride !== line.priceOverride) return fail(`${line.sku} is listed twice with different prices. Ask the owner for one price.`);
    merged.set(line.sku, { qty: Math.round(((prior?.qty ?? 0) + line.qty) * 1000) / 1000, priceOverride: line.priceOverride });
  }
  const rows = await getPool().query(
    `SELECT sku, name, price_paise, on_hand::float AS on_hand FROM products WHERE shop_id = $1 AND active = true AND sku = ANY($2::text[])`,
    [shopId, [...merged.keys()]],
  );
  const bySku = new Map(rows.rows.map((row) => [String(row.sku), row]));
  const lines: Array<{ sku: string; name: string; qty: number; unit_price_paise: number; line_total_paise: number; price_override: boolean }> = [];
  for (const [sku, want] of merged) {
    const product = bySku.get(sku);
    if (!product) return fail(`${sku} is not in the catalogue.`);
    const onHand = Number(product.on_hand);
    if (onHand < want.qty) {
      return fail(`Not enough stock for ${String(product.name)}: ${trimNum(want.qty)} asked, ${trimNum(Math.max(0, onHand))} in stock. Tell the owner and ask what to do. Nothing was saved.`);
    }
    const unit = want.priceOverride ?? Math.round(Number(product.price_paise));
    lines.push({ sku, name: String(product.name), qty: want.qty, unit_price_paise: unit, line_total_paise: Math.round(want.qty * unit), price_override: want.priceOverride != null });
  }
  const total = lines.reduce((sum, line) => sum + line.line_total_paise, 0);
  if (total > MAX_ENTRY_PAISE) return fail("That sale total is too large.");
  if (payment === "udhaar" && total <= 0) return fail("A sale with no amount cannot go on udhaar.");

  const { customer, email } = who;
  let emailNote = "";
  let isNew = !customer.existing;
  if (isNew && email) {
    const byEmail = await getPool().query(`SELECT 1 FROM customers WHERE shop_id = $1 AND merged_into IS NULL AND lower(email) = $2 LIMIT 1`, [shopId, email]);
    if (byEmail.rows[0]) isNew = false;
  }
  if (isNew) emailNote = email ? `. ${customer.name} is a new customer and a welcome email goes to ${email}` : `. ${customer.name} is a new customer`;
  else if (email) emailNote = `. ${customer.name} is already a customer, so the email is not saved and no welcome email is sent`;
  const lineText = lines.map((line) => `${trimNum(line.qty)} × ${line.name} ${formatPaiseDisplay(line.unit_price_paise)}`).join(", ");
  const summary = `Sell to ${customer.name} (${maskPhone(customer.phone)}): ${lineText} · total ${formatPaiseDisplay(total)} · ${PAYMENT_LABEL[payment]}${emailNote}`;
  const pending = planFromSteps(
    [
      {
        tool: "create_counter_order",
        summary,
        args: {
          customer_name: customer.name,
          phone: customer.phone,
          email,
          payment,
          lines: lines.map((line) => ({ sku: line.sku, name: line.name, qty: line.qty, unit_price_paise: line.price_override ? line.unit_price_paise : null })),
          total_paise: total,
        },
      },
    ],
    summary,
  );
  return {
    ok: true,
    content: JSON.stringify({ needs_confirmation: true, plan: pending, summary_sentence: `${summary}. Stock goes down when you confirm. Waiting for your Confirm.` }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
  };
}

/** Run the counter sale tool; null when the name is not it. */
export async function tryRunCounterOrderTool(shopId: string, call: ChatToolCall, ownerText = ""): Promise<OpsToolResult | ReadResult | null> {
  if (!COUNTER_ORDER_TOOL_NAMES.includes(call.function.name)) return null;
  return createCounterOrderTool(shopId, parseArgs(call.function.arguments), ownerText);
}

function bad(message: string): OpsToolResult {
  return { ok: false, content: JSON.stringify({ error: message, summary_sentence: message }), summary: message };
}

/** Confirmed step: saves the sale through the same function as the Sell at counter dialog, which re-checks stock. */
export async function runCounterOrderStep(shopId: string, step: PendingOwnerStep): Promise<OpsToolResult> {
  const rawLines = Array.isArray(step.args.lines) ? step.args.lines : [];
  try {
    const input = parseCounterSaleBody({
      customer_name: step.args.customer_name,
      phone: step.args.phone,
      email: step.args.email ?? undefined,
      payment: step.args.payment,
      lines: rawLines.map((raw) => {
        const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
        return { sku: row.sku, qty: row.qty, unit_price_paise: row.unit_price_paise ?? undefined };
      }),
    });
    const saved = await createOwnerCounterSale(shopId, input);
    let line = `Recorded the counter sale of ${formatPaiseDisplay(saved.total_paise)} to ${input.customerName} (${saved.customer_phone_masked}). ${PAYMENT_LABEL[input.payment]}. Stock is updated`;
    if (saved.customer_created) line += `. ${input.customerName} was added as a new customer`;
    if (saved.welcome_email === "sent") line += ". A welcome email was sent";
    if (saved.email_ignored) line += ". The email was not saved because this customer already exists";
    return { ok: true, content: JSON.stringify({ order_id: saved.id, status: saved.status, summary_sentence: `${line}.` }), summary: line, activity_line: line };
  } catch (err) {
    if (err instanceof HttpError && err.status === 409) return bad(`${err.message} Check the stock and ring up the sale again.`);
    return bad(err instanceof HttpError || err instanceof Error ? err.message : "Nothing was recorded");
  }
}
