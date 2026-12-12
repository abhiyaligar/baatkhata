/**
 * Owner AI order approval (confirm-then-act). "Approve" is the Confirm button on the owner Incoming tab:
 * applyOwnerOrderAction(id, "confirm"), which moves a held-at-counter or UPI-draft order to confirmed and
 * tells the customer. The tool only plans; the step runs after the owner's Confirm and re-reads every
 * order's status then, so an order that changed in between is skipped and reported, never forced.
 * Owner-only: the name is listed in lib/counter-guardrails.ts.
 */
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import { formatPaiseDisplay } from "./analytics";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { applyOwnerOrderAction } from "./order-actions";
import { orderStatusLabel } from "./order-labels";
import type { OpsToolResult, OwnerSessionMemory, PendingOwnerStep } from "./owner-assistant-ops";
import { planFromSteps } from "./owner-assistant-ops";
import { matchByName, resolveOrderStatusKeys } from "./owner-assistant-reports";
import { canOwnerAct } from "./rules/order-lifecycle";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Most orders one Confirm can approve. Bigger piles are approved in rounds. */
export const APPROVE_ORDERS_CAP = 100;
const NAMES_SHOWN = 5;
const APPROVABLE_STATUSES = ["held_for_counter", "upi_draft"];
/** Status words that mean "whatever is pending" rather than one status. */
const ANY_PENDING = new Set(["pending", "all pending", "pending orders", "all", "any"]);

export const OWNER_ORDER_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "approve_orders",
      description:
        "Approve (Confirm) customer orders, the same as the Confirm button on the Incoming tab: cash on delivery (counter, COD, held at counter) and UPI draft orders become confirmed and the customer is told. Use for 'approve all', 'confirm these orders', 'approve the orders pending at the counter', 'approve all COD orders'. Pass order_ids, or from_listing=true for the orders from the last list_orders result, or status for every order in that status. With no status it approves every approvable order (cash on delivery and UPI draft), the same pile list_orders calls pending. Only plans: nothing changes until the owner presses Confirm. If the owner's meaning is unclear, ask one short question instead of calling it.",
      parameters: {
        type: "object",
        properties: {
          order_ids: { type: "array", items: { type: "string" }, description: "Order ids to approve" },
          from_listing: { type: "boolean", description: "Approve the orders from the last list_orders result" },
          status: { type: "string", description: "Approve every order in this status label, for example cash on delivery (counter and COD mean the same)" },
          customer: { type: "string", description: "Only this customer's orders, as the owner said the name (any script). Always pass it for 'approve Abhi's order'." },
        },
        additionalProperties: false,
      },
    },
  },
];

export const ORDER_TOOL_NAMES: readonly string[] = OWNER_ORDER_TOOLS.map((tool) => tool.function.name);

export const ORDER_SYSTEM_ADDON = `Order approval: approve_orders approves orders like the Confirm button on the Incoming tab (cash on delivery, also called counter or COD, and UPI draft only). After list_orders, "approve all" means from_listing=true; "approve all pending at the counter" or "approve all COD" means status "cash on delivery"; "approve all pending orders" with no listing means no status at all, which covers both. It only proposes a plan with the count, total and names; nothing changes until the owner confirms. When the owner names a customer ("approve Abhi's order"), pass customer so only that customer's orders are planned; never approve everyone's. When the owner picks orders by number or id ("approve order 1 and 3", "#2", "first and third"), still call approve_orders: the app reads the numbers from the owner's words and the last list, so never turn a pick into "approve all". With no list in memory it returns an error: tell the owner to list the orders first. Never say orders were approved before the confirm result. If you are not sure which orders or which action the owner means, ask one short question.`;

/** Digits in Devanagari and Kannada become ASCII so "ऑर्डर १ और ३" reads like "order 1 and 3". */
function asciiDigits(text: string): string {
  return text.replace(/[\u0966-\u096f\u0ce6-\u0cef]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return String(code >= 0x0ce6 ? code - 0x0ce6 : code - 0x0966);
  });
}

