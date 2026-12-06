/**
 * Read-only answers to counter questions. Code looks the facts up and returns a structured object;
 * renderQuestionAnswer turns it into fixed per-language copy. The chat model never sees these facts,
 * never picks the SKU and never decides whether money or stock moves. Only SELECT statements run here.
 *
 * Order facts are filtered strictly by scope: the customer's own latest order in this shop, or an order id
 * the caller already checked with assertOrderInChatScope. With neither, nothing is read.
 */
import type { LanguageId } from "../languages";
import { templatesFor, type QuestionOrderStatus } from "../reply-templates";
import { formatPaise, formatQty } from "./reply";
import { askForGenericWord, matchPhrases, readProduct, type CatalogProduct, type QueryRows } from "./match";
import { suggestOosSubstitutes } from "./substitutes";
import type { QuestionIntent } from "./question";
import { canonicalGenericPhrase } from "./generic-words";

export type ProductFact = { sku: string; name: string; pricePaise: number; onHand: number; unit: string };
export type OptionFact = { name: string; pricePaise: number; onHand: number };
export type UdhaarEntryFact = { sign: 1 | -1; amountPaise: number; date: string };
export type OrderLineFact = { name: string; qty: number; lineTotalPaise: number | null };

export type QuestionFacts =
  | { kind: "stock"; product: ProductFact; state: "in" | "out"; substitutes: string[]; offerAdd: boolean }
  | { kind: "stock_options"; options: OptionFact[] }
  | { kind: "price"; product: ProductFact }
  | { kind: "price_options"; options: OptionFact[] }
  | { kind: "not_found"; phrase: string }
  | { kind: "order"; status: QuestionOrderStatus; totalPaise: number; itemCount: number; lines: OrderLineFact[] }
  | { kind: "no_order" }
  | { kind: "hours"; hours: string | null }
  | {
      kind: "udhaar";
      balancePaise: number;
      /** Newest first, reversed entries left out. */
      entries: UdhaarEntryFact[];
      /** UPI link for the balance, or null. Set by the caller from the shop profile. */
      payLink?: string | null;
      /** True when the shop has no real UPI ID yet, so the reply says the shop will share payment details. */
      payLater?: boolean;
    }
  | { kind: "udhaar_login" };

export type QuestionScope = { customerId?: string | null; orderId?: string | null };