/** Ordinal words (English, Hindi, Kannada) mapped to list positions. */
const ORDINALS: Array<[RegExp, number]> = [
  [/\b(?:first|1st)\b|पहला|पहली|पहले|ಮೊದಲ(?:ನೇ|ನೆ)?/u, 1],
  [/\b(?:second|2nd)\b|दूसरा|दूसरी|दूसरे|ಎರಡನೇ|ಎರಡನೆ/u, 2],
  [/\b(?:third|3rd)\b|तीसरा|तीसरी|तीसरे|ಮೂರನೇ|ಮೂರನೆ/u, 3],
  [/\b(?:fourth|4th)\b|चौथा|चौथी|चौथे|ನಾಲ್ಕನೇ|ನಾಲ್ಕನೆ/u, 4],
  [/\b(?:fifth|5th)\b|पांचवां|पाँचवाँ|पांचवा|ಐದನೇ|ಐದನೆ/u, 5],
  [/\b(?:sixth|6th)\b|छठा|छठी|ಆರನೇ|ಆರನೆ/u, 6],
];
const ORDER_WORD = /\border(?:s|no|number)?\b|ऑर्डर|आर्डर|ऑडर|ऑर्डर्स|ಆರ್ಡರ್|ಆರ್ಡರ್‌|#/iu;
const ALL_WORD = /\b(?:all|every|everything|saare|saari|sabhi|sab|sare)\b|सभी|सारे|सब|सारी|ಎಲ್ಲ(?:ಾ)?|ಎಲ್ಲವ/iu;

export type OrderPicks = { positions: number[]; prefixes: string[] };

/**
 * Which listed orders the owner named: list positions ("order 1 and 3", "#2", "1,3", "first and third",
 * Hindi and Kannada forms) and order id prefixes. Empty when the owner said "all" or named neither.
 */
export function parseOrderPicks(ownerText: string): OrderPicks {
  const none: OrderPicks = { positions: [], prefixes: [] };
  let text = asciiDigits(ownerText).toLowerCase();
  if (ALL_WORD.test(text)) return none;
  const prefixes: string[] = [];
  text = text.replace(/\b[0-9a-f]{6,8}(?:-[0-9a-f]{4}){0,3}\b/g, (token) => {
    if (/\d/.test(token) && /[a-f]/.test(token)) {
      prefixes.push(token);
      return " ";
    }
    return token;
  });
  const positions = new Set<number>();
  for (const [re, n] of ORDINALS) if (re.test(text)) positions.add(n);
  const orderish = ORDER_WORD.test(text);
  const bare = /^[\s\d,&+.]*$/.test(
    text.replace(/\b(?:approve|confirm|ok|okay|please|plz|and|aur|only|just|do|karo|kardo|kar|de|dena|the|these|those|ones?|no|number)\b|और|करो|कर दो|कर दीजिए|ಮತ್ತು|ಅನುಮೋದಿಸಿ|ಒಪ್ಪಿಗೆ/gu, " "),
  );
  if (orderish || bare) {
    // "3 orders" is a count and "₹300" an amount, never a position.
    for (const m of text.matchAll(/(?<![\w.₹/:-])(\d{1,3})(?![\w.%:/-])(?!\s*(?:orders|rupees|rs\b|rupaye|₹))/gu)) {
      const n = Number(m[1]);
      if (n >= 1) positions.add(n);
    }
  }
  return { positions: [...positions].sort((a, b) => a - b), prefixes };
}

function fail(error: string): OpsToolResult {
  return { ok: false, content: JSON.stringify({ error, summary_sentence: error }), summary: error };
}

type OrderRow = { id: string; status: string; total_paise: number; customer_name: string | null };

async function loadOrders(shopId: string, ids: string[]): Promise<OrderRow[]> {
  const res = await getPool().query(
    `SELECT o.id, o.status, o.total_paise, c.name AS customer_name
     FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.shop_id = $1 AND o.id = ANY($2::uuid[])
     ORDER BY o.created_at DESC, o.id DESC`,
    [shopId, ids],
  );
  return res.rows.map((row) => ({
    id: String(row.id),
    status: String(row.status),
    total_paise: Number(row.total_paise ?? 0),
    customer_name: row.customer_name ? String(row.customer_name) : null,
  }));
}

function who(row: OrderRow): string {
  return row.customer_name?.trim() || "a customer";
}

/** Plan an approval. Resolves the orders on the server from ids, the listed orders, or a status. Writes nothing. */
export async function approveOrdersTool(
  shopId: string,
  args: Record<string, unknown>,
  session: OwnerSessionMemory,
  ownerText = "",
): Promise<OpsToolResult> {
  const picks = parseOrderPicks(ownerText);
  const given = Array.isArray(args.order_ids)
    ? args.order_ids.filter((v): v is string => typeof v === "string" && UUID_RE.test(v.trim())).map((v) => v.trim())
    : [];
  const customerText = typeof args.customer === "string" ? args.customer.trim() : "";
  let ids: string[] = [];
  let truncated = false;
  if (picks.positions.length > 0 || picks.prefixes.length > 0) {
    // The owner named particular orders. Resolve them on the server and never widen to everything pending.
    const chosen = new Set<string>();
    if (picks.positions.length > 0) {
      const listed = session.order_ids ?? [];
      if (listed.length === 0) {
        return fail("No order list is in memory, so order numbers are not known. Tell the owner to list the orders first (for example 'show pending orders'), then say which ones to approve. Do not approve anything.");
      }
      const outside = picks.positions.filter((n) => n > listed.length);
      if (outside.length > 0) {
        return fail(`The last list has only ${listed.length} order${listed.length === 1 ? "" : "s"}, so order ${outside.join(", ")} does not exist. Ask the owner which ones they mean. Do not approve anything.`);
      }
      for (const n of picks.positions) chosen.add(listed[n - 1]!);
    }
    for (const prefix of picks.prefixes) {
      const found = await getPool().query(
        `SELECT id FROM orders WHERE shop_id = $1 AND id::text LIKE $2 ORDER BY created_at DESC LIMIT 3`,
        [shopId, `${prefix}%`],
      );
      if (found.rows.length === 0) return fail(`No order starts with "${prefix}". Ask the owner to check the id. Do not approve anything.`);
      if (found.rows.length > 1) return fail(`"${prefix}" fits more than one order. Ask the owner for more of the id. Do not approve anything.`);
      chosen.add(String(found.rows[0].id));
    }
    ids = [...chosen];
  } else if (given.length > 0) {
    ids = given;
  } else if (args.from_listing === true) {
    ids = session.order_ids ?? [];
    if (ids.length === 0) return fail("No order list is in memory. Ask the owner which orders to approve, or offer all cash on delivery orders.");
  } else {
    // No status, or "pending", means every order the owner can approve: cash on delivery and UPI draft, the same
    // pile list_orders shows as pending. A named status stays exact so "counter orders" never approves UPI drafts.
    const statusText = typeof args.status === "string" ? args.status.trim() : "";
    const keys = !statusText || ANY_PENDING.has(statusText.toLowerCase().replace(/[^a-z ]/g, "").trim())
      ? [...APPROVABLE_STATUSES]
      : resolveOrderStatusKeys(statusText);
    if (keys == null) return fail(`Unknown status "${statusText.trim()}". Orders can be approved from cash on delivery or UPI draft.`);
    const approvable = keys.filter((key) => canOwnerAct(key, "confirm"));
    if (approvable.length === 0) return fail("Only cash on delivery and UPI draft orders can be approved. Ask the owner which of those they mean.");
    const res = await getPool().query(
      `SELECT id FROM orders WHERE shop_id = $1 AND status = ANY($2::text[]) ORDER BY created_at DESC, id DESC LIMIT $3`,
      [shopId, approvable, customerText ? 5000 : APPROVE_ORDERS_CAP + 1],
    );
    ids = res.rows.map((row) => String(row.id));
    if (ids.length === 0 && approvable.length < APPROVABLE_STATUSES.length) {
      const other = APPROVABLE_STATUSES.filter((key) => !approvable.includes(key));
      const waiting = await getPool().query(`SELECT count(*)::int AS n FROM orders WHERE shop_id = $1 AND status = ANY($2::text[])`, [shopId, other]);
      const n = Number(waiting.rows[0]?.n ?? 0);
      if (n > 0) {
        return fail(
          `No orders are in that status, but ${n} other order${n === 1 ? " is" : "s are"} waiting for approval (${other.map(orderStatusLabel).join(", ")}). Tell the owner and offer to approve those.`,
        );
      }
    }
    if (ids.length > APPROVE_ORDERS_CAP) {
      ids = ids.slice(0, APPROVE_ORDERS_CAP);
      truncated = true;
    }
  }
  if (ids.length === 0) return fail("There are no orders to approve.");

  const rows = await loadOrders(shopId, [...new Set(ids)]);
  let scoped = rows;
  if (customerText) {
    const names = [...new Set(rows.map((row) => row.customer_name?.trim()).filter((n): n is string => Boolean(n)))].map((name) => ({ name }));
    const match = matchByName(customerText, names);
    if (match.kind === "none") {
      return fail(`No order waiting for approval belongs to "${customerText}". Tell the owner and do not approve anything else.`);
    }
    if (match.kind === "ambiguous") {
      return fail(`"${customerText}" fits several customers with orders waiting: ${match.items.map((i) => i.name).join(", ")}. Ask the owner which one.`);
    }
    scoped = rows.filter((row) => row.customer_name?.trim() === match.item.name);
    if (scoped.length > APPROVE_ORDERS_CAP) {
      scoped = scoped.slice(0, APPROVE_ORDERS_CAP);
      truncated = true;
    }
  }
  const ready = scoped.filter((row) => canOwnerAct(row.status, "confirm"));
  const notReady = scoped.length - ready.length;
  if (ready.length === 0) {
    return fail(
      scoped.length === 0
        ? "None of those orders were found in this shop."
        : `None of those ${scoped.length} orders can be approved now (they are ${[...new Set(scoped.map((r) => orderStatusLabel(r.status)))].join(", ")}).`,
    );
  }
  const total = ready.reduce((sum, row) => sum + row.total_paise, 0);
  const names = ready.slice(0, NAMES_SHOWN).map((row) => `${who(row)} ${formatPaiseDisplay(row.total_paise)}`);
  const more = ready.length - names.length;
  const summary =
    `Approve ${ready.length} order${ready.length === 1 ? "" : "s"} (${formatPaiseDisplay(total)}): ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}` +
    `${notReady > 0 ? `. ${notReady} other${notReady === 1 ? " is" : "s are"} not approvable now and will be left out` : ""}` +
    `${truncated ? `. This is the first ${APPROVE_ORDERS_CAP}; ask again for the rest` : ""}`;
  const pending = planFromSteps([{ tool: "approve_orders", summary, args: { order_ids: ready.map((row) => row.id) } }], summary);
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      count: ready.length,
      total_display: formatPaiseDisplay(total),
      left_out: notReady,
      summary_sentence: `${summary}. Waiting for your Confirm.`,
    }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
  };
}