export type AnswerInput = {
  shopId: string;
  intent: QuestionIntent;
  phrase: string | null;
  language: LanguageId;
  scope: QuestionScope;
  /** Read-only query function (getPool().query rows, or the PGlite harness). */
  query: QueryRows;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_OPTIONS = 4;
const MAX_LINES = 8;
const RECENT_ENTRIES = 5;

const STATUS_VIEW: Record<string, QuestionOrderStatus> = {
  needs_name: "open",
  needs_clarification: "open",
  confirming_done: "open",
  awaiting_payment_choice: "bill",
  held_for_counter: "held",
  upi_draft: "upi",
  confirmed: "confirmed",
  paid: "paid",
  rejected: "rejected",
  cancelled: "cancelled",
};

const toFact = (product: CatalogProduct): ProductFact => ({
  sku: product.sku,
  name: product.name,
  pricePaise: product.pricePaise,
  onHand: product.onHand,
  unit: product.unit,
});

async function loadCatalogue(shopId: string, query: QueryRows): Promise<CatalogProduct[]> {
  const rows = await query(
    `SELECT id, sku, name, aliases, unit, price_paise, on_hand, supplier_id, substitute_group
     FROM products WHERE shop_id = $1 AND active = true ORDER BY sku ASC`,
    [shopId],
  );
  return rows.map(readProduct);
}

async function productFacts(input: AnswerInput): Promise<QuestionFacts> {
  const phrase = (input.phrase ?? "").trim();
  if (!phrase) return { kind: "not_found", phrase };
  const stockIntent = input.intent === "stock";
  // Generic words in any script ("பால்", "tel", "arisi") become the English word the catalogue knows.
  const searched = canonicalGenericPhrase(phrase);
  const [raw] = await matchPhrases(input.shopId, [searched], input.query);
  if (!raw || raw.kind === "no_match") return { kind: "not_found", phrase };
  const catalogue = await loadCatalogue(input.shopId, input.query);
  const match = raw.kind === "matched" ? askForGenericWord(searched, raw, catalogue, { listBareMilk: true }) : raw;
  const fresh = (product: CatalogProduct) => catalogue.find((row) => row.id === product.id) ?? product;

  let picked: CatalogProduct | null = match.kind === "matched" ? fresh(match.product!) : null;
  if (match.kind === "ask") {
    // Distinct candidates, in-stock first for a stock question, then by score. A lone candidate is the answer.
    const seen = new Set<string>();
    const ranked = match.candidates
      .map((row) => ({ product: fresh(row.product), score: row.score }))
      .filter((row) => (seen.has(row.product.id) ? false : (seen.add(row.product.id), true)))
      .sort((a, b) => (stockIntent ? Number(b.product.onHand > 0) - Number(a.product.onHand > 0) : 0) || b.score - a.score);
    if (ranked.length === 0) return { kind: "not_found", phrase };
    if (ranked.length === 1) {
      picked = ranked[0]!.product;
    } else {
      const inStock = ranked.filter((row) => row.product.onHand > 0);
      // Nothing in stock: answer for the best guess instead of listing sold-out items.
      if (stockIntent && inStock.length === 0) {
        picked = ranked[0]!.product;
      } else {
        const options = (stockIntent ? inStock : ranked)
          .slice(0, MAX_OPTIONS)
          .map((row) => ({ name: row.product.name, pricePaise: row.product.pricePaise, onHand: row.product.onHand }));
        return stockIntent ? { kind: "stock_options", options } : { kind: "price_options", options };
      }
    }
  }
  if (!picked) return { kind: "not_found", phrase };
  if (!stockIntent) return { kind: "price", product: toFact(picked) };
  const inStock = picked.onHand > 0;
  let substitutes: string[] = [];
  if (!inStock) {
    const map = suggestOosSubstitutes({
      held: [{ productId: picked.id, sku: picked.sku }],
      catalogue: catalogue.map((row) => ({
        id: row.id,
        sku: row.sku,
        name: row.name,
        substituteGroup: row.substituteGroup ?? null,
        onHand: row.onHand,
      })),
    });
    substitutes = map.get(picked.id) ?? [];
  }
  return { kind: "stock", product: toFact(picked), state: inStock ? "in" : "out", substitutes, offerAdd: inStock };
}

async function orderFacts(input: AnswerInput): Promise<QuestionFacts> {
  const customerId = input.scope.customerId?.trim() || null;
  const orderId = input.scope.orderId?.trim() || null;
  // No scope, no read: never fall back to "the latest order of the shop".
  if (!customerId && !orderId) return { kind: "no_order" };
  if ((customerId && !UUID.test(customerId)) || (orderId && !UUID.test(orderId))) return { kind: "no_order" };
  const rows = orderId
    ? await input.query(
        `SELECT id, status, total_paise FROM orders
         WHERE shop_id = $1 AND id = $2 AND ($3::uuid IS NULL OR customer_id = $3::uuid)
         LIMIT 1`,
        [input.shopId, orderId, customerId],
      )
    : await input.query(
        `SELECT id, status, total_paise FROM orders
         WHERE shop_id = $1 AND customer_id = $2
         ORDER BY created_at DESC LIMIT 1`,
        [input.shopId, customerId],
      );
  const order = rows[0];
  if (!order) return { kind: "no_order" };
  const status = STATUS_VIEW[String(order.status)];
  if (!status) return { kind: "no_order" };
  const lineRows = await input.query(
    `SELECT COALESCE(p.name, l.raw_phrase) AS name, l.qty, l.line_total_paise
     FROM order_lines l
     LEFT JOIN products p ON p.id = l.product_id
     WHERE l.order_id = $1 AND l.decision IN ('accept', 'part_fill', 'hold')
     ORDER BY l.id ASC`,
    [String(order.id)],
  );
  const lines = lineRows.slice(0, MAX_LINES).map((row) => ({
    name: String(row.name),
    qty: Number(row.qty),
    lineTotalPaise: row.line_total_paise == null ? null : Number(row.line_total_paise),
  }));
  return { kind: "order", status, totalPaise: Math.round(Number(order.total_paise ?? 0)), itemCount: lineRows.length, lines };
}

async function hoursFacts(input: AnswerInput): Promise<QuestionFacts> {
  const rows = await input.query(`SELECT hours FROM shops WHERE id = $1`, [input.shopId]);
  const hours = typeof rows[0]?.hours === "string" ? rows[0].hours.trim() : "";
  return { kind: "hours", hours: hours || null };
}

/**
 * The signed-in customer's own udhaar balance. Only scope.customerId is used: the question text, a name
 * or a phone in it never selects a ledger. Without a signed-in customer nothing is read.
 */
async function udhaarFacts(input: AnswerInput): Promise<QuestionFacts> {
  const customerId = input.scope.customerId?.trim() || null;
  if (!customerId || !UUID.test(customerId)) return { kind: "udhaar_login" };
  const root = await input.query(
    `SELECT id FROM (
       WITH RECURSIVE up(id, merged_into, depth) AS (
         SELECT id, merged_into, 0 FROM customers WHERE id = $2 AND shop_id = $1
         UNION ALL
         SELECT c.id, c.merged_into, up.depth + 1 FROM customers c JOIN up ON c.id = up.merged_into
         WHERE c.shop_id = $1 AND up.depth < 20
       )
       SELECT id, merged_into FROM up
     ) t WHERE merged_into IS NULL LIMIT 1`,
    [input.shopId, customerId],
  );
  const kept = root[0] ? String(root[0].id) : null;
  if (!kept) return { kind: "udhaar_login" };
  const rows = await input.query(
    `SELECT coalesce(sum(sign * amount_paise), 0)::bigint AS balance FROM customer_ledger
     WHERE shop_id = $1 AND customer_id IN (
       WITH RECURSIVE grp(id) AS (
         SELECT id FROM customers WHERE id = $2 AND shop_id = $1
         UNION
         SELECT c.id FROM customers c JOIN grp g ON c.merged_into = g.id WHERE c.shop_id = $1
       )
       SELECT id FROM grp
     )`,
    [input.shopId, kept],
  );
  const balancePaise = Math.round(Number(rows[0]?.balance ?? 0));
  const recent = await input.query(
    `SELECT l.sign, l.amount_paise, l.created_at FROM customer_ledger l
     WHERE l.shop_id = $1 AND l.reversed_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM customer_ledger r WHERE r.reversed_of = l.id)
       AND l.customer_id IN (
         WITH RECURSIVE grp(id) AS (
           SELECT id FROM customers WHERE id = $2 AND shop_id = $1
           UNION
           SELECT c.id FROM customers c JOIN grp g ON c.merged_into = g.id WHERE c.shop_id = $1
         )
         SELECT id FROM grp
       )
     ORDER BY l.created_at DESC, l.id DESC LIMIT ${RECENT_ENTRIES}`,
    [input.shopId, kept],
  );
  const entries = recent.map((row) => ({
    sign: Number(row.sign) < 0 ? (-1 as const) : (1 as const),
    amountPaise: Math.round(Number(row.amount_paise)),
    // Shop calendar is India time (UTC+5:30), so shift before taking the date.
    date: new Date(new Date(row.created_at as string | Date).getTime() + 330 * 60_000).toISOString().slice(0, 10),
  }));
  return { kind: "udhaar", balancePaise, entries };
}

/** Structured facts for one counter question. Reads only. */
export async function answerQuestion(input: AnswerInput): Promise<QuestionFacts> {
  switch (input.intent) {
    case "stock":
    case "price":
      return productFacts(input);
    case "order_status":
    case "bill_total":
      return orderFacts(input);
    case "shop_hours":
      return hoursFacts(input);
    case "udhaar_balance":
      return udhaarFacts(input);
  }
}

const unitOf = (unit: string) => (unit.trim() ? unit.trim() : undefined);

/** Fixed per-language copy for a fact object. Every number comes from the facts. */
export function renderQuestionAnswer(language: LanguageId, facts: QuestionFacts): string {
  const t = templatesFor(language);
  switch (facts.kind) {
    case "stock": {
      const body =
        facts.state === "in"
          ? t.qStockIn(facts.product.name, formatQty(facts.product.onHand), formatPaise(facts.product.pricePaise))
          : t.qStockOut(facts.product.name, facts.substitutes);
      return facts.offerAdd ? `${body} ${t.qOfferAdd}` : body;
    }
    case "stock_options":
    case "price_options":
      return t.qOptions(
        facts.kind === "stock_options" ? "stock" : "price",
        facts.options.map((row) => `${row.name}: ${formatPaise(row.pricePaise)}`),
      );
    case "price":
      return t.qPrice(facts.product.name, formatPaise(facts.product.pricePaise), unitOf(facts.product.unit));
    case "not_found":
      return t.qNotFound(facts.phrase);
    case "order":
      return t.qOrderStatus(facts.status, formatPaise(facts.totalPaise));
    case "no_order":
      return t.qNoOrder;
    case "hours":
      return facts.hours ? t.qHours(facts.hours) : t.qHoursUnknown;
    case "udhaar":
      return facts.balancePaise > 0 ? renderUdhaarOwing(t, facts) : t.qUdhaarClear;
    case "udhaar_login":
      return t.qUdhaarLogin;
  }
}

function renderUdhaarOwing(t: ReturnType<typeof templatesFor>, facts: Extract<QuestionFacts, { kind: "udhaar" }>): string {
  const lines = [t.qUdhaar(formatPaise(facts.balancePaise))];
  if (facts.entries.length > 0) {
    lines.push(t.qUdhaarRecent);
    for (const entry of facts.entries) {
      lines.push(`${entry.sign > 0 ? "+" : "-"}${formatPaise(entry.amountPaise)} ${entry.date}`);
    }
  }
  if (facts.payLink) lines.push(t.qUdhaarPay(facts.payLink));
  else if (facts.payLater) lines.push(t.qUdhaarPayLater);
  return lines.join("\n");
}