/** Run after Confirm. Re-reads each order: one that is no longer approvable is skipped and named, never forced. */
export async function runApproveOrdersStep(shopId: string, step: PendingOwnerStep): Promise<OpsToolResult> {
  const ids = Array.isArray(step.args.order_ids)
    ? [...new Set(step.args.order_ids.filter((v): v is string => typeof v === "string" && UUID_RE.test(v)))]
    : [];
  if (ids.length === 0) return fail("Invalid order approval plan");
  const rows = await loadOrders(shopId, ids);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const done: OrderRow[] = [];
  const skipped: string[] = [];
  let failed = 0;
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      skipped.push("an order that is no longer here");
      continue;
    }
    if (!canOwnerAct(row.status, "confirm")) {
      skipped.push(`${who(row)} (now ${orderStatusLabel(row.status)})`);
      continue;
    }
    try {
      await applyOwnerOrderAction(id, "confirm");
      done.push(row);
    } catch (err) {
      // Another action got there first between the read and the lock: same as a changed order.
      if (err instanceof HttpError && (err.status === 409 || err.status === 404)) skipped.push(`${who(row)} (changed just now)`);
      else {
        failed += 1;
        console.error(`[owner-ai] order approve failed: ${err instanceof Error ? err.name : "unknown"}`);
      }
    }
  }
  const total = done.reduce((sum, row) => sum + row.total_paise, 0);
  const parts: string[] = [];
  parts.push(
    done.length > 0
      ? `Approved ${done.length} order${done.length === 1 ? "" : "s"} (${formatPaiseDisplay(total)})`
      : "No order was approved",
  );
  if (skipped.length > 0) {
    const shown = skipped.slice(0, NAMES_SHOWN).join(", ");
    parts.push(`Skipped ${skipped.length} that changed: ${shown}${skipped.length > NAMES_SHOWN ? ` and ${skipped.length - NAMES_SHOWN} more` : ""}`);
  }
  if (failed > 0) parts.push(`${failed} could not be approved, try again`);
  const line = parts.join(". ");
  return {
    ok: failed === 0,
    content: JSON.stringify({ approved: done.map((row) => row.id), skipped: skipped.length, failed, summary_sentence: `${line}.` }),
    summary: line,
    activity_line: line,
    session_patch: { order_ids: [] },
  };
}

/** Run an order tool; null when the name is not one of them. The session carries the last listed order ids. */
export async function tryRunOrderTool(
  shopId: string,
  call: ChatToolCall,
  session: OwnerSessionMemory,
  ownerText = "",
): Promise<OpsToolResult | null> {
  if (call.function.name !== "approve_orders") return null;
  let args: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(call.function.arguments || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
  } catch {
    return fail("Tool arguments were not valid JSON");
  }
  return approveOrdersTool(shopId, args, session, ownerText);
}
