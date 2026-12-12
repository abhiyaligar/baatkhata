import { thresholds } from "./config/thresholds";
import { pickByPackSize, qtyFromPhraseWeight } from "./agent/pack-size";
import * as dbModule from "./db";
import * as autonomyRules from "./rules/autonomy";
import * as reorderRules from "./rules/reorder";
import * as stockRules from "./rules/stock";
import {
  applyMidCheckoutEdits,
  extractOrder,
  fromDevanagariDigits,
  mergeFollowUp,
  spokenName,
  type ExtractedLine,
  type Extraction,
} from "./agent/extract";
import { isLanguageId, toAsciiDigits, type LanguageId } from "./languages";
import { resolveReplyLanguage } from "./reply-language";
import {
  languageCommandReply,
  parseLanguageCommand,
  type LanguageCommandState,
} from "./chat-language-command";
import { loadCustomerLanguageState, saveCustomerLanguage } from "./chat-language-store";
import { templatesFor } from "./reply-templates";
import { bestAliasScore, isMatchStopword, normalizeMatchPhrase } from "./agent/alias-match";
import { parseQtyEdit, parseRemoveTargets } from "./cart-edit";
import { CatalogueError, matchPhrase, matchPhraseInputs, rulesMatchConfidently, type MatchCandidate, type PhraseMatch } from "./agent/match";
import { demandAdjustment } from "./rules/demand";
import { ensureUploadFixtures, MediaReadError, readInbound, ReadInputError, rereadStoredPhoto, type MediaFile } from "./agent/read";
import { detectRecheckRequest } from "./recheck-intent";
import { suggestOosSubstitutes } from "./agent/substitutes";
import { MATCHING_STATUS, REPLY_STATUS, type StatusEmitter } from "./inbound-stream";

export type { MediaFile };
import {
  composeReply,
  fallbackBody,
  formatPaise,
  guardFixed,
  type ComposedReply,
  type GuardVerdict,
  type ReplyFacts,
  type ReplyLine,
  type ReplyPurpose,
} from "./agent/reply";
import { detectQuestion, splitMixed, type MixedQuestion } from "./agent/question";
import { classifyQuestionWithModel } from "./agent/question-model";
import { answerQuestion, renderQuestionAnswer, type QuestionFacts } from "./agent/question-answer";
import { isSieOutage, SieAuthError, SieConfigError, SieRequestError } from "./sie";
import {
  CHAT_LANGUAGE_PREFERENCE_ERROR,
  DEFAULT_CHAT_LANGUAGE,
  isChatLanguagePreference,
  parseChatLanguagePreference,
  type ChatLanguagePreference,
} from "./chat-language-preference";
import { isNonNameAnswer, resolveOrderCustomerName } from "./customer-contact";
import { loadCustomerProfile } from "./customers";
import { HttpError } from "./http-error";
import { likePattern } from "./pagination";
import {
  isClearOosText,
  hasAdditiveCue,
  isAbandonPhrase,
  isDoneOrderingText,
  isBareAffirmative,
  isBareNegation,
  isFinishPhrase,
  isPaymentClaimText,
  isRemoveLineText,
  isSubstituteText,
  normalizeCloseText,
  payMethodFromChoice,
  paymentMethodFromText,
  resolvePayStepTextIntent,
} from "./payment-choice";
import { loadCustomerEmailForOrder, sendOrderReceiptEmail } from "./trust-email";
import { ownerReorderResolvedMessage } from "./owner-messages";
import { pickOpenDraft } from "./rules/reorder-dedupe";
import { parseShopProfile, upiVpaNeedsSetup, type ShopProfileInput } from "./shop-profile";
import { detectUdhaarPaidClaim, type UdhaarPaidClaim } from "./customer-udhaar";
import { SHOP_TIMEZONE, sqlShopToday } from "./shop-time";
import { formatPercent } from "./format";
import { AsyncLocalStorage } from "async_hooks";

export {
  paymentMethodFromText,
  payMethodFromChoice,
  resolvePayStepTextIntent,
  isDoneOrderingText,
  isReopenCartText,
  hasCartEditIntent,
  isClearOosText,
  isRemoveLineText,
  isSubstituteText,
} from "./payment-choice";

export type InboundOptions = {
  onStatus?: StatusEmitter;
  customerId?: string;
  chatThreadId?: string;
};

export type ChatScope = {
  customerId: string;
  chatThreadId: string;
  /** Language the customer locked with "/language". Loaded at the start of each inbound message. */
  lockedLanguage?: LanguageId | null;
};

const chatScope = new AsyncLocalStorage<ChatScope>();

/** Where an order came from. Stored in orders.source. */
export type OrderSource = "web" | "telegram" | "whatsapp" | "owner" | "unknown";

const sourceScope = new AsyncLocalStorage<OrderSource>();

/** Source for new orders in this request. The web counter sends no source, so it defaults to web. */
function currentOrderSource(): OrderSource {
  return sourceScope.getStore() ?? "web";
}

export function runWithChatScope<T>(scope: ChatScope, fn: () => Promise<T>): Promise<T> {
  return chatScope.run(scope, fn);
}

function currentChatScope(): ChatScope | undefined {
  return chatScope.getStore();
}

export { CatalogueError, ReadInputError, SieAuthError, SieConfigError, SieRequestError, HttpError };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;
type Querier = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Row[] }>;
};
type TxClient = Querier & { release: () => void };

type Decision = "accept" | "part_fill" | "hold" | "ask" | "no_match";
type OrderStatus =
  | "needs_name"
  | "needs_clarification"
  | "confirming_done"
  | "awaiting_payment_choice"
  | "held_for_counter"
  | "upi_draft"
  | "rejected";

type Candidate = {
  productId: string;
  sku: string;
  name: string;
  aliases: string[];
  score: number;
};

type DraftLine = {
  id?: string;
  productId: string | null;
  rawPhrase: string;
  qty: number;
  fulfilledQty: number;
  pricePaise: number | null;
  lineTotalPaise: number | null;
  matchConfidence: number | null;
  matchReason: string;
  decision: Decision;
  sku: string | null;
  productName: string | null;
  candidates: Candidate[];
  substitutes?: string[];
};

type OrderDto = {
  id: string;
  status: OrderStatus;
  pay_method: string | null;
  language: string | null;
  raw_text: string;
  upload_path: string | null;
  subtotal_paise: number;
  subtotal_display: string;
  total_paise: number;
  total_display: string;
  upi_link: string | null;
  fulfillment: "pickup" | "delivery";
  delivery_note: string | null;
  created_at: string | null;
  lines: Array<Record<string, unknown>>;
};

type ShopRow = {
  id: string;
  name: string;
  ownerPhone: string;
  ownerLanguage: ChatLanguagePreference;
  upiVpa: string;
};

/** What a client sees when an SIE call fails. The real cause goes to the server log. */
export const SIE_PUBLIC_ERROR = "The shop assistant is unavailable right now. Please try again in a moment.";

export function httpFailure(err: unknown): { status: number; body: { error: string } } {
  if (err instanceof HttpError) return { status: err.status, body: { error: scrub(err.message) } };
  if (err instanceof CatalogueError) return { status: 503, body: { error: err.message } };
  if (err instanceof ReadInputError) return { status: 400, body: { error: err.message } };
  // SIE messages (model ids, option names, keys) are for the server log, never for the customer.
  if (err instanceof SieConfigError || err instanceof SieAuthError || err instanceof SieRequestError) {
    console.warn(`[sie] request failed: ${err.name} ${err.message.replace(/\s+/g, " ").slice(0, 300)}`);
    return { status: err instanceof SieConfigError ? 500 : 502, body: { error: SIE_PUBLIC_ERROR } };
  }
  const message = err instanceof Error ? err.message : "Internal error";
  // Unexpected failure: the real error goes to the server log with its Postgres code.
  const code = typeof (err as { code?: unknown } | null)?.code === "string" ? (err as { code: string }).code : "";
  console.error(`[api] unexpected failure${code ? ` (${code})` : ""}:`, scrub(message));
  // SQLSTATE class 23 is an integrity or check violation. The request hit a state it cannot apply to, so say so.
  if (code.startsWith("23")) {
    return { status: 409, body: { error: "This could not be completed because of a data conflict. Nothing was changed. Refresh and try again." } };
  }
  return { status: 500, body: { error: scrub(message) } };
}

function scrub(message: string): string {
  return message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]").replace(/Bearer\s+\S+/gi, "Bearer [secret]").slice(0, 500);
}

function pool(): Querier & { connect: () => Promise<TxClient> } {
  const mod = dbModule as unknown as Record<string, unknown>;
  const getter = mod.getPool ?? mod.getDb ?? mod.createPool;
  if (typeof getter === "function") return (getter as () => Querier & { connect: () => Promise<TxClient> })();
  const candidate = mod.pool ?? mod.db;
  if (candidate && typeof (candidate as Querier).query === "function") {
    return candidate as Querier & { connect: () => Promise<TxClient> };
  }
  throw new HttpError(500, "lib/db.ts must export getPool() returning a pg Pool. The order pipeline does not open DATABASE_URL itself.");
}

async function query(sql: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pool().query(sql, params);
  return result.rows;
}

async function rowsOf(client: Querier, sql: string, params: unknown[] = []): Promise<Row[]> {
  const result = await client.query(sql, params);
  return result.rows;
}

async function withTransaction<T>(fn: (client: Querier) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* the original error is the one to surface */
    }
    throw err;
  } finally {
    client.release();
  }
}

function applyStock(onHand: number, qty: number): { decision: "accept" | "part_fill" | "hold"; fulfilledQty: number } {
  const fn = (stockRules as { decideStock?: (onHand: number, qty: number) => unknown }).decideStock;
  if (typeof fn !== "function") throw new HttpError(500, "lib/rules/stock.ts must export decideStock(onHand, qty).");
  const result = fn(Math.max(0, onHand), qty) as { decision?: string; fulfilledQty?: number; fulfilled_qty?: number };
  if (result.decision !== "accept" && result.decision !== "part_fill" && result.decision !== "hold") {
    throw new HttpError(500, "decideStock returned an unknown decision.");
  }
  const fulfilledQty = Number(result.fulfilledQty ?? result.fulfilled_qty ?? 0);
  return { decision: result.decision, fulfilledQty: Number.isFinite(fulfilledQty) ? fulfilledQty : 0 };
}

type ReorderPlan = {
  shouldReorder: boolean;
  avgDaily: number;
  daysCover: number | null;
  suggestedQty: number;
  confidence: number;
  explanation: string;
  confidencePercent: number;
  confidenceReason: string;
};

function planReorder(input: {
  demandFactor?: number;
  demandNote?: string | null;
  onHand: number;
  dailyQty: Array<{ qty: number; isObserved: boolean }>;
  leadTimeDays: number;
  safetyDays: number;
  unitPricePaise: number;
}): ReorderPlan {
  const fn = (reorderRules as { planReorder?: (input: unknown) => unknown }).planReorder;
  if (typeof fn !== "function") throw new HttpError(500, "lib/rules/reorder.ts must export planReorder(...).");
  const result = fn(input) as Record<string, unknown>;
  const cover = result.daysCover;
  return {
    shouldReorder: Boolean(result.shouldReorder),
    avgDaily: Number(result.avgDaily ?? 0),
    daysCover: cover == null ? null : Number(cover),
    suggestedQty: Number(result.suggestedQty ?? 0),
    confidence: Number(result.confidence ?? 0),
    explanation: typeof result.explanation === "string" ? result.explanation : "",
    confidencePercent: Number(result.confidencePercent ?? Math.round(Number(result.confidence ?? 0) * 100)),
    confidenceReason: typeof result.confidenceReason === "string" ? result.confidenceReason : "",
  };
}

function mayAutoCreate(input: {
  enabled: boolean;
  lineCostPaise: number;
  maxPaise: number;
  confidence: number;
  minConfidence: number;
  hasSales: boolean;
  skuRule?: { blocked: boolean; maxPaise: number | null } | null;
  dailyCapPaise?: number | null;
  spentTodayPaise?: number;
}): { allowed: boolean; reason: string | null } {
  const fn = (autonomyRules as { mayAutoCreate?: (input: unknown) => unknown }).mayAutoCreate;
  if (typeof fn !== "function") throw new HttpError(500, "lib/rules/autonomy.ts must export mayAutoCreate(...).");
  const result = fn(input);
  let allowed = false;
  let reason: string | null = null;
  if (typeof result === "boolean") {
    allowed = result;
  } else if (result && typeof result === "object") {
    const record = result as Record<string, unknown>;
    reason = typeof record.reason === "string" ? record.reason : typeof record.reasonCode === "string" ? record.reasonCode : typeof record.code === "string" ? record.code : null;
    const flag = record.allowed ?? record.ok ?? record.create ?? record.autoCreate ?? record.may;
    allowed = typeof flag === "boolean" ? flag : !reason ? false : false;
    if (typeof flag !== "boolean" && reason) allowed = false;
  }
  if (allowed && input.confidence < thresholds.reorderMinConfidence) {
    return { allowed: false, reason: "low_confidence" };
  }
  if (!allowed && input.confidence < thresholds.reorderMinConfidence) {
    return { allowed: false, reason: reason ?? "low_confidence" };
  }
  return { allowed, reason };
}

export async function handleInbound(
  input: {
    shopId: string;
    text: string | null;
    audio: MediaFile | null;
    image: MediaFile | null;
    orderId: string | null;
    customerId?: string | null;
    chatThreadId?: string | null;
    source?: OrderSource;
  },
  options: InboundOptions = {},
): Promise<Record<string, unknown>> {
  if (input.source && sourceScope.getStore() !== input.source) {
    const source = input.source;
    return sourceScope.run(source, () => handleInbound({ ...input, source }, options));
  }
  const scopeCustomerId = input.customerId?.trim() || options.customerId?.trim() || "";
  const scopeThreadId = input.chatThreadId?.trim() || options.chatThreadId?.trim() || "";
  if (Boolean(scopeCustomerId) !== Boolean(scopeThreadId)) {
    throw new HttpError(400, "customer_id and chat_thread_id must be provided together");
  }
  if (scopeCustomerId && scopeThreadId) {
    assertUuid(scopeCustomerId, "customer_id");
    assertUuid(scopeThreadId, "chat_thread_id");
    return runWithChatScope({ customerId: scopeCustomerId, chatThreadId: scopeThreadId }, () =>
      handleInboundScoped(input, { ...options, customerId: scopeCustomerId, chatThreadId: scopeThreadId }),
    );
  }
  return handleInboundScoped(input, options);
}

/**
 * Loads the customer's locked "/language" choice into the chat scope, and answers a "/language" message
 * itself so it never reaches the order pipeline or a model. Returns null for any other message.
 */
async function applyChatLanguage(shopId: string, text: string | null): Promise<Record<string, unknown> | null> {
  const scope = currentChatScope();
  const command = parseLanguageCommand(text);
  if (!scope?.customerId) {
    if (!command) return null;
    // No customer row to save to (guest): answer in the chosen language but say it is not saved.
    const language = command.kind === "set" ? command.language : DEFAULT_CHAT_LANGUAGE;
    const message = languageCommandReply(command, { language, locked: false }, false);
    return { command: "language", status: "ok", message, language, blocked: false };
  }
  let state: LanguageCommandState = { language: DEFAULT_CHAT_LANGUAGE, locked: false };
  try {
    state = (await loadCustomerLanguageState(scope.customerId, shopId)) ?? state;
  } catch (err) {
    // Best effort. Without the saved lock the message falls back to per-message detection.
    console.warn(`[chat-language] could not load customer language lock (is migration 032 applied?): ${err instanceof Error ? err.message : "unknown"}`);
  }
  scope.lockedLanguage = state.locked ? state.language : null;
  if (!command) return null;
  if (command.kind === "set") await saveCustomerLanguage(scope.customerId, shopId, command.language);
  if (command.kind === "auto") await saveCustomerLanguage(scope.customerId, shopId, null);
  const language = command.kind === "set" ? command.language : state.language;
  scope.lockedLanguage = command.kind === "set" ? command.language : command.kind === "auto" ? null : scope.lockedLanguage;
  const message = languageCommandReply(command, { language, locked: scope.lockedLanguage != null });
  return { command: "language", status: "ok", message, language, language_locked: scope.lockedLanguage != null, blocked: false };
}

async function handleInboundScoped(
  input: {
    shopId: string;
    text: string | null;
    audio: MediaFile | null;
    image: MediaFile | null;
    orderId: string | null;
  },
  options: InboundOptions,
): Promise<Record<string, unknown>> {
  const shop = await loadShop(input.shopId);
  await ensureUploadFixtures().catch(() => undefined);
  if (input.orderId) assertUuid(input.orderId, "order_id");
  const languageReply = await applyChatLanguage(shop.id, input.text);
  if (languageReply) return languageReply;
  try {
    const read = await readInbound({ text: input.text, audio: input.audio, image: input.image });
    if (!read.text.trim()) return saveUnreadable(shop, read.format, read.uploadPath, "");
    let text = read.text;
    let mixed: MixedQuestion[] = [];
    // "maine udhaar chuka diya": tells the owner, never changes the ledger or starts an order.
    const udhaarPaid = detectUdhaarPaidClaim(text);
    if (udhaarPaid) return replyToUdhaarPaidClaim(shop, udhaarPaid, text);
    // "No, check the image once again": never an item name. Re-reads the saved photo or asks what is wrong.
    if (read.format !== "image" && detectRecheckRequest(text)) {
      const open = input.orderId ? await loadOrderRow(input.orderId) : null;
      if (input.orderId && (!open || String(open.shop_id) !== shop.id)) throw new HttpError(404, "Order not found");
      if (open) await assertOrderInChatScope(open);
      return recheckPhoto(shop, open, text, options);
    }
    if (!input.orderId) {
      // "payment kar diya" after the bill is held is about that bill. It never starts an order or asks a name.
      if (isPaymentClaimText(text)) return replyToPaymentClaim(shop, null, text);
      const split = await splitCounterQuestions(text);
      if (split.questions.length > 0 && !split.orderText) return answerCounterQuestions(shop, null, text, split.questions);
      const offer = await liveAddOffer(shop, null, text);
      if (offer) return addOfferedProduct(shop, null, text, offer, options);
      if (split.questions.length > 0) {
        mixed = split.questions;
        text = split.orderText;
      }
      return withMixedAnswers(shop, mixed, () => startOrder(shop, read.format, text, read.uploadPath, options));
    }
    const existing = await loadOrderRow(input.orderId);
    if (!existing || String(existing.shop_id) !== shop.id) throw new HttpError(404, "Order not found");
    await assertOrderInChatScope(existing);
    const status = String(existing.status) as OrderStatus;
    if (isPaymentClaimText(text) && CLAIM_STATES.has(status)) return replyToPaymentClaim(shop, existing, text);
    // A name reply is never a question, whatever words it contains ("Dara Singh", "Kitna Ram").
    const split = status === "needs_name" ? { orderText: text, questions: [] as MixedQuestion[] } : await splitCounterQuestions(text);
    if (split.questions.length > 0 && !split.orderText) return answerCounterQuestions(shop, existing, text, split.questions);
    const offer = await liveAddOffer(shop, existing, text);
    if (offer) return addOfferedProduct(shop, existing, text, offer, options);
    // A mixed message runs the order part through the normal flow, then the answers are appended.
    // States that take no order text keep their existing 409.
    if (split.questions.length > 0 && ACTIVE_ORDER_STATES.has(status)) {
      mixed = split.questions;
      text = split.orderText;
    }
    if (status === "needs_name") return withMixedAnswers(shop, mixed, () => continueName(shop, existing, text, options));
    if (status === "needs_clarification") {
      return withMixedAnswers(shop, mixed, () => continueClarification(shop, existing, text, options));
    }
    if (status === "confirming_done") {
      return withMixedAnswers(shop, mixed, () => continueConfirmingDone(shop, existing, text, options));
    }
    if (status === "awaiting_payment_choice") {
      return withMixedAnswers(shop, mixed, () => continuePaymentChoice(shop, existing, text, options));
    }
    throw new HttpError(409, "This order is not waiting for an answer.");
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError || err instanceof HttpError || err instanceof ReadInputError || err instanceof CatalogueError) {
      throw err;
    }
    if (err instanceof MediaReadError) return saveUnreadable(shop, err.format, err.uploadPath, "");
    if (isSieOutage(err)) return saveUnreadable(shop, input.audio ? "voice" : input.image ? "image" : "text", null, input.text ?? "");
    throw err;
  }
}

/** Order states where a photo can be read again on the customer's say-so. */
const RECHECK_STATES = new Set<string>(["needs_clarification", "confirming_done", "awaiting_payment_choice"]);

/**
 * The customer says the bot misread their photo. When the order came from a saved photo, the photo is read
 * again (every turn of the page, no model guessing) and the cart is rebuilt from that read, then the usual
 * "anything else, or the bill?" confirmation follows. Otherwise the bot asks what is wrong. The sentence is
 * never matched as a product.
 */
async function recheckPhoto(
  shop: ShopRow,
  given: Row | null,
  text: string,
  options: InboundOptions,
): Promise<Record<string, unknown>> {
  let order = given;
  if (!order) {
    const scope = currentChatScope();
    if (scope) {
      const latest = await query(
        `SELECT id, shop_id, status, language, input_format, raw_text, upload_path, customer_id, chat_thread_id
         FROM orders WHERE shop_id = $1 AND chat_thread_id = $2 ORDER BY created_at DESC, id DESC LIMIT 1`,
        [shop.id, scope.chatThreadId],
      );
      if (latest[0] && RECHECK_STATES.has(String(latest[0].status))) order = latest[0];
    }
  }
  const sessionProfile = await scopedCustomerProfile(shop.id);
  const language = order
    ? await turnLanguage(order, text)
    : resolveReplyLanguage({ latest: text, saved: sessionProfile?.language, locked: currentChatScope()?.lockedLanguage });
  const canReread =
    order != null && RECHECK_STATES.has(String(order.status)) && String(order.input_format) === "image" && Boolean(order.upload_path);
  let askUnclear = false;
  if (order && canReread) {
    let reread = "";
    try {
      reread = await rereadStoredPhoto(String(order.upload_path));
    } catch (err) {
      if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
      if (!isSieOutage(err)) throw err;
    }
    if (reread) {
      let extraction: Extraction | null = null;
      try {
        extraction = await extractOrder(reread, {
          onStatus: options.onStatus,
          preferredLanguage: sessionProfile?.language ?? language,
          rulesAreConfident: (lines) => rulesMatchConfidently(shop.id, lines.map((line) => line.phrase), query),
        });
      } catch (err) {
        if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
        if (!isSieOutage(err)) throw err;
      }
      if (extraction && extraction.lines.length > 0) {
        const drafts = await draftsFromExtraction(shop.id, { ...extraction, language }, options);
        return saveSettled(
          shop,
          {
            orderId: String(order.id),
            format: "image",
            text: reread,
            uploadPath: String(order.upload_path),
            language,
            customerName: null,
            extraction: { ...extraction, language },
            drafts,
            keepRaw: true,
            rebuiltFromPhoto: true,
          },
          options,
        );
      }
    }
    askUnclear = true;
  }
  const templates = templatesFor(language);
  const body = askUnclear ? templates.recheckUnclear : templates.recheckAsk;
  const verdict: GuardVerdict = {
    label: "unavailable",
    categories: [],
    raw: "Fixed recheck copy. No model output to check.",
    numberCheck: { ok: true, reason: "ok" },
  };
  const reply: ComposedReply = { sent: { body, blocked: false, verdict }, blocked: [] };
  const orderId = order ? String(order.id) : null;
  await withTransaction(async (client) => {
    await insertMessage(client, {
      shopId: shop.id,
      orderId,
      direction: "in",
      audience: "customer",
      language,
      body: text,
      blocked: false,
      payload: { recheck: true },
      verdict: null,
    });
    const dto = orderId ? await orderDtoIn(client, orderId) : null;
    await saveReply(client, shop.id, orderId, language, reply, { ...(dto ?? { total_paise: 0, lines: [] }), recheck: true });
  });
  const dto = orderId ? await getOrder(orderId) : null;
  return { ...inboundBody(dto, reply), language };
}

const ACTIVE_ORDER_STATES = new Set<string>(["needs_name", "needs_clarification", "confirming_done", "awaiting_payment_choice"]);
/** Order states in which a stock answer may offer to add the product. needs_name / needs_clarification never do. */
const OFFER_ORDER_STATES = new Set<string>(["confirming_done", "awaiting_payment_choice", "held_for_counter", "paid"]);
/** States where an accepted offer reopens the same order. Held and paid bills are closed, so those start a new order. */
const OFFER_REOPEN_STATES = new Set<string>(["confirming_done", "awaiting_payment_choice"]);

/** A bare yes only accepts the add offer this long after it was made. */
const ADD_OFFER_TTL_MINUTES = 10;

type AddOffer = { productId: string; sku: string; name: string; qty: number; language: LanguageId | null };

/**
 * Pure rules, no network, for ordinary orders. Mixed messages are cut first (detectQuestion returns
 * 'order' for them). Only a single fragment the rules call 'maybe' may cost one model call.
 */
async function splitCounterQuestions(text: string): Promise<{ orderText: string; questions: MixedQuestion[] }> {
  const split = splitMixed(text);
  if (split.questions.length > 0) return split;
  if (detectQuestion(text).verdict !== "maybe") return split;
  const verdict = await classifyQuestionWithModel(text);
  if (verdict.verdict !== "question") return split;
  return { orderText: "", questions: [{ intent: verdict.intent, phrase: verdict.phrase, fragment: text }] };
}

/** Facts and fixed copy for each question, read-only. One in-stock stock answer may carry the add offer. */
async function questionAnswers(
  shop: ShopRow,
  order: Row | null,
  language: LanguageId,
  questions: MixedQuestion[],
  allowOffer: boolean,
): Promise<{ body: string; offer: AddOffer | null }> {
  const scope = currentChatScope();
  const profile = allowOffer ? await scopedCustomerProfile(shop.id) : null;
  const offerStatusOk = !order || OFFER_ORDER_STATES.has(String(order.status));
  const parts: string[] = [];
  let offer: AddOffer | null = null;
  for (const question of questions) {
    // Order status is this chat's order when there is one, else the customer's latest order. Without a signed-in scope only the checked order id is read.
    const orderScope =
      question.intent === "udhaar_balance"
        ? { customerId: scope?.customerId ?? null, orderId: null }
        : question.intent === "order_status"
        ? order
          ? { customerId: scope?.customerId ?? null, orderId: String(order.id) }
          : scope
            ? { customerId: scope.customerId }
            : { orderId: null }
        : { customerId: scope?.customerId ?? null, orderId: order ? String(order.id) : null };
    let facts: QuestionFacts = await answerQuestion({
      shopId: shop.id,
      intent: question.intent,
      phrase: question.phrase,
      language,
      scope: orderScope,
      query,
    });
    if (facts.kind === "stock" && facts.offerAdd) {
      const eligible = allowOffer && questions.length === 1 && Boolean(scope && profile?.name) && offerStatusOk;
      if (eligible) {
        offer = { productId: await productIdForSku(shop.id, facts.product.sku), sku: facts.product.sku, name: facts.product.name, qty: 1, language };
      } else {
        facts = { ...facts, offerAdd: false };
      }
    }
    if (facts.kind === "udhaar" && facts.balancePaise > 0) {
      // Pay link for the whole balance. A placeholder or empty UPI ID never produces a link.
      facts = upiVpaNeedsSetup(shop.upiVpa)
        ? { ...facts, payLink: null, payLater: true }
        : { ...facts, payLink: buildUpiLink(shop.upiVpa, facts.balancePaise, "Udhaar", shop.name), payLater: false };
    }
    parts.push(renderQuestionAnswer(language, facts));
  }
  return { body: parts.join(" "), offer };
}

async function productIdForSku(shopId: string, sku: string): Promise<string> {
  const rows = await query(`SELECT id FROM products WHERE shop_id = $1 AND sku = $2`, [shopId, sku]);
  return String(rows[0]?.id ?? "");
}

/** The customer asked something read-only. Nothing in orders, order_lines, products or stock_ledger changes. */
async function answerCounterQuestions(
  shop: ShopRow,
  order: Row | null,
  text: string,
  questions: MixedQuestion[],
): Promise<Record<string, unknown>> {
  const sessionProfile = await scopedCustomerProfile(shop.id);
  const language = replyLanguageFor(order, text, sessionProfile?.language);
  const answers = await questionAnswers(shop, order, language, questions, true);
  const verdict: GuardVerdict = {
    label: "unavailable",
    categories: [],
    raw: "Fixed question-answer copy. Facts come from read-only lookups, no model output to check.",
    numberCheck: { ok: true, reason: "ok" },
  };
  const reply: ComposedReply = { sent: { body: answers.body, blocked: false, verdict }, blocked: [] };
  const orderId = order ? String(order.id) : null;
  const first = questions[0]!;
  await withTransaction(async (client) => {
    await insertMessage(client, {
      shopId: shop.id,
      orderId,
      direction: "in",
      audience: "customer",
      language,
      body: text,
      blocked: false,
      payload: { question: { intent: first.intent, phrase: first.phrase } },
      verdict: null,
    });
    const dto = orderId ? await orderDtoIn(client, orderId) : null;
    await saveReply(client, shop.id, orderId, language, reply, {
      ...(dto ?? { total_paise: 0, lines: [] }),
      question: { intent: first.intent },
      ...(answers.offer
        ? { offer_add: { product_id: answers.offer.productId, sku: answers.offer.sku, qty: answers.offer.qty } }
        : {}),
    });
  });
  const dto = orderId ? await getOrder(orderId) : null;
  return { ...inboundBody(dto, reply), language, question: { intent: first.intent } };
}

/** Order part already ran. Add the answers to the reply the customer sees and to the saved outbound message. */
async function withMixedAnswers(
  shop: ShopRow,
  questions: MixedQuestion[],
  runOrder: () => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  if (questions.length === 0) return runOrder();
  const startedAt = (await query(`SELECT clock_timestamp() AS now`))[0]?.now;
  const result = await runOrder();
  const orderId = typeof result.order_id === "string" ? result.order_id : null;
  const order = orderId ? await loadOrderRow(orderId) : null;
  const language =
    currentChatScope()?.lockedLanguage ??
    (isLanguageId(String(result.language)) ? (result.language as LanguageId) : replyLanguageFor(order, "", null));
  const answers = await questionAnswers(shop, order, language, questions, false);
  if (!answers.body) return result;
  const scope = currentChatScope();
  if (orderId && scope) {
    // Only a reply written by this turn is edited. A blocked order reply leaves older messages alone.
    await query(
      `UPDATE messages SET body = body || ' ' || $2, payload = payload || $3::jsonb
       WHERE id = (
         SELECT id FROM messages
         WHERE order_id = $1 AND chat_thread_id = $4 AND direction = 'out' AND audience = 'customer'
           AND blocked = false AND created_at >= $5
         ORDER BY created_at DESC, id DESC LIMIT 1
       )`,
      [orderId, answers.body, JSON.stringify({ question: { intent: questions[0]!.intent } }), scope.chatThreadId, startedAt],
    );
  }
  return { ...result, message: `${String(result.message ?? "")} ${answers.body}`.trim(), question: { intent: questions[0]!.intent } };
}

/**
 * A bare "haan" answers the add offer only when the latest outbound message of this chat thread carries
 * payload.offer_add. Any other message in between makes that message no longer the latest, so the offer
 * lapses. Returns null (existing behaviour) when there is no live offer or it can no longer be honoured.
 */
async function liveAddOffer(shop: ShopRow, order: Row | null, text: string): Promise<AddOffer | null> {
  if (!isBareAffirmative(text)) return null;
  const scope = currentChatScope();
  if (!scope) return null;
  if (order && !OFFER_ORDER_STATES.has(String(order.status))) return null;
  const rows = await query(
    `SELECT payload, language FROM messages o
     WHERE chat_thread_id = $1 AND shop_id = $2 AND direction = 'out' AND audience = 'customer' AND blocked = false
       AND created_at > clock_timestamp() - make_interval(mins => $3::int)
       AND NOT EXISTS (
         SELECT 1 FROM messages i
         WHERE i.chat_thread_id = o.chat_thread_id AND i.direction = 'in' AND i.created_at > o.created_at
       )
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [scope.chatThreadId, shop.id, ADD_OFFER_TTL_MINUTES],
  );
  const payload = rows[0]?.payload as { offer_add?: { product_id?: unknown; sku?: unknown; qty?: unknown } } | null | undefined;
  const raw = payload?.offer_add;
  if (!raw || typeof raw.product_id !== "string" || typeof raw.sku !== "string" || !UUID_RE.test(raw.product_id)) return null;
  const product = await query(
    `SELECT id, name FROM products WHERE id = $1 AND shop_id = $2 AND active = true AND on_hand > 0`,
    [raw.product_id, shop.id],
  );
  if (product.length === 0) return null;
  const language = typeof rows[0]?.language === "string" && isLanguageId(rows[0].language) ? rows[0].language : null;
  return { productId: raw.product_id, sku: raw.sku, name: String(product[0]!.name), qty: 1, language };
}

/** Add exactly one of the offered product through the normal pinned-line path, so stock, price and status come from the usual code. */
async function addOfferedProduct(
  shop: ShopRow,
  order: Row | null,
  text: string,
  offer: AddOffer,
  options: InboundOptions,
): Promise<Record<string, unknown>> {
  const sessionProfile = await scopedCustomerProfile(shop.id);
  const reopen = order !== null && OFFER_REOPEN_STATES.has(String(order.status));
  const language = reopen
    ? await turnLanguage(order, text, sessionProfile?.language)
    : (currentChatScope()?.lockedLanguage ?? offer.language ?? replyLanguageFor(null, text, sessionProfile?.language));
  const drafts = reopen ? await loadDrafts(String(order.id)) : [];
  const lines = draftsAsExtracted(drafts);
  const same = lines.find((line) => line.pinnedProductId === offer.productId);
  if (same) {
    same.qty = (same.qty ?? 0) + offer.qty;
  } else {
    lines.push({ phrase: offer.name, gloss: offer.name, qty: offer.qty, unit: null, qtyUnclear: false, pinnedProductId: offer.productId });
  }
  const nextDrafts = await draftsFromLines(shop.id, lines, options);
  return saveSettled(
    shop,
    {
      orderId: reopen ? String(order.id) : null,
      format: "text",
      text,
      uploadPath: null,
      language,
      customerName: reopen ? null : (sessionProfile?.name ?? null),
      extraction: { customer_name: null, language, lines },
      drafts: nextDrafts,
      keepRaw: reopen,
    },
    options,
  );
}

/** Order states where a "I paid" message is a claim about a bill that is already closed, not an order step. */
const CLAIM_STATES = new Set<string>(["needs_name", "held_for_counter", "upi_draft", "confirmed", "paid", "rejected"]);
const CLAIM_BILL_STATES = new Set<string>(["held_for_counter", "upi_draft", "confirmed", "paid"]);

/**
 * The customer says they paid. Chat never marks anything paid: counter bills are paid at the counter,
 * UPI drafts are confirmed by the shop. The claim is stored on the inbound message (customer_says_paid)
 * so the owner can see it. Replies use the language of the bill, not the profile language.
 */
async function replyToPaymentClaim(
  shop: ShopRow,
  given: Row | null,
  text: string,
): Promise<Record<string, unknown>> {
  let order = given && CLAIM_BILL_STATES.has(String(given.status)) ? given : null;
  if (!order && !given) {
    const scope = currentChatScope();
    if (scope) {
      const latest = await query(
        `SELECT * FROM orders WHERE shop_id = $1 AND chat_thread_id = $2 ORDER BY created_at DESC, id DESC LIMIT 1`,
        [shop.id, scope.chatThreadId],
      );
      if (latest[0] && CLAIM_BILL_STATES.has(String(latest[0].status))) order = latest[0];
    }
  }
  const sessionProfile = await scopedCustomerProfile(shop.id);
  const language = order
    ? languageOf(order)
    : resolveReplyLanguage({ latest: text, saved: sessionProfile?.language, locked: currentChatScope()?.lockedLanguage });
  const templates = templatesFor(language);
  const status = order ? String(order.status) : "";
  const body = !order
    ? templates.paymentNoBill
    : status === "held_for_counter" || status === "confirmed"
      ? templates.paymentHeld
      : templates.paymentUpiPending;
  const verdict: GuardVerdict = {
    label: "unavailable",
    categories: [],
    raw: "Fixed payment-claim copy. No model output to check.",
    numberCheck: { ok: true, reason: "ok" },
  };
  const reply: ComposedReply = { sent: { body, blocked: false, verdict }, blocked: [] };
  const orderId = order ? String(order.id) : null;
  await withTransaction(async (client) => {
    await insertMessage(client, {
      shopId: shop.id,
      orderId,
      direction: "in",
      audience: "customer",
      language,
      body: text,
      blocked: false,
      payload: { payment_claim: true, customer_says_paid: Boolean(order) },
      verdict: null,
    });
    const dto = orderId ? await orderDtoIn(client, orderId) : null;
    await saveReply(client, shop.id, orderId, language, reply, {
      ...(dto ?? { total_paise: 0, lines: [] }),
      payment_claim: true,
      customer_says_paid: Boolean(order),
    });
  });
  const dto = orderId ? await getOrder(orderId) : null;
  return { ...inboundBody(dto, reply), language, payment_claim: true };
}

/**
 * The customer says they paid their udhaar. The owner gets an inbox message (and an action log line) so
 * they can check and record the payment. Nothing is written to customer_ledger and no order is touched,
 * so the balance stays the same until the owner confirms. A guest gets the login prompt and nothing is stored.
 */
const UDHAAR_CLAIM_WINDOW_MINUTES = 30;

async function replyToUdhaarPaidClaim(shop: ShopRow, claim: UdhaarPaidClaim, text: string): Promise<Record<string, unknown>> {
  const scope = currentChatScope();
  const sessionProfile = await scopedCustomerProfile(shop.id);
  const language = resolveReplyLanguage({ latest: text, saved: sessionProfile?.language, locked: scope?.lockedLanguage });
  const templates = templatesFor(language);
  if (!scope?.customerId) return { message: templates.qUdhaarLogin, language, blocked: false, udhaar_paid_claim: false };
  const amount = claim.amountPaise ? formatPaise(claim.amountPaise) : null;
  const names = await query(`SELECT name FROM customers WHERE id = $1 AND shop_id = $2`, [scope.customerId, shop.id]);
  const who = String(names[0]?.name ?? "").trim() || "A customer";
  const channel = sourceScope.getStore() ?? "web";
  const ownerBody = `${who} says they paid their udhaar${amount ? ` (${amount})` : ""} via ${channel}. Check your UPI or cash, then record the payment in Udhaar. Their balance has not changed.`;
  const verdict: GuardVerdict = {
    label: "unavailable",
    categories: [],
    raw: "Fixed udhaar paid-claim copy. No model output to check.",
    numberCheck: { ok: true, reason: "ok" },
  };
  const reply: ComposedReply = { sent: { body: templates.qUdhaarPaid(amount), blocked: false, verdict }, blocked: [] };
  // One owner alert per customer per window. The customer still gets the same reply each time.
  const recent = await query(
    `SELECT 1 FROM action_log WHERE shop_id = $1 AND action = 'udhaar_paid_claimed'
       AND detail->>'customer_id' = $2 AND created_at > now() - make_interval(mins => $3) LIMIT 1`,
    [shop.id, scope.customerId, UDHAAR_CLAIM_WINDOW_MINUTES],
  );
  const alreadyAlerted = recent.length > 0;
  await withTransaction(async (client) => {
    await insertMessage(client, {
      shopId: shop.id,
      orderId: null,
      direction: "in",
      audience: "customer",
      language,
      body: text,
      blocked: false,
      payload: { udhaar_paid_claim: true },
      verdict: null,
    });
    await saveReply(client, shop.id, null, language, reply, { total_paise: 0, lines: [], udhaar_paid_claim: true });
    if (alreadyAlerted) return;
    await insertMessage(client, {
      shopId: shop.id,
      orderId: null,
      direction: "in",
      audience: "owner",
      language: shop.ownerLanguage,
      body: ownerBody,
      blocked: false,
      payload: { udhaar_paid_claim: true, customer_id: scope.customerId, amount_paise: claim.amountPaise, channel },
      verdict: null,
    });
    await rowsOf(
      client,
      `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'agent', 'udhaar_paid_claimed', $2::jsonb)`,
      [shop.id, JSON.stringify({ customer_id: scope.customerId, amount_paise: claim.amountPaise, channel })],
    );
  });
  return { message: reply.sent.body, language, blocked: false, udhaar_paid_claim: true };
}

async function assertOrderInChatScope(order: Row): Promise<void> {
  const scope = currentChatScope();
  if (!scope) return;
  const orderCustomer = order.customer_id ? String(order.customer_id) : null;
  const orderThread = order.chat_thread_id ? String(order.chat_thread_id) : null;
  if (orderCustomer && orderCustomer !== scope.customerId) {
    throw new HttpError(404, "Order not found");
  }
  if (orderThread && orderThread !== scope.chatThreadId) {
    throw new HttpError(404, "Order not found");
  }
}

async function startOrder(
  shop: ShopRow,
  format: "text" | "voice" | "image",
  text: string,
  uploadPath: string | null,
  options: InboundOptions = {},
): Promise<Record<string, unknown>> {
  const sessionProfile = await scopedCustomerProfile(shop.id);
  let extraction: Extraction;
  try {
    extraction = await extractOrder(text, {
      onStatus: options.onStatus,
      preferredLanguage: sessionProfile?.language,
      rulesAreConfident: (lines) => rulesMatchConfidently(shop.id, lines.map((line) => line.phrase), query),
    });
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    if (isSieOutage(err)) return saveUnreadable(shop, format, uploadPath, text);
    throw err;
  }
  extraction = { ...extraction, language: replyLanguageFor(null, text, sessionProfile?.language) };
  const customerName = resolveOrderCustomerName(extraction.customer_name, sessionProfile?.name ?? null);
  if (!customerName) {
    return saveNeedsName(shop, format, text, uploadPath, extraction, options);
  }
  const drafts = await draftsFromExtraction(shop.id, extraction, options);
  return saveSettled(shop, {
    orderId: null,
    format,
    text,
    uploadPath,
    language: extraction.language,
    customerName,
    extraction: { ...extraction, customer_name: customerName },
    drafts,
  }, options);
}

async function continueName(
  shop: ShopRow,
  order: Row,
  text: string,
  options: InboundOptions = {},
): Promise<Record<string, unknown>> {
  const sessionProfile = await scopedCustomerProfile(shop.id);
  const language = await turnLanguage(order, text, sessionProfile?.language);
  let extraction: Extraction;
  if (isNonNameAnswer(text) && !sessionProfile?.name) {
    // "bill" / "nahi bas" is not a name: skip the model and ask again.
    extraction = { customer_name: null, language: language, lines: [] };
  } else try {
    extraction = await extractOrder(text, {
      allowBareName: true,
      onStatus: options.onStatus,
      preferredLanguage: sessionProfile?.language ?? language,
      rulesAreConfident: (lines) => rulesMatchConfidently(shop.id, lines.map((line) => line.phrase), query),
    });
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    if (isSieOutage(err)) return saveUnreadable(shop, "text", null, text, String(order.id));
    throw err;
  }
  const stored = await storedExtraction(String(order.id));
  const storedLines = stored?.lines ?? [];
  const customerName = resolveOrderCustomerName(
    extraction.customer_name ?? spokenName(String(order.raw_text ?? ""), storedLines) ?? spokenName(text, extraction.lines),
    sessionProfile?.name ?? null,
  );
  if (!customerName) {
    const facts = await factsWithCatalogue(shop.id, language, "needs_name", [], 0);
    const reply = await composeReplyWithStatus(facts, options);
    await withTransaction(async (client) => {
      await insertThreadOn(client, String(order.id), shop.id, text, extraction, reply, {
        status: "needs_name",
        total_paise: 0,
        lines: [],
        line_ids: [],
      });
    });
    const dto = await getOrder(String(order.id));
    return inboundBody(dto, reply);
  }
  const lines = mergeFollowUp(storedLines, extraction.lines, text);
  if (lines.length === 0) {
    const facts = await factsWithCatalogue(shop.id, language, "ask_list", [], 0);
    const reply = await composeReplyWithStatus(facts, options);
    await withTransaction(async (client) => {
      const customerId = await customerIdFor(client, shop.id, customerName, language);
      await rowsOf(
        client,
        `UPDATE orders SET customer_id = $2, chat_thread_id = COALESCE($3, chat_thread_id),
           status = 'needs_clarification', language = $4 WHERE id = $1`,
        [order.id, customerId, scopedChatThreadId(), language],
      );
      await insertThreadOn(client, String(order.id), shop.id, text, extraction, reply, null);
    });
    return inboundBody(await getOrder(String(order.id)), reply);
  }
  const drafts = await draftsFromLines(shop.id, lines, options);
  return saveSettled(
    shop,
    {
      orderId: String(order.id),
      format: String(order.input_format) as "text" | "voice" | "image",
      text,
      uploadPath: null,
      language,
      customerName,
      extraction: { ...extraction, customer_name: customerName },
      drafts,
      keepRaw: true,
    },
    options,
  );
}

/**
 * The cart line a customer's words point at. Accepted lines match on their product's name and aliases,
 * pending lines on what the customer said plus the products offered. Later lines win ties.
 */
async function findCartLine(drafts: DraftLine[], target: string): Promise<DraftLine | null> {
  const ids = [...new Set(drafts.map((line) => line.productId).filter((id): id is string => Boolean(id)))];
  const rows = ids.length > 0 ? await query(`SELECT id, aliases FROM products WHERE id = ANY($1::uuid[])`, [ids]) : [];
  const aliasesById = new Map(rows.map((row) => [String(row.id), textArray(row.aliases)]));
  let best: { line: DraftLine; score: number } | null = null;
  drafts.forEach((line, index) => {
    const pending = line.decision === "ask" || line.decision === "no_match";
    const aliases = line.productId
      ? aliasesById.get(line.productId) ?? []
      : [line.rawPhrase, ...line.candidates.flatMap((candidate) => [candidate.name, ...candidate.aliases])];
    const score = bestAliasScore(target, {
      id: line.id ?? String(index),
      sku: line.sku ?? "",
      name: line.productName ?? (pending ? line.rawPhrase : ""),
      aliases,
    });
    if (score + 1e-9 < 0.55) return;
    if (!best || score + 1e-9 >= best.score) best = { line, score };
  });
  return best ? (best as { line: DraftLine }).line : null;
}

/**
 * Plain-word cart edits: "2 kar do", "make it 2", "lux 2 kar do", "ek aur", "aur ek maggi" change a line's
 * count (the named line, else the pending one, else the newest); during a which-one question "dudh hata do"
 * removes that line and "remove the soap" drops the pending line with no option chosen. Returns null when the
 * text is not an edit, or names nothing in the cart, so the normal flow still runs.
 */
async function applyCartEdits(
  shop: ShopRow,
  order: Row,
  text: string,
  language: LanguageId,
  drafts: DraftLine[],
  options: InboundOptions,
  pending?: DraftLine,
): Promise<Record<string, unknown> | null> {
  if (drafts.length === 0) return null;
  let next: DraftLine[] | null = null;
  const qtyEdit = parseQtyEdit(text);
  if (qtyEdit) {
    // "2" answering "kitne chahiye?" is the quantity answer, not an edit.
    if (pending?.matchReason.includes("quantity unclear") && !qtyEdit.target) return null;
    const line = qtyEdit.target
      ? await findCartLine(drafts, qtyEdit.target)
      : (pending ?? [...drafts].reverse().find((item) => item.decision !== "no_match") ?? null);
    if (!line && !qtyEdit.target) return null;
    if (!(qtyEdit.qty > 0 && qtyEdit.qty <= 10000)) return null;
    if (line) {
      const qty = qtyEdit.kind === "add" ? Math.max(line.qty, 0) + qtyEdit.qty : qtyEdit.qty;
      if (!(qty > 0 && qty <= 10000)) return null;
      next = drafts.map((item) => (item === line ? { ...item, qty } : item));
    } else {
      // "maggi 3 kar do" with no maggi in the cart: it is a new line of 3, matched like any other item.
      const added = await draftsFromLines(
        shop.id,
        [{ phrase: qtyEdit.target, gloss: qtyEdit.target, qty: qtyEdit.qty, unit: null, qtyUnclear: false }],
        options,
      );
      next = [...drafts, ...added];
    }
  } else if (pending || !hasAdditiveCue(text)) {
    const targets = parseRemoveTargets(text);
    if (targets) {
      let remaining = drafts;
      if (targets.length === 0) {
        if (!pending) return null;
        remaining = drafts.filter((item) => item !== pending);
      } else {
        for (const target of targets) {
          const line = await findCartLine(remaining, target);
          if (!line) return null;
          remaining = remaining.filter((item) => item !== line);
        }
      }
      next = remaining;
    }
  }
  if (!next) return null;
  return saveSettled(
    shop,
    {
      orderId: String(order.id),
      format: "text",
      text,
      uploadPath: null,
      language,
      customerName: null,
      extraction: { customer_name: null, language, lines: [] },
      drafts: await applyStockToDrafts(shop.id, next),
      keepRaw: true,
    },
    options,
  );
}

async function continueClarification(
  shop: ShopRow,
  order: Row,
  text: string,
  options: InboundOptions = {},
): Promise<Record<string, unknown>> {
  const language = await turnLanguage(order, text);
  const drafts = await loadDrafts(String(order.id));
  const pendingLines = drafts.filter((line) => line.decision === "ask" || line.decision === "no_match");
  let pending = pendingLines[0];
  // Several open questions: an answer that names one of the offered products answers that question.
  if (pending && pendingLines.length > 1 && !chooseCandidate(text, pending.candidates)) {
    const other = pendingLines.find((line) => line !== pending && line.decision === "ask" && chooseCandidate(text, line.candidates));
    if (other) pending = other;
  }
  if (!pending) {
    return saveSettled(
      shop,
      {
        orderId: String(order.id),
        format: "text",
        text,
        uploadPath: null,
        language: language,
        customerName: null,
        extraction: { customer_name: null, language: language, lines: [] },
        drafts,
        keepRaw: true,
      },
      options,
    );
  }
  // Edits during a pending question ("ek maggi aur add karo", "dudh hata do", "remove the soap") change the
  // cart, then the question is asked again if it is still open.
  const edited = await applyCartEdits(shop, order, text, language, drafts, options, pending);
  if (edited) return edited;
  // "Did you mean Maggi 12-pack?" answered with a bare yes accepts that one suggestion.
  const confirmed = confirmedSuggestion(text, pending);
  if (confirmed) {
    const accepted = await acceptCandidate(pending, confirmed);
    if (accepted) {
      const next = drafts.map((line) => (line.id === pending.id ? { ...accepted, id: line.id } : line));
      return saveSettled(
        shop,
        {
          orderId: String(order.id),
          format: "text",
          text,
          uploadPath: null,
          language: language,
          customerName: null,
          extraction: { customer_name: null, language: language, lines: [] },
          drafts: await applyStockToDrafts(shop.id, next),
          keepRaw: true,
        },
        options,
      );
    }
  }
  // Finish / abandon / stop-word-only answers never become a product name.
  const action = decideClarificationAction(text, drafts, String(pending.id));
  if (action.kind !== "resolve") {
    if (action.kind === "close") {
      await withTransaction((client) => rowsOf(client, `DELETE FROM order_lines WHERE id = $1`, [pending.id]));
      return closeBillToPayment(shop, order, text, options, skippedPhraseFor(text, pending.rawPhrase));
    }
    return saveSettled(
      shop,
      {
        orderId: String(order.id),
        format: "text",
        text,
        uploadPath: null,
        language: language,
        customerName: null,
        extraction: { customer_name: null, language: language, lines: [] },
        drafts: await applyStockToDrafts(shop.id, drafts.filter((line) => line.id !== pending.id)),
        keepRaw: true,
        skippedPhrase: skippedPhraseFor(text, pending.rawPhrase),
      },
      options,
    );
  }
  const resolved = await resolvePending(shop.id, pending, text);
  const duplicate =
    resolved.productId != null &&
    resolved.decision !== "ask" &&
    resolved.decision !== "no_match" &&
    drafts.some((line) => line !== pending && line.productId === resolved.productId);
  // The answer names a product that is already in the cart: never add it twice, ask the question again.
  const next = duplicate ? drafts : drafts.map((line) => (line.id === pending.id ? { ...resolved, id: line.id } : line));
  const restocked = await applyStockToDrafts(shop.id, next);
  return saveSettled(
    shop,
    {
      orderId: String(order.id),
      format: "text",
      text,
      uploadPath: null,
      language: language,
      customerName: null,
      extraction: { customer_name: null, language: language, lines: [] },
      drafts: restocked,
      keepRaw: true,
    },
    options,
  );
}

/**
 * Items settled: ask "Anything else?" before the bill.
 * Done / no → close bill (awaiting_payment_choice + PayChoice).
 * Clear pay keyword → close bill then pay.
 * Otherwise merge more items / cart edits via saveSettled.
 */
async function continueConfirmingDone(
  shop: ShopRow,
  order: Row,
  text: string,
  options: InboundOptions = {},
): Promise<Record<string, unknown>> {
  const payMethod = paymentMethodFromText(text);
  if (isDoneOrderingText(text) || payMethod) {
    const closed = await closeBillToPayment(shop, order, text, options);
    if (payMethod && !isDoneOrderingText(text)) {
      return payOrder(String(order.id), payMethod);
    }
    return closed;
  }

  const language = await turnLanguage(order, text);
  const drafts = await loadDrafts(String(order.id));
  if (isBareAffirmative(text)) {
    // "yes" to "anything else?" carries no item: ask what, add nothing, stay in confirming_done.
    return askWhatElse(shop, order, text, language, drafts, options);
  }
  const structuralEdit =
    isClearOosText(text) || isRemoveLineText(text) || isSubstituteText(text);

  const edited = await applyCartEdits(shop, order, text, language, drafts, options);
  if (edited) return edited;

  const sessionProfile = await scopedCustomerProfile(shop.id);
  let extraction: Extraction;
  try {
    extraction = await extractOrder(text, {
      onStatus: options.onStatus,
      preferredLanguage: sessionProfile?.language ?? language,
      rulesAreConfident: (lines) => rulesMatchConfidently(shop.id, lines.map((line) => line.phrase), query),
    });
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    if (isSieOutage(err)) return saveUnreadable(shop, "text", null, text, String(order.id));
    throw err;
  }

  const baseStored = drafts.length > 0 ? draftsAsExtracted(drafts) : ((await storedExtraction(String(order.id)))?.lines ?? []);

  if (extraction.lines.length === 0 && !structuralEdit) {
    const totals = totalsOf(drafts);
    const facts = baseFacts(
      language,
      "ask_anything_else",
      await replyLinesWithSubstitutes(shop.id, drafts),
      totals.total,
    );
    const reply = await composeReplyWithStatus(facts, options);
    const body = `${reply.sent.body} ${templatesFor(language).addMore}`;
    const patched = { ...reply, sent: { ...reply.sent, body } };
    await withTransaction(async (client) => {
      await insertThreadOn(
        client,
        String(order.id),
        shop.id,
        text,
        extraction,
        patched,
        {
          ...(await orderDtoIn(client, String(order.id))),
          line_ids: drafts.map((line) => line.id).filter((id): id is string => Boolean(id)),
        },
      );
    });
    return inboundBody(await getOrder(String(order.id)), patched);
  }

  const lines = applyMidCheckoutEdits({
    stored: baseStored,
    follow: extraction.lines,
    drafts: drafts.map((line) => ({
      decision: line.decision,
      rawPhrase: line.rawPhrase,
      productName: line.productName,
    })),
    text,
  });
  const nextDrafts = await draftsFromLines(shop.id, lines, options);
  return saveSettled(
    shop,
    {
      orderId: String(order.id),
      format: "text",
      text,
      uploadPath: null,
      language,
      customerName: null,
      extraction,
      drafts: nextDrafts,
      keepRaw: true,
    },
    options,
  );
}

async function askWhatElse(
  shop: ShopRow,
  order: Row,
  text: string,
  language: LanguageId,
  drafts: DraftLine[],
  options: InboundOptions,
): Promise<Record<string, unknown>> {
  const totals = totalsOf(drafts);
  const facts = baseFacts(language, "ask_anything_else", await replyLinesWithSubstitutes(shop.id, drafts), totals.total);
  const reply = await composeReplyWithStatus(facts, options);
  const patched = { ...reply, sent: { ...reply.sent, body: templatesFor(language).askWhatElse } };
  const extraction: Extraction = { customer_name: null, language, lines: [] };
  await withTransaction(async (client) => {
    await insertThreadOn(client, String(order.id), shop.id, text, extraction, patched, {
      ...(await orderDtoIn(client, String(order.id))),
      line_ids: drafts.map((line) => line.id).filter((id): id is string => Boolean(id)),
    });
  });
  return inboundBody(await getOrder(String(order.id)), patched);
}

/** Move confirming_done → awaiting_payment_choice and narrate the bill + pay prompt. */
async function closeBillToPayment(
  shop: ShopRow,
  order: Row,
  text: string,
  options: InboundOptions = {},
  skippedPhrase: string | null = null,
): Promise<Record<string, unknown>> {
  const language = await turnLanguage(order, text);
  const drafts = await loadDrafts(String(order.id));
  const totals = totalsOf(drafts);
  const facts = baseFacts(
    language,
    "payment_choice",
    await replyLinesWithSubstitutes(shop.id, drafts),
    totals.total,
  );
  const reply = withSkippedNotice(await composeReplyWithStatus(facts, options), language, skippedPhrase);
  await withTransaction(async (client) => {
    await rowsOf(
      client,
      `UPDATE orders SET status = 'awaiting_payment_choice', subtotal_paise = $2, total_paise = $3 WHERE id = $1`,
      [order.id, totals.subtotal, totals.total],
    );
    await insertThreadOn(
      client,
      String(order.id),
      shop.id,
      text,
      { customer_name: null, language, lines: [] },
      reply,
      {
        ...(await orderDtoIn(client, String(order.id))),
        status: "awaiting_payment_choice",
        subtotal_paise: totals.subtotal,
        total_paise: totals.total,
        line_ids: drafts.map((line) => line.id).filter((id): id is string => Boolean(id)),
        bill_closed: true,
      },
    );
  });
  return inboundBody(await getOrder(String(order.id)), reply);
}

/**
 * Bill is ready but unpaid: pay, mind-change/reopen, or mid-cart add/remove/qty/OOS edits.
 * Counter PayChoice buttons call payOrder via /payment (payMethodFromChoice) — structured.
 * Free text uses resolvePayStepTextIntent: cart edit / reopen beat payment keywords.
 */
async function continuePaymentChoice(
  shop: ShopRow,
  order: Row,
  text: string,
  options: InboundOptions = {},
): Promise<Record<string, unknown>> {
  const intent = resolvePayStepTextIntent(text);
  if (intent.kind === "pay") return payOrder(String(order.id), intent.method);

  const language = await turnLanguage(order, text);
  const drafts = await loadDrafts(String(order.id));
  const totals = totalsOf(drafts);
  const structuralEdit =
    isClearOosText(text) || isRemoveLineText(text) || isSubstituteText(text);

  if (intent.kind === "reopen" && !structuralEdit) {
    const facts = baseFacts(
      language,
      "payment_choice",
      await replyLinesWithSubstitutes(shop.id, drafts),
      totals.total,
    );
    const reply = await composeReplyWithStatus(facts, options);
    const body = `${reply.sent.body} ${templatesFor(language).billStillOpen}`;
    const patched = { ...reply, sent: { ...reply.sent, body } };
    await withTransaction(async (client) => {
      await insertThreadOn(
        client,
        String(order.id),
        shop.id,
        text,
        { customer_name: null, language, lines: [] },
        patched,
        {
          ...(await orderDtoIn(client, String(order.id))),
          line_ids: drafts.map((line) => line.id).filter((id): id is string => Boolean(id)),
          cart_reopened: true,
          mind_change: true,
        },
      );
    });
    return inboundBody(await getOrder(String(order.id)), patched);
  }

  const edited = await applyCartEdits(shop, order, text, language, drafts, options);
  if (edited) return edited;

  const sessionProfile = await scopedCustomerProfile(shop.id);
  let extraction: Extraction;
  try {
    extraction = await extractOrder(text, {
      onStatus: options.onStatus,
      preferredLanguage: sessionProfile?.language ?? language,
      rulesAreConfident: (lines) => rulesMatchConfidently(shop.id, lines.map((line) => line.phrase), query),
    });
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    if (isSieOutage(err)) return saveUnreadable(shop, "text", null, text, String(order.id));
    throw err;
  }

  // Current order_lines are the cart — not the first inbound extraction (that reverts prior edits).
  const baseStored = drafts.length > 0 ? draftsAsExtracted(drafts) : ((await storedExtraction(String(order.id)))?.lines ?? []);

  if (extraction.lines.length === 0 && !structuralEdit) {
    const facts = baseFacts(
      language,
      "payment_choice",
      await replyLinesWithSubstitutes(shop.id, drafts),
      totals.total,
    );
    const reply = await composeReplyWithStatus(facts, options);
    const body = `${reply.sent.body} ${templatesFor(language).payAddRemove}`;
    const patched = { ...reply, sent: { ...reply.sent, body } };
    await withTransaction(async (client) => {
      await insertThreadOn(
        client,
        String(order.id),
        shop.id,
        text,
        extraction,
        patched,
        {
          ...(await orderDtoIn(client, String(order.id))),
          line_ids: drafts.map((line) => line.id).filter((id): id is string => Boolean(id)),
        },
      );
    });
    return inboundBody(await getOrder(String(order.id)), patched);
  }

  const lines = applyMidCheckoutEdits({
    stored: baseStored,
    follow: extraction.lines,
    drafts: drafts.map((line) => ({
      decision: line.decision,
      rawPhrase: line.rawPhrase,
      productName: line.productName,
    })),
    text,
  });
  const nextDrafts = await draftsFromLines(shop.id, lines, options);
  return saveSettled(
    shop,
    {
      orderId: String(order.id),
      format: "text",
      text,
      uploadPath: null,
      language,
      customerName: null,
      extraction,
      drafts: nextDrafts,
      keepRaw: true,
    },
    options,
  );
}

function draftsAsExtracted(drafts: DraftLine[]): ExtractedLine[] {
  return drafts.map((line) => ({
    phrase: line.rawPhrase,
    gloss: line.productName ?? line.rawPhrase,
    qty: line.qty > 0 ? line.qty : 1,
    unit: null,
    qtyUnclear: false,
    // A line already matched stays on its product. Re-matching the old raw words after a later edit is how
    // "a dove soap" (answered Lux) turned back into a Dove-or-Lux question.
    pinnedProductId: line.productId && line.decision !== "ask" && line.decision !== "no_match" ? line.productId : null,
  }));
}

async function draftsFromExtraction(
  shopId: string,
  extraction: Extraction,
  options: InboundOptions = {},
): Promise<DraftLine[]> {
  return draftsFromLines(shopId, extraction.lines, options);
}

/**
 * What a clarification answer means for the pending line.
 * close: customer is done, items exist and nothing else is pending, so bill.
 * drop: remove the pending line and keep going (abandon, filler, or a bare "no" rejecting the suggestion).
 * resolve: treat the text as a product answer.
 */
export function decideClarificationAction(
  text: string,
  drafts: Array<{ id?: unknown; decision: string }>,
  pendingId: string,
): { kind: "close" | "drop" | "resolve" } {
  const finish = isFinishPhrase(text);
  if (!finish && !isAbandonPhrase(text) && !isFillerOnly(text)) return { kind: "resolve" };
  const remaining = drafts.filter((line) => String(line.id) !== pendingId);
  const stillPending = remaining.some((line) => line.decision === "ask" || line.decision === "no_match");
  const hasItems = remaining.some((line) => line.decision === "accept" || line.decision === "part_fill");
  // A bare "no" answers "did you mean X?"; it rejects the suggestion and must not close the bill.
  if (finish && !isBareNegation(text) && hasItems && !stillPending) return { kind: "close" };
  return { kind: "drop" };
}

/**
 * A finish phrase ("that is all") answered a pending which-one question. The line is dropped
 * (re-asking would trap a customer who wants to leave), but the customer is told so, never silently.
 * Abandon ("skip") and bare "no" are explicit rejections, so they get no notice.
 */
export function skippedPhraseFor(text: string, rawPhrase: string): string | null {
  if (!isFinishPhrase(text) || isBareNegation(text) || isAbandonPhrase(text)) return null;
  const phrase = rawPhrase.trim();
  return phrase ? phrase : null;
}

export function withSkippedNotice<T extends { sent: { body: string } }>(
  reply: T,
  language: LanguageId,
  skippedPhrase: string | null,
): T {
  if (!skippedPhrase) return reply;
  const body = `${reply.sent.body} ${templatesFor(language).skippedLine(skippedPhrase)}`;
  return { ...reply, sent: { ...reply.sent, body } };
}

/** Phrase is a finish/abandon phrase or only qty/unit stop words, so it cannot name a product. */
export function isFillerOnly(phrase: string): boolean {
  if (isFinishPhrase(phrase) || isAbandonPhrase(phrase)) return true;
  const tokens = normalizeCloseText(phrase).split(" ").filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => /^\d+$/.test(token) || isMatchStopword(token));
}

async function draftsFromLines(
  shopId: string,
  lines: ExtractedLine[],
  options: InboundOptions = {},
): Promise<DraftLine[]> {
  // Finish words / pure qty-unit filler are never product names.
  lines = lines.filter((line) => !isFillerOnly(line.phrase));
  options.onStatus?.(MATCHING_STATUS);
  const pending: Array<{ index: number; line: ExtractedLine; phrase: string }> = [];
  const pinned = new Map<string, NonNullable<Awaited<ReturnType<typeof loadProduct>>>>();
  for (const line of lines) {
    if (!line.pinnedProductId || pinned.has(line.pinnedProductId)) continue;
    const product = await loadProduct(line.pinnedProductId);
    if (product) pinned.set(line.pinnedProductId, product);
  }
  const drafts: Array<DraftLine | null> = lines.map((line, index) => {
    const kept = line.pinnedProductId ? pinned.get(line.pinnedProductId) : undefined;
    if (kept && line.qty != null && !line.qtyUnclear) {
      return {
        rawPhrase: line.phrase,
        qty: line.qty,
        fulfilledQty: 0,
        pricePaise: kept.pricePaise,
        lineTotalPaise: 0,
        matchConfidence: 1,
        matchReason: `kept ${kept.name}`,
        decision: "accept" as const,
        productId: kept.id,
        sku: kept.sku,
        productName: kept.name,
        candidates: [],
      };
    }
    if (line.qtyUnclear || line.qty == null) {
      return emptyDraft(line.phrase, "ask", "quantity unclear", 0);
    }
    pending.push({ index, line, phrase: matchText(line) });
    return null;
  });
  if (pending.length > 0) {
    const matched = await matchPhraseInputs(
      shopId,
      pending.map((row) => ({ phrase: row.phrase, normalized: row.line.normalized ? forMatchPhrase(row.line.normalized) : null })),
      query,
    );
    pending.forEach((row, matchIndex) => {
      drafts[row.index] = draftFromMatch(row.line, withPackSize(row.line.phrase, matched[matchIndex]!));
    });
  }
  return applyStockToDrafts(
    shopId,
    drafts.map((draft, index) => draft ?? emptyDraft(lines[index]!.phrase, "no_match", "no match", lines[index]!.qty ?? 0)),
  );
}

async function composeReplyWithStatus(facts: ReplyFacts, options: InboundOptions = {}): Promise<ComposedReply> {
  options.onStatus?.(REPLY_STATUS);
  return composeReply(facts);
}

/**
 * A phrase that states a pack size ("dozen ande", "6 wala", "5kg") picks the sibling of that size, so the shop
 * never asks "6 pack or 12 pack?" for it. Never crosses substitute groups and needs exactly one sibling of that size.
 */
function withPackSize(phrase: string, matched: PhraseMatch): PhraseMatch {
  if (matched.kind === "no_match") return matched;
  const anchor = matched.product ?? matched.candidates[0]?.product ?? null;
  const picked = pickByPackSize(phrase, anchor, matched.candidates);
  if (!picked || picked.id === matched.product?.id) return matched;
  return {
    kind: "matched",
    product: picked,
    confidence: Math.max(matched.confidence ?? 0, thresholds.acceptScore),
    reason: `pack size "${phrase}": ${picked.name}`,
    candidates: matched.candidates,
  };
}

function draftFromMatch(line: ExtractedLine, matched: PhraseMatch): DraftLine {
  const candidates = candidatesOf(matched.candidates);
  const qty = line.qty ?? 1;
  if (matched.kind === "no_match" || !matched.product) {
    return {
      rawPhrase: line.phrase,
      qty,
      fulfilledQty: 0,
      pricePaise: null,
      lineTotalPaise: null,
      matchConfidence: matched.confidence,
      matchReason: matched.kind === "ask" ? matched.reason : matched.reason,
      decision: matched.kind === "ask" ? "ask" : "no_match",
      productId: null,
      sku: null,
      productName: null,
      candidates,
    };
  }
  return {
    rawPhrase: line.phrase,
    qty: qtyFromPhraseWeight(line.phrase, matched.product.name, qty),
    fulfilledQty: 0,
    pricePaise: matched.product.pricePaise,
    lineTotalPaise: 0,
    matchConfidence: matched.confidence,
    matchReason: matched.reason,
    decision: "accept",
    productId: matched.product.id,
    sku: matched.product.sku,
    productName: matched.product.name,
    candidates,
  };
}

async function applyStockToDrafts(shopId: string, lines: DraftLine[]): Promise<DraftLine[]> {
  const ids = lines.map((line) => line.productId).filter((id): id is string => Boolean(id));
  const onHand = new Map<string, number>();
  if (ids.length > 0) {
    const rows = await query(`SELECT id, on_hand, price_paise, sku, name FROM products WHERE id = ANY($1::uuid[])`, [ids]);
    for (const row of rows) onHand.set(String(row.id), Number(row.on_hand ?? 0));
  }
  const stocked = lines.map((line) => {
    if (line.decision === "ask" || line.decision === "no_match" || !line.productId) return line;
    const stock = applyStock(onHand.get(line.productId) ?? 0, line.qty);
    const price = line.pricePaise;
    return {
      ...line,
      decision: stock.decision,
      fulfilledQty: stock.fulfilledQty,
      lineTotalPaise: price == null ? null : Math.round(stock.fulfilledQty * price),
      substitutes: undefined,
    };
  });
  return attachOosSubstitutes(shopId, stocked);
}

async function attachOosSubstitutes(shopId: string, lines: DraftLine[]): Promise<DraftLine[]> {
  const held = lines.filter((line) => line.decision === "hold" && line.productId);
  if (held.length === 0) return lines;

  const groups = await query(
    `SELECT DISTINCT substitute_group
     FROM products
     WHERE id = ANY($1::uuid[])
       AND substitute_group IS NOT NULL
       AND btrim(substitute_group) <> ''`,
    [held.map((line) => line.productId)],
  );
  const groupNames = groups
    .map((row) => String(row.substitute_group ?? "").trim().toLowerCase())
    .filter(Boolean);
  if (groupNames.length === 0) return lines;

  const catalogue = await query(
    `SELECT id, sku, name, substitute_group, on_hand
     FROM products
     WHERE shop_id = $1
       AND active = true
       AND (
         id = ANY($2::uuid[])
         OR (
           substitute_group IS NOT NULL
           AND lower(btrim(substitute_group)) = ANY($3::text[])
         )
       )`,
    [shopId, held.map((line) => line.productId), groupNames],
  );

  const suggestions = suggestOosSubstitutes({
    held: held.map((line) => ({ productId: line.productId!, sku: line.sku })),
    catalogue: catalogue.map((row) => ({
      id: String(row.id),
      sku: String(row.sku),
      name: String(row.name),
      substituteGroup: row.substitute_group == null ? null : String(row.substitute_group),
      onHand: Number(row.on_hand ?? 0),
    })),
  });

  return lines.map((line) => {
    if (line.decision !== "hold" || !line.productId) return line;
    const substitutes = suggestions.get(line.productId);
    return substitutes && substitutes.length > 0 ? { ...line, substitutes } : line;
  });
}

/**
 * The one product a pending line suggested, when the customer saw a yes/no question and answered with
 * a bare affirmative. Two or more suggested options stay a which-one question (null).
 */
export function confirmedSuggestion(
  text: string,
  line: { decision: string; matchReason: string; candidates: Candidate[] },
): Candidate | null {
  if (!isBareAffirmative(text) || line.decision !== "ask" || line.matchReason.includes("quantity unclear")) return null;
  const options = askOptions(line as DraftLine);
  if (options.length !== 1) return null;
  return line.candidates.find((candidate) => candidate.name === options[0]) ?? null;
}

async function acceptCandidate(line: DraftLine, chosen: Candidate): Promise<DraftLine | null> {
  const product = await loadProduct(chosen.productId);
  if (!product) return null;
  return {
    ...line,
    productId: product.id,
    sku: product.sku,
    productName: product.name,
    pricePaise: product.pricePaise,
    matchConfidence: chosen.score,
    matchReason: `customer confirmed ${product.name}`,
    decision: "accept",
    candidates: line.candidates,
  };
}

async function resolvePending(shopId: string, line: DraftLine, answer: string): Promise<DraftLine> {
  if (line.matchReason.includes("quantity unclear")) {
    const qty = await readQty(answer);
    if (qty == null) return line;
    const matched = await matchPhrase(shopId, line.rawPhrase, query);
    return draftFromMatch({ phrase: line.rawPhrase, gloss: null, qty, unit: null, qtyUnclear: false }, matched);
  }
  const chosen = chooseCandidate(answer, line.candidates);
  if (chosen) {
    const product = await loadProduct(chosen.productId);
    if (product) {
      return {
        ...line,
        productId: product.id,
        sku: product.sku,
        productName: product.name,
        pricePaise: product.pricePaise,
        matchConfidence: chosen.score,
        matchReason: `customer chose ${product.name}`,
        decision: "accept",
        candidates: line.candidates,
      };
    }
  }
  const phrase = line.decision === "no_match" ? answer.trim() : `${line.rawPhrase} ${answer.trim()}`;
  const matched = await matchPhrase(shopId, phrase, query);
  const draft = draftFromMatch(
    { phrase: line.rawPhrase, gloss: null, qty: line.qty > 0 ? line.qty : 1, unit: null, qtyUnclear: false },
    matched,
  );
  return { ...draft, rawPhrase: line.rawPhrase };
}

function chooseCandidate(answer: string, candidates: Candidate[]): Candidate | null {
  const text = norm(fromDevanagariDigits(answer));
  if (text.length < 2) return null;
  const hits = candidates.filter((candidate) => {
    const names = [candidate.name, candidate.sku, ...candidate.aliases].map(norm).filter((name) => name.length >= 3);
    return names.some((name) => text.includes(name) || (name.includes(text) && text.length >= 3));
  });
  return hits.length === 1 ? hits[0] : null;
}

async function readQty(answer: string): Promise<number | null> {
  const digit = fromDevanagariDigits(answer).match(/(\d+(?:\.\d+)?)/);
  if (digit) {
    const qty = Number(digit[1]);
    if (Number.isFinite(qty) && qty > 0 && qty <= 10000) return qty;
  }
  try {
    const extracted = await extractOrder(answer);
    const qty = extracted.lines.find((line) => line.qty != null && !line.qtyUnclear)?.qty ?? null;
    return qty;
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError || isSieOutage(err)) throw err;
    return null;
  }
}

async function saveNeedsName(
  shop: ShopRow,
  format: "text" | "voice" | "image",
  text: string,
  uploadPath: string | null,
  extraction: Extraction,
  options: InboundOptions = {},
): Promise<Record<string, unknown>> {
  const facts = await factsWithCatalogue(shop.id, extraction.language, "needs_name", [], 0);
  const reply = await composeReplyWithStatus(facts, options);
  const orderId = await withTransaction(async (client) => {
    const inserted = await rowsOf(
      client,
      `INSERT INTO orders (shop_id, customer_id, chat_thread_id, status, subtotal_paise, total_paise, input_format, language, raw_text, upload_path, source)
       VALUES ($1, $2, $3, 'needs_name', 0, 0, $4, $5, $6, $7, $8) RETURNING id`,
      [shop.id, scopedCustomerId(), scopedChatThreadId(), format, extraction.language, text, uploadPath, currentOrderSource()],
    );
    const id = String(inserted[0].id);
    await insertThreadOn(client, id, shop.id, text, extraction, reply, null);
    return id;
  });
  return inboundBody(await getOrder(orderId), reply);
}

async function saveSettled(
  shop: ShopRow,
  input: {
    orderId: string | null;
    format: "text" | "voice" | "image";
    text: string;
    uploadPath: string | null;
    language: LanguageId;
    customerName: string | null;
    extraction: Extraction;
    drafts: DraftLine[];
    keepRaw?: boolean;
    /** Unresolved line dropped by a finish phrase; the reply must say so. */
    skippedPhrase?: string | null;
    /** The cart was rebuilt from a re-read photo; the reply says so. */
    rebuiltFromPhoto?: boolean;
  },
  options: InboundOptions = {},
): Promise<Record<string, unknown>> {
  const status = input.drafts.length === 0 ? "needs_clarification" : statusFor(input.drafts);
  const totals = totalsOf(input.drafts);
  const pending = input.drafts.find((line) => line.decision === "ask" || line.decision === "no_match");
  const purpose: ReplyPurpose = input.drafts.length === 0 ? "ask_list" : purposeFor(status, pending);
  const facts =
    purpose === "ask_list"
      ? await factsWithCatalogue(
          shop.id,
          input.language,
          purpose,
          await replyLinesWithSubstitutes(shop.id, input.drafts),
          totals.total,
        )
      : baseFacts(input.language, purpose, await replyLinesWithSubstitutes(shop.id, input.drafts), totals.total);
  if (pending && (purpose === "ask_which" || purpose === "ask_qty" || purpose === "ask_rename")) {
    facts.ask = { phrase: pending.rawPhrase, options: purpose === "ask_which" ? askOptions(pending) : undefined };
  }
  let reply = withSkippedNotice(await composeReplyWithStatus(facts, options), input.language, input.skippedPhrase ?? null);
  if (input.rebuiltFromPhoto) {
    reply = { ...reply, sent: { ...reply.sent, body: `${reply.sent.body} ${templatesFor(input.language).recheckRebuilt}` } };
  }
  const orderId = await withTransaction(async (client) => {
    let id = input.orderId;
    const customerId = input.customerName
      ? await customerIdFor(client, shop.id, input.customerName, input.language)
      : scopedCustomerId();
    const chatThreadId = scopedChatThreadId();
    if (!id) {
      const inserted = await rowsOf(
        client,
        `INSERT INTO orders (shop_id, customer_id, chat_thread_id, status, subtotal_paise, total_paise, input_format, language, raw_text, upload_path, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          shop.id,
          customerId,
          chatThreadId,
          status,
          totals.subtotal,
          totals.total,
          input.format,
          input.language,
          input.text,
          input.uploadPath,
          currentOrderSource(),
        ],
      );
      id = String(inserted[0].id);
    } else {
      await rowsOf(
        client,
        `UPDATE orders SET customer_id = COALESCE($2, customer_id), chat_thread_id = COALESCE($3, chat_thread_id),
           status = $4, subtotal_paise = $5, total_paise = $6, language = $7
         WHERE id = $1`,
        [id, customerId, chatThreadId, status, totals.subtotal, totals.total, input.language],
      );
      // Always replace lines so mid-checkout remove / clear-OOS actually drops rows.
      await rowsOf(client, `DELETE FROM order_lines WHERE order_id = $1`, [id]);
      for (const line of input.drafts) line.id = await insertLine(client, id, line);
    }
    if (!id) throw new HttpError(500, "Order id was not created");
    if (!input.orderId) {
      for (const line of input.drafts) line.id = await insertLine(client, id, line);
    }
    await logMatches(client, shop.id, input.drafts);
    const dto = orderDtoFrom(id, status, null, input.language, input.keepRaw ? "" : input.text, input.uploadPath, totals, input.drafts);
    if (input.keepRaw) {
      const existing = await getOrder(id);
      if (existing) {
        dto.raw_text = existing.raw_text;
        dto.upload_path = existing.upload_path;
      }
    }
    await insertThreadOn(client, id, shop.id, input.text, input.extraction, reply, {
      ...dto,
      line_ids: input.drafts.map((line) => line.id).filter((lineId): lineId is string => Boolean(lineId)),
      pending_lines: input.drafts
        .filter((line) => line.decision === "ask" || line.decision === "no_match")
        .map((line) => ({
          line_id: line.id ?? null,
          phrase: line.rawPhrase,
          reason: line.matchReason,
          candidates: line.candidates,
        })),
    });
    return id;
  });
  return inboundBody(await getOrder(orderId), reply);
}

function statusFor(lines: DraftLine[]): OrderStatus {
  if (lines.some((line) => line.decision === "ask" || line.decision === "no_match")) return "needs_clarification";
  if (lines.some((line) => line.decision === "accept" || line.decision === "part_fill")) return "confirming_done";
  return "rejected";
}

function purposeFor(status: OrderStatus, pending: DraftLine | undefined): ReplyPurpose {
  if (status === "confirming_done") return "ask_anything_else";
  if (status === "awaiting_payment_choice") return "payment_choice";
  if (status === "rejected") return "rejected_stock";
  if (!pending) return "ask_list";
  if (pending.matchReason.includes("quantity unclear")) return "ask_qty";
  if (pending.decision === "no_match") return "ask_rename";
  return "ask_which";
}

const GENERIC_ASK_OPTIONS = 4;

function askOptions(line: DraftLine): string[] {
  const ranked = [...line.candidates].sort((a, b) => b.score - a.score);
  const top = ranked[0];
  const second = ranked[1];
  if (!top) return [];
  // A generic word ("atta", "dal") asks across its substitute group: list a few, not just the first two.
  if (line.matchReason.startsWith('generic "')) {
    const close = ranked.filter((row) => row.score + 1e-9 >= thresholds.askScore && top.score - row.score + 1e-9 < thresholds.acceptGap);
    if (close.length >= 2) return close.slice(0, GENERIC_ASK_OPTIONS).map((row) => row.name);
  }
  if (second && second.score + 1e-9 >= thresholds.askScore && top.score - second.score + 1e-9 < thresholds.acceptGap) {
    return [top.name, second.name];
  }
  if (top.score + 1e-9 < thresholds.acceptScore) return [top.name];
  return [top.name];
}

async function saveUnreadable(
  shop: ShopRow,
  format: "text" | "voice" | "image",
  uploadPath: string | null,
  text: string,
  orderId?: string,
): Promise<Record<string, unknown>> {
  // Match Counter extract: detect the inbound text first, then customer Settings.
  // Never use shops.owner_language here — that is Owner AI only (default Hindi).
  const sessionProfile = await scopedCustomerProfile(shop.id);
  const language = resolveReplyLanguage({ latest: text, saved: sessionProfile?.language, locked: currentChatScope()?.lockedLanguage });
  const body = fallbackBody(baseFacts(language, "unreadable", [], 0));
  const verdict = {
    label: "unavailable",
    categories: [],
    raw: "Guard skipped because SIE could not read the inbound message. No lines were invented.",
    numberCheck: { ok: true, reason: "ok" },
  };
  const id = await withTransaction(async (client) => {
    let idValue = orderId ?? null;
    if (!idValue) {
      const inserted = await rowsOf(
        client,
        `INSERT INTO orders (shop_id, customer_id, chat_thread_id, status, subtotal_paise, total_paise, input_format, language, raw_text, upload_path, source)
         VALUES ($1, $2, $3, 'rejected', 0, 0, $4, $5, $6, $7, $8) RETURNING id`,
        [shop.id, scopedCustomerId(), scopedChatThreadId(), format, language, text, uploadPath, currentOrderSource()],
      );
      idValue = String(inserted[0].id);
    }
    await insertMessage(client, {
      shopId: shop.id,
      orderId: idValue,
      direction: "in",
      audience: "customer",
      language,
      body: text || "(unreadable)",
      blocked: false,
      payload: { unreadable: true },
      verdict: null,
    });
    await insertMessage(client, {
      shopId: shop.id,
      orderId: idValue,
      direction: "out",
      audience: "customer",
      language,
      body,
      blocked: false,
      payload: { unreadable: true, total_paise: 0, lines: [] },
      verdict,
    });
    return idValue;
  });
  const order = await getOrder(id);
  return {
    order_id: id,
    status: order?.status ?? "rejected",
    language,
    message: body,
    blocked: false,
    order,
    // The message could not be read. The Counter shows Retry instead of a dead end.
    unreadable: true,
    retry: true,
  };
}

export async function payOrder(orderId: string, method: "counter" | "upi"): Promise<Record<string, unknown>> {
  assertUuid(orderId, "order id");
  const chosen = payMethodFromChoice(method);
  if (!chosen) throw new HttpError(400, "method must be counter or upi");
  method = chosen;
  const existing = await loadOrderRow(orderId);
  if (!existing) throw new HttpError(404, "Order not found");
  if (String(existing.status) !== "awaiting_payment_choice") {
    throw new HttpError(409, "Payment was already recorded for this order");
  }
  const customerId = existing.customer_id ? String(existing.customer_id) : scopedCustomerId();
  const chatThreadId = existing.chat_thread_id ? String(existing.chat_thread_id) : scopedChatThreadId();
  if (!customerId || !chatThreadId) {
    throw new HttpError(409, "Order is missing a private chat thread");
  }
  return runWithChatScope({ customerId, chatThreadId }, () => payOrderScoped(orderId, method, existing));
}

async function payOrderScoped(
  orderId: string,
  method: "counter" | "upi",
  existing: Row,
): Promise<Record<string, unknown>> {
  const shop = await loadShop(String(existing.shop_id));
  const drafts = await loadDrafts(orderId);
  const totals = totalsOf(drafts);
  const status: OrderStatus = method === "counter" ? "held_for_counter" : "upi_draft";
  const link = method === "upi" ? buildUpiLink(shop.upiVpa, totals.total, orderId, shop.name) : null;
  const facts = baseFacts(languageOf(existing), method === "counter" ? "confirm_counter" : "confirm_upi", drafts.map(replyLine), totals.total);
  facts.upiLink = link;
  const reply = await composeReply(facts);
  await withTransaction(async (client) => {
    const locked = await rowsOf(client, `SELECT id, status FROM orders WHERE id = $1 FOR UPDATE`, [orderId]);
    if (locked.length === 0) throw new HttpError(404, "Order not found");
    if (String(locked[0].status) !== "awaiting_payment_choice") {
      throw new HttpError(409, "Payment was already recorded for this order");
    }
    const unique = [
      ...new Set(
        drafts.filter((line) => line.productId && line.fulfilledQty > 0).map((line) => line.productId as string),
      ),
    ].sort();
    if (unique.length > 0) {
      await rowsOf(client, `SELECT id FROM products WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [unique]);
    }
    for (const line of drafts) {
      if (!line.productId || line.fulfilledQty <= 0) continue;
      const updated = await rowsOf(
        client,
        `UPDATE products SET on_hand = on_hand - $1::numeric WHERE id = $2 AND on_hand >= $1::numeric RETURNING id`,
        [line.fulfilledQty, line.productId],
      );
      if (updated.length === 0) throw new HttpError(409, "Stock changed before payment. The order was not charged again.");
      await rowsOf(
        client,
        `INSERT INTO stock_ledger (product_id, delta, reason, order_id) VALUES ($1, $2::numeric, 'order_hold', $3)`,
        [line.productId, -line.fulfilledQty, orderId],
      );
      // Daily sales snapshot + shelf avg use sales_daily; payment must write today's units.
      await rowsOf(
        client,
        `INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
         VALUES ($1, $2, ${sqlShopToday()}, $3::numeric, true)
         ON CONFLICT (shop_id, product_id, day)
         DO UPDATE SET
           qty = sales_daily.qty + EXCLUDED.qty,
           is_observed = true`,
        [shop.id, line.productId, line.fulfilledQty],
      );
    }
    await rowsOf(
      client,
      `UPDATE orders SET status = $2, pay_method = $3, upi_link = $4, subtotal_paise = $5, total_paise = $6 WHERE id = $1`,
      [orderId, status, method, link, totals.subtotal, totals.total],
    );
    const dto = await orderDtoIn(client, orderId);
    await saveReply(client, shop.id, orderId, languageOf(existing), reply, {
      ...(dto ?? {}),
      line_ids: drafts.map((line) => line.id).filter((lineId): lineId is string => Boolean(lineId)),
    });
  });
  const touched = [...new Set(drafts.filter((line) => line.productId && line.fulfilledQty > 0).map((line) => line.productId as string))];
  let reorders: Array<Record<string, unknown>> = [];
  try {
    reorders = await refreshReorders(shop, touched);
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    console.error("reorder after payment failed", err instanceof Error ? err.message : err);
  }
  const order = await getOrder(orderId);
  const customerId = existing.customer_id ? String(existing.customer_id) : null;
  let receipt_email: Record<string, unknown> = { sent: false, reason: "skipped" };
  try {
    const profile = await loadCustomerEmailForOrder(customerId);
    const mailResult = await sendOrderReceiptEmail({
      shopId: shop.id,
      shopName: shop.name,
      orderId,
      customerId,
      customerName: profile.name,
      customerEmail: profile.email,
      payMethod: method,
      totalPaise: totals.total,
      upiLink: link,
      lines: drafts
        .filter((line) => line.fulfilledQty > 0)
        .map((line) => ({
          name: line.productName || line.rawPhrase || "Item",
          qty: line.fulfilledQty,
          lineTotalPaise: line.lineTotalPaise,
        })),
    });
    receipt_email = mailResult.ok
      ? { sent: true, provider: mailResult.provider }
      : { sent: false, reason: mailResult.reason };
  } catch (err) {
    console.error("receipt email after payment failed", err instanceof Error ? err.message : err);
    receipt_email = { sent: false, reason: "provider_error" };
  }
  return { order, message: reply.sent.body, blocked: false, reorders, receipt_email };
}

/** UPI deep link. `pn` (payee name) is the standard parameter that shows the shop name in the payer's app. */
export function buildUpiLink(vpa: string, totalPaise: number, orderId: string, shopName = ""): string {
  const rupees = totalPaise / 100;
  const amount = Number.isInteger(rupees) ? String(rupees) : rupees.toFixed(2);
  const pa = encodeURIComponent(vpa).replace(/%40/g, "@");
  const pn = shopName.trim() ? `&pn=${encodeURIComponent(shopName.trim())}` : "";
  return `upi://pay?pa=${pa}${pn}&am=${amount}&cu=INR&tn=${encodeURIComponent(orderId)}`;
}

export async function getOrder(orderId: string): Promise<OrderDto | null> {
  if (!UUID_RE.test(orderId)) return null;
  const rows = await query(
    `SELECT id, shop_id, status, pay_method, language, raw_text, upload_path, subtotal_paise, total_paise, upi_link,
            fulfillment, delivery_note, created_at
     FROM orders WHERE id = $1`,
    [orderId],
  );
  if (rows.length === 0) return null;
  const lines = await orderedLines(orderId);
  const withSubs = await attachOosSubstitutes(String(rows[0].shop_id), lines);
  return dtoFromRow(rows[0], withSubs);
}

export async function listMessages(
  shopId: string,
  audience: string,
  scope?: { customerId?: string; chatThreadId?: string; orderId?: string },
): Promise<Array<Record<string, unknown>>> {
  assertUuid(shopId, "shop_id");
  if (audience !== "customer" && audience !== "owner") throw new HttpError(400, "audience must be customer or owner");

  if (audience === "customer") {
    const orderId = scope?.orderId?.trim() ?? "";
    if (orderId) {
      assertUuid(orderId, "order_id");
      const rows = await query(
        `SELECT id, direction, audience, language, body, blocked, payload, order_id, reorder_id, customer_id, chat_thread_id, created_at
         FROM messages
         WHERE shop_id = $1
           AND audience = 'customer'
           AND order_id = $2
         ORDER BY created_at ASC, id ASC`,
        [shopId, orderId],
      );
      return rows.map(mapMessageRow);
    }

    const customerId = scope?.customerId?.trim() ?? "";
    const chatThreadId = scope?.chatThreadId?.trim() ?? "";
    if (!customerId || !chatThreadId) {
      throw new HttpError(401, "Sign in to view your chats");
    }
    assertUuid(customerId, "customer_id");
    assertUuid(chatThreadId, "chat_id");
    const rows = await query(
      `SELECT id, direction, audience, language, body, blocked, payload, order_id, reorder_id, customer_id, chat_thread_id, created_at
       FROM messages
       WHERE shop_id = $1
         AND audience = 'customer'
         AND customer_id = $2
         AND chat_thread_id = $3
       ORDER BY created_at ASC, id ASC`,
      [shopId, customerId, chatThreadId],
    );
    return rows.map(mapMessageRow);
  }

  const rows = await query(
    `SELECT id, direction, audience, language, body, blocked, payload, order_id, reorder_id, customer_id, chat_thread_id, created_at
     FROM messages WHERE shop_id = $1 AND audience = $2
     ORDER BY created_at ASC, id ASC`,
    [shopId, audience],
  );
  return rows.map(mapMessageRow);
}

/** One page of owner-bound messages, newest first, with the exact total. */
export async function listOwnerMessagesPage(
  shopId: string,
  page: { limit: number; offset: number },
): Promise<{ items: Array<Record<string, unknown>>; total: number }> {
  assertUuid(shopId, "shop_id");
  const [rows, count] = await Promise.all([
    query(
      `SELECT id, direction, audience, language, body, blocked, payload, order_id, reorder_id, customer_id, chat_thread_id, created_at
       FROM messages WHERE shop_id = $1 AND audience = 'owner'
       ORDER BY created_at DESC, id DESC
       LIMIT $2 OFFSET $3`,
      [shopId, page.limit, page.offset],
    ),
    query(`SELECT count(*)::int AS total FROM messages WHERE shop_id = $1 AND audience = 'owner'`, [shopId]),
  ]);
  return { items: rows.map(mapMessageRow), total: Number(count[0]?.total ?? 0) };
}

function mapMessageRow(row: Row): Record<string, unknown> {
  return {
    id: String(row.id),
    direction: String(row.direction),
    audience: String(row.audience),
    language: row.language ? String(row.language) : null,
    body: String(row.body),
    blocked: Boolean(row.blocked),
    payload: row.payload ?? {},
    order_id: row.order_id ? String(row.order_id) : null,
    reorder_id: row.reorder_id ? String(row.reorder_id) : null,
    customer_id: row.customer_id ? String(row.customer_id) : null,
    chat_thread_id: row.chat_thread_id ? String(row.chat_thread_id) : null,
    created_at: iso(row.created_at),
  };
}

export type OrderListFilter = { q?: string; status?: string };

export const PENDING_STATUSES = ["needs_name", "needs_clarification", "awaiting_payment_choice", "held_for_counter"];

/** WHERE fragment for the orders list. Status is matched exactly; q is a literal substring search. */
function orderFilterSql(filter: OrderListFilter | undefined, args: unknown[]): string {
  let sql = "";
  const status = filter?.status?.trim();
  if (status && status !== "all") {
    args.push(status);
    sql += ` AND o.status = $${args.length}`;
  }
  const q = filter?.q?.trim();
  if (q) {
    args.push(likePattern(q));
    const n = args.length;
    sql += ` AND (c.name ILIKE $${n} OR o.raw_text ILIKE $${n} OR o.status ILIKE $${n} OR o.id::text ILIKE $${n})`;
  }
  return sql;
}

export async function countOrders(shopId: string, filter?: OrderListFilter): Promise<number> {
  assertUuid(shopId, "shop_id");
  const args: unknown[] = [shopId];
  const where = orderFilterSql(filter, args);
  const rows = await query(
    `SELECT count(*)::int AS total FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.shop_id = $1${where}`,
    args,
  );
  return Number(rows[0]?.total ?? 0);
}

/** Orders waiting on the owner or counter, for the nav badge (not limited to one page). */
export async function countPendingOrders(shopId: string): Promise<number> {
  assertUuid(shopId, "shop_id");
  const rows = await query(
    `SELECT count(*)::int AS total FROM orders WHERE shop_id = $1 AND status = ANY($2::text[])`,
    [shopId, PENDING_STATUSES],
  );
  return Number(rows[0]?.total ?? 0);
}

/** Reorder drafts waiting on the owner. Feeds the Shelf nav badge without loading the drafts. */
export async function countPendingReorders(shopId: string): Promise<number> {
  assertUuid(shopId, "shop_id");
  const rows = await query(
    `SELECT count(*)::int AS total FROM reorder_drafts WHERE shop_id = $1 AND status = 'pending_owner'`,
    [shopId],
  );
  return Number(rows[0]?.total ?? 0);
}

export async function listOrders(
  shopId: string,
  page: { limit: number; offset: number } = { limit: 50, offset: 0 },
  filter?: OrderListFilter,
): Promise<Array<Record<string, unknown>>> {
  assertUuid(shopId, "shop_id");
  const args: unknown[] = [shopId];
  const where = orderFilterSql(filter, args);
  args.push(page.limit, page.offset);
  const rows = await query(
    `SELECT o.id, o.status, o.pay_method, o.language, o.total_paise, o.input_format, o.raw_text, o.created_at,
            o.fulfillment, o.delivery_note, c.name AS customer_name,
            (SELECT count(*)::int FROM order_lines l WHERE l.order_id = o.id) AS line_count
     FROM orders o
     LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.shop_id = $1${where}
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  return rows.map((row) => {
    const total = Number(row.total_paise ?? 0);
    return {
      id: String(row.id),
      status: String(row.status),
      pay_method: row.pay_method ? String(row.pay_method) : null,
      language: row.language ? String(row.language) : null,
      customer_name: row.customer_name ? String(row.customer_name) : null,
      total_paise: total,
      total_display: formatPaise(total),
      line_count: Number(row.line_count ?? 0),
      input_format: String(row.input_format),
      raw_text: String(row.raw_text ?? ""),
      fulfillment: row.fulfillment === "delivery" ? "delivery" : "pickup",
      delivery_note: row.delivery_note ? String(row.delivery_note) : null,
      created_at: iso(row.created_at),
    };
  });
}

export async function getShop(shopId?: string | null): Promise<Record<string, unknown>> {
  const shop = shopId ? await loadShop(shopId) : await onlyShop();
  const products = await query(
    `SELECT p.sku, p.name, p.aliases, p.unit, p.price_paise, p.on_hand, p.safety_days, p.substitute_group,
            s.name AS supplier_name
     FROM products p
     JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.shop_id = $1 AND p.active = true
     ORDER BY p.sku ASC`,
    [shop.id],
  );
  const profileRows = await query(`SELECT hours, gst_number FROM shops WHERE id = $1`, [shop.id]);
  return {
    id: shop.id,
    name: shop.name,
    owner_language: shop.ownerLanguage,
    owner_phone: shop.ownerPhone,
    upi_vpa: shop.upiVpa,
    hours: profileRows[0]?.hours ? String(profileRows[0].hours) : "",
    gst_number: profileRows[0]?.gst_number ? String(profileRows[0].gst_number) : "",
    products: products.map((row) => ({
      sku: String(row.sku),
      name: String(row.name),
      aliases: textArray(row.aliases),
      unit: String(row.unit),
      price_paise: Math.round(Number(row.price_paise ?? 0)),
      price_display: formatPaise(Math.round(Number(row.price_paise ?? 0))),
      on_hand: Number(row.on_hand ?? 0),
      safety_days: Number(row.safety_days ?? 0),
      substitute_group:
        row.substitute_group == null || String(row.substitute_group).trim() === ""
          ? null
          : String(row.substitute_group).trim().toLowerCase(),
      supplier_name: row.supplier_name ? String(row.supplier_name) : null,
    })),
  };
}

export async function listReorders(shopId: string): Promise<Array<Record<string, unknown>>> {
  assertUuid(shopId, "shop_id");
  const rows = await query(
    `SELECT d.id, d.shop_id, d.product_id, d.supplier_id, d.suggested_qty, d.confidence, d.explanation,
            d.status, d.autonomy_rule_id, d.created_at, d.resolved_at, p.sku, p.name, p.price_paise,
            s.name AS supplier_name
     FROM reorder_drafts d
     JOIN products p ON p.id = d.product_id
     JOIN suppliers s ON s.id = d.supplier_id
     WHERE d.shop_id = $1
     ORDER BY d.created_at ASC, d.id ASC`,
    [shopId],
  );
  return rows.map(reorderDto);
}

export async function runReorders(shopId: string): Promise<Array<Record<string, unknown>>> {
  const shop = await loadShop(shopId);
  await refreshReorders(shop, null);
  return listReorders(shop.id);
}

/**
 * One-tap restock from a stock alert: refresh the SKU draft, confirm when pending.
 * Vendor notify is left to the caller so messaging secrets can soft-fail.
 */
export async function restockSku(shopId: string, sku: string): Promise<Record<string, unknown>> {
  assertUuid(shopId, "shop_id");
  const trimmed = sku.trim();
  if (!trimmed) throw new HttpError(400, "sku is required");
  const shop = await loadShop(shopId);
  const products = await query(
    `SELECT id, sku FROM products WHERE shop_id = $1 AND upper(sku) = upper($2) AND active = true LIMIT 1`,
    [shop.id, trimmed],
  );
  if (products.length === 0) throw new HttpError(404, "Product not found");
  const productId = String(products[0].id);
  await refreshReorders(shop, [productId]);
  const open = await query(
    `SELECT id, status FROM reorder_drafts
     WHERE shop_id = $1 AND product_id = $2 AND status IN ('pending_owner', 'auto_created', 'confirmed')
     ORDER BY
       CASE status WHEN 'pending_owner' THEN 0 WHEN 'auto_created' THEN 1 ELSE 2 END,
       created_at DESC
     LIMIT 1`,
    [shop.id, productId],
  );
  if (open.length === 0) {
    throw new HttpError(
      409,
      "No restock draft for this SKU. Cover may already be enough, or average daily sales are 0.",
    );
  }
  const id = String(open[0].id);
  const status = String(open[0].status);
  if (status === "pending_owner") {
    const confirmed = await confirmReorder(id);
    return { ...confirmed, restocked: true, already_confirmed: false };
  }
  const [reorder] = (await listReorders(shop.id)).filter((item) => item.id === id);
  return {
    reorder,
    message: null,
    blocked: false,
    restocked: true,
    already_confirmed: true,
  };
}

/**
 * Owner-requested purchase order with an explicit quantity. Creates (or takes over the open draft for) the SKU as a
 * confirmed purchase for the product's vendor. It never changes on_hand: stock only moves when the delivery is received.
 */
export async function createPurchaseOrder(
  shopId: string,
  sku: string,
  qty: number,
): Promise<{ reorder_id: string; sku: string; qty: number; vendor_name: string; supplier_id: string }> {
  assertUuid(shopId, "shop_id");
  if (!Number.isFinite(qty) || qty <= 0) throw new HttpError(400, "Purchase order qty must be greater than 0.");
  const rows = await query(
    `SELECT p.id, p.sku, p.supplier_id, s.name AS supplier_name
     FROM products p JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.shop_id = $1 AND upper(p.sku) = upper($2) AND p.active = true LIMIT 1`,
    [shopId, sku.trim()],
  );
  if (rows.length === 0) throw new HttpError(404, "Product not found");
  const product = rows[0]!;
  const reorderId = await withTransaction(async (client) => {
    await rowsOf(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [`reorder:${shopId}:${product.id}`]);
    const open = await rowsOf(
      client,
      `SELECT id, status, suggested_qty, created_at FROM reorder_drafts
       WHERE shop_id = $1 AND product_id = $2 AND status IN ('pending_owner', 'auto_created')`,
      [shopId, product.id],
    );
    const existing = pickOpenDraft(open);
    const explanation = `Purchase order of ${qty} placed by the owner through the assistant.`;
    let id: string;
    if (existing) {
      id = existing.id;
      await rowsOf(
        client,
        `UPDATE reorder_drafts
         SET suggested_qty = $2, confidence = 1, explanation = $3, status = 'confirmed', supplier_id = $4,
             resolved_at = clock_timestamp()
         WHERE id = $1`,
        [id, qty, explanation, product.supplier_id],
      );
    } else {
      const inserted = await rowsOf(
        client,
        `INSERT INTO reorder_drafts (shop_id, product_id, supplier_id, suggested_qty, confidence, explanation, status, resolved_at)
         VALUES ($1, $2, $3, $4, 1, $5, 'confirmed', clock_timestamp()) RETURNING id`,
        [shopId, product.id, product.supplier_id, qty, explanation],
      );
      id = String(inserted[0]!.id);
    }
    await rowsOf(client, `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'reorder_confirmed', $2::jsonb)`, [
      shopId,
      JSON.stringify({ reorder_id: id, sku: product.sku, qty, supplier_api: false, source: "owner_ai_purchase_order" }),
    ]);
    return id;
  });
  return {
    reorder_id: reorderId,
    sku: String(product.sku),
    qty,
    vendor_name: String(product.supplier_name),
    supplier_id: String(product.supplier_id),
  };
}

export async function confirmReorder(id: string): Promise<Record<string, unknown>> {
  return resolveReorder(id, "confirmed", "reorder_confirmed");
}

export async function rejectReorder(id: string): Promise<Record<string, unknown>> {
  return resolveReorder(id, "rejected", "reorder_rejected");
}

async function resolveReorder(id: string, status: "confirmed" | "rejected", action: string): Promise<Record<string, unknown>> {
  assertUuid(id, "reorder id");
  const rows = await query(
    `SELECT d.id, d.shop_id, d.status, p.sku FROM reorder_drafts d JOIN products p ON p.id = d.product_id WHERE d.id = $1`,
    [id],
  );
  if (rows.length === 0) throw new HttpError(404, "Reorder draft not found");
  if (String(rows[0].status) !== "pending_owner") throw new HttpError(409, "Reorder is not waiting for the owner");
  const shop = await loadShop(String(rows[0].shop_id));
  const body = ownerReorderResolvedMessage(shop.ownerLanguage, String(rows[0].sku), status);
  const facts = baseFacts(shop.ownerLanguage, "unreadable", [], 0);
  let reply: ComposedReply;
  try {
    reply = await guardFixed(body, facts);
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    reply = {
      sent: { body, blocked: false, verdict: { label: "unavailable", categories: [], raw: "template", numberCheck: { ok: true, reason: "ok" } } },
      blocked: [],
    };
  }
  const message = reply.sent.body.includes("draft") || reply.sent.body.includes("ड्राफ्ट") || reply.sent.body.includes("रद्द")
    ? reply.sent.body
    : body;
  await withTransaction(async (client) => {
    const updated = await rowsOf(
      client,
      `UPDATE reorder_drafts SET status = $2, resolved_at = clock_timestamp()
       WHERE id = $1 AND status = 'pending_owner' RETURNING id`,
      [id, status],
    );
    if (updated.length === 0) throw new HttpError(409, "Reorder is not waiting for the owner");
    await rowsOf(
      client,
      `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', $2, $3::jsonb)`,
      [shop.id, action, JSON.stringify({ reorder_id: id, sku: rows[0].sku, supplier_api: false })],
    );
    await insertMessage(client, {
      shopId: shop.id,
      orderId: null,
      reorderId: id,
      direction: "out",
      audience: "owner",
      language: shop.ownerLanguage,
      body: message,
      blocked: false,
      payload: { reorder_id: id, status, supplier_called: false },
      verdict: reply.sent.verdict,
    });
  });
  const [reorder] = (await listReorders(shop.id)).filter((item) => item.id === id);
  return { reorder, message, blocked: false };
}

export async function updateAutonomy(input: {
  shopId: string;
  enabled: boolean;
  supplierId: string | null;
  maxPaise: number;
  minConfidence: number;
  dailyCapPaise?: number | null;
  skuRules?: Array<{ sku: string; blocked: boolean; maxPaise: number | null }>;
}): Promise<Record<string, unknown>> {
  assertUuid(input.shopId, "shop_id");
  if (input.supplierId) assertUuid(input.supplierId, "supplier_id");
  const dailyCap = input.dailyCapPaise ?? null;
  if (dailyCap !== null && (!Number.isInteger(dailyCap) || dailyCap < 0)) {
    throw new HttpError(400, "daily_cap_paise must be null or an integer number of paise");
  }
  for (const rule of input.skuRules ?? []) {
    if (typeof rule.sku !== "string" || !rule.sku.trim()) throw new HttpError(400, "sku_rules entries need a sku");
    if (rule.maxPaise !== null && (!Number.isInteger(rule.maxPaise) || rule.maxPaise < 0)) {
      throw new HttpError(400, "sku_rules max_paise must be null or an integer number of paise");
    }
  }
  if (!Number.isInteger(input.maxPaise) || input.maxPaise < 0) throw new HttpError(400, "max_paise must be an integer number of paise");
  if (!Number.isFinite(input.minConfidence) || input.minConfidence < 0 || input.minConfidence > 1) {
    throw new HttpError(400, "min_confidence must be between 0 and 1");
  }
  const rows = await query(
    `UPDATE autonomy_rules
     SET enabled = $2, supplier_id = $3, max_paise = $4, min_confidence = $5, daily_cap_paise = $6
     WHERE shop_id = $1
     RETURNING id, shop_id, enabled, supplier_id, max_paise, min_confidence, daily_cap_paise`,
    [input.shopId, input.enabled, input.supplierId, input.maxPaise, input.minConfidence, dailyCap],
  );
  if (rows.length === 0) throw new HttpError(404, "Autonomy rule not found");
  const row = rows[0];
  if (input.skuRules) {
    await withTransaction(async (client) => {
      await rowsOf(client, `DELETE FROM autonomy_sku_rules WHERE shop_id = $1`, [input.shopId]);
      for (const rule of input.skuRules ?? []) {
        const inserted = await rowsOf(
          client,
          `INSERT INTO autonomy_sku_rules (shop_id, product_id, blocked, max_paise)
           SELECT $1, id, $3, $4 FROM products WHERE shop_id = $1 AND sku = $2
           ON CONFLICT (shop_id, product_id) DO UPDATE SET blocked = EXCLUDED.blocked, max_paise = EXCLUDED.max_paise
           RETURNING id`,
          [input.shopId, rule.sku.trim(), rule.blocked, rule.maxPaise],
        );
        if (inserted.length === 0) throw new HttpError(400, `Unknown SKU ${rule.sku}`);
      }
    });
  }
  return {
    id: String(row.id),
    shop_id: String(row.shop_id),
    enabled: Boolean(row.enabled),
    supplier_id: row.supplier_id ? String(row.supplier_id) : null,
    max_paise: Number(row.max_paise),
    min_confidence: Number(row.min_confidence),
    daily_cap_paise: row.daily_cap_paise == null ? null : Number(row.daily_cap_paise),
  };
}

async function refreshReorders(shop: ShopRow, productIds: string[] | null): Promise<Array<Record<string, unknown>>> {
  const params: unknown[] = [shop.id];
  let filter = "";
  if (productIds) {
    if (productIds.length === 0) return [];
    params.push(productIds);
    filter = `AND p.id = ANY($2::uuid[])`;
  }
  const products = await query(
    `SELECT p.id, p.sku, p.on_hand, p.price_paise, p.safety_days, p.supplier_id, s.lead_time_days
     FROM products p JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.shop_id = $1 AND p.active = true ${filter}
     ORDER BY p.sku`,
    params,
  );
  const endRow = await query(
    `SELECT to_char(
       GREATEST(COALESCE(MAX(day), ${sqlShopToday()}), ${sqlShopToday()}),
       'YYYY-MM-DD'
     ) AS end_day
     FROM sales_daily WHERE shop_id = $1`,
    [shop.id],
  );
  const days = last7(String(endRow[0]?.end_day ?? new Date().toISOString().slice(0, 10)));
  const sales = await query(
    `SELECT product_id, to_char(day, 'YYYY-MM-DD') AS day, qty, is_observed
     FROM sales_daily WHERE shop_id = $1 AND day BETWEEN $2::date AND $3::date`,
    [shop.id, days[0], days[6]],
  );
  const sold = await query(`SELECT DISTINCT product_id FROM sales_daily WHERE shop_id = $1 AND qty > 0`, [shop.id]);
  const soldIds = new Set(sold.map((row) => String(row.product_id)));
  const rules = await query(
    `SELECT id, supplier_id, enabled, max_paise, min_confidence, daily_cap_paise FROM autonomy_rules WHERE shop_id = $1`,
    [shop.id],
  );
  const skuRuleRows = await query(
    `SELECT product_id, blocked, max_paise FROM autonomy_sku_rules WHERE shop_id = $1`,
    [shop.id],
  );
  const skuRules = new Map(
    skuRuleRows.map((row) => [
      String(row.product_id),
      { blocked: Boolean(row.blocked), maxPaise: row.max_paise == null ? null : Number(row.max_paise) },
    ]),
  );
  const created: Array<Record<string, unknown>> = [];
  for (const product of products) {
    const dailyQty = days.map((day) => {
      const row = sales.find((item) => String(item.product_id) === String(product.id) && String(item.day) === day);
      return row ? { qty: Number(row.qty ?? 0), isObserved: bool(row.is_observed) } : { qty: 0, isObserved: false };
    });
    const adjust = demandAdjustment({
      dailyQty,
      endDay: days[6],
      horizonDays: Number(product.lead_time_days ?? 0) + Number(product.safety_days ?? 0),
    });
    const plan = planReorder({
      demandFactor: adjust.factor,
      demandNote: adjust.note,
      onHand: Number(product.on_hand ?? 0),
      dailyQty,
      leadTimeDays: Number(product.lead_time_days ?? 0),
      safetyDays: Number(product.safety_days ?? 0),
      unitPricePaise: Math.round(Number(product.price_paise ?? 0)),
    });
    if (!plan.shouldReorder || plan.suggestedQty <= 0) continue;
    const explanation = explanationWithNumbers(plan);
    const lineCost = Math.round(plan.suggestedQty * Number(product.price_paise ?? 0));
    const rule = pickRule(rules, product.supplier_id ? String(product.supplier_id) : null);
    const supplierOk = rule ? rule.supplier_id == null || rule.supplier_id === String(product.supplier_id) : false;
    const decision = mayAutoCreate({
      enabled: Boolean(rule?.enabled) && supplierOk,
      lineCostPaise: lineCost,
      maxPaise: Number(rule?.max_paise ?? 0),
      confidence: plan.confidence,
      minConfidence: Number(rule?.min_confidence ?? 1),
      hasSales: soldIds.has(String(product.id)),
      skuRule: skuRules.get(String(product.id)) ?? null,
      dailyCapPaise: rule?.daily_cap_paise ?? null,
      spentTodayPaise: rule?.daily_cap_paise == null ? 0 : await autoSpentTodayPaise(shop.id, String(product.id)),
    });
    const auto = decision.allowed;
    const status = auto ? "auto_created" : "pending_owner";
    const open = await query(
      `SELECT id, status, suggested_qty, created_at FROM reorder_drafts
       WHERE shop_id = $1 AND product_id = $2 AND status IN ('pending_owner', 'auto_created')`,
      [shop.id, product.id],
    );
    if (pickOpenDraft(open)?.status === "auto_created") continue;
    const facts = baseFacts(shop.ownerLanguage, "owner_reorder", [], lineCost);
    facts.owner = {
      sku: String(product.sku),
      suggestedQty: plan.suggestedQty,
      daysCover: plan.daysCover,
      avgDaily: plan.avgDaily,
      confidence: plan.confidence,
      lineCostPaise: lineCost,
      autoCreated: auto,
    };
    let reply: ComposedReply;
    try {
      reply = await composeReply(facts);
    } catch (err) {
      if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
      reply = {
        sent: {
          body: fallbackBody(facts),
          blocked: false,
          verdict: { label: "unavailable", categories: [], raw: "template", numberCheck: { ok: true, reason: "ok" } },
        },
        blocked: [],
      };
    }
    const draftId = await withTransaction(async (client) => {
      let id: string;
      // One open draft per SKU: serialize on (shop, product), then re-read inside the lock
      // so two concurrent refreshes cannot both insert. Migration 014 enforces it too.
      await rowsOf(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [`reorder:${shop.id}:${product.id}`]);
      const lockedOpen = await rowsOf(
        client,
        `SELECT id, status, suggested_qty, created_at FROM reorder_drafts
         WHERE shop_id = $1 AND product_id = $2 AND status IN ('pending_owner', 'auto_created')`,
        [shop.id, product.id],
      );
      const existing = pickOpenDraft(lockedOpen);
      if (existing) {
        id = existing.id;
        await rowsOf(
          client,
          `UPDATE reorder_drafts
           SET suggested_qty = $2, confidence = $3, explanation = $4, status = $5, autonomy_rule_id = $6, supplier_id = $7
           WHERE id = $1`,
          [id, plan.suggestedQty, plan.confidence, explanation, status, auto ? rule?.id ?? null : null, product.supplier_id],
        );
      } else {
        const inserted = await rowsOf(
          client,
          `INSERT INTO reorder_drafts (shop_id, product_id, supplier_id, suggested_qty, confidence, explanation, status, autonomy_rule_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [shop.id, product.id, product.supplier_id, plan.suggestedQty, plan.confidence, explanation, status, auto ? rule?.id ?? null : null],
        );
        id = String(inserted[0].id);
      }
      const sentence = auto
        ? "Auto-created inside the owner cap."
        : blockedSentence(decision.reason, plan.confidence);
      await rowsOf(client, `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'agent', $2, $3::jsonb)`, [
        shop.id,
        auto ? "reorder_auto_create" : "reorder_blocked",
        JSON.stringify({
          sku: product.sku,
          reorder_id: id,
          reason: decision.reason,
          confidence: plan.confidence,
          line_cost_paise: lineCost,
          sentence,
        }),
      ]);
      await saveReply(client, shop.id, null, shop.ownerLanguage, reply, {
        sku: product.sku,
        suggested_qty: plan.suggestedQty,
        confidence: plan.confidence,
        explanation,
        line_cost_paise: lineCost,
        status,
      }, id);
      return id;
    });
    created.push({ id: draftId, sku: product.sku, status });
  }
  if (created.length === 0) return [];
  const ids = new Set(created.map((item) => item.id));
  return (await listReorders(shop.id)).filter((item) => ids.has(String(item.id)));
}

/** Line cost of reorder drafts auto-created today (shop day), leaving out one product's own draft. */
async function autoSpentTodayPaise(shopId: string, exceptProductId: string): Promise<number> {
  const rows = await query(
    `SELECT COALESCE(SUM(ROUND(d.suggested_qty * p.price_paise)), 0) AS spent
     FROM reorder_drafts d JOIN products p ON p.id = d.product_id
     WHERE d.shop_id = $1 AND d.status = 'auto_created' AND d.product_id <> $2
       AND ((d.created_at AT TIME ZONE '${SHOP_TIMEZONE}')::date) = ${sqlShopToday()}`,
    [shopId, exceptProductId],
  );
  return Number(rows[0]?.spent ?? 0);
}

function pickRule(rules: Row[], supplierId: string | null): { id: string; supplier_id: string | null; enabled: boolean; max_paise: number; min_confidence: number; daily_cap_paise: number | null } | null {
  const parsed = rules.map((row) => ({
    id: String(row.id),
    supplier_id: row.supplier_id ? String(row.supplier_id) : null,
    enabled: Boolean(row.enabled),
    max_paise: Number(row.max_paise ?? 0),
    min_confidence: Number(row.min_confidence ?? 1),
    daily_cap_paise: row.daily_cap_paise == null ? null : Number(row.daily_cap_paise),
  }));
  const matching = parsed.filter((rule) => rule.supplier_id == null || rule.supplier_id === supplierId);
  return matching.find((rule) => rule.enabled) ?? matching[0] ?? null;
}

function explanationWithNumbers(plan: ReorderPlan): string {
  const cover = plan.daysCover == null ? "0" : String(Math.round(plan.daysCover * 100) / 100);
  const qty = String(plan.suggestedQty);
  const base = plan.explanation.trim();
  const why = plan.confidenceReason ? ` Why: ${plan.confidenceReason}.` : "";
  if (base && base.includes(qty) && /cover|दिन/i.test(base)) return `${base}${why}`;
  return `${base} Days of cover ${cover}. Suggested qty ${qty}. Avg daily ${plan.avgDaily}. Confidence ${formatPercent(plan.confidence)}.${why}`.trim();
}

function blockedSentence(reason: string | null, confidence: number): string {
  if (confidence < thresholds.reorderMinConfidence) {
    return "Blocked from auto-create because confidence is under 0.7.";
  }
  if (reason === "low_confidence") {
    return "Blocked from auto-create because confidence is under the owner's minimum.";
  }
  if (reason === "over_cap") return "Blocked from auto-create because the line cost is over the cap.";
  if (reason === "no_sales") return "Blocked from auto-create because the SKU has no sales.";
  if (reason === "disabled") return "Blocked from auto-create because the autonomy rule is disabled.";
  if (reason === "sku_blocked") return "Blocked from auto-create because this SKU is set to always ask the owner.";
  if (reason === "daily_cap") return "Blocked from auto-create because today's auto-order limit is used up.";
  return "Blocked from auto-create.";
}

function last7(endIso: string): string[] {
  const [year, month, day] = endIso.split("-").map(Number);
  const end = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  const days: string[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(end);
    date.setUTCDate(end.getUTCDate() - offset);
    days.push(date.toISOString().slice(0, 10));
  }
  return days;
}

async function loadShop(shopId: string): Promise<ShopRow> {
  assertUuid(shopId, "shop_id");
  const rows = await query(`SELECT id, name, owner_phone, owner_language, upi_vpa FROM shops WHERE id = $1`, [shopId]);
  if (rows.length === 0) throw new HttpError(404, "Shop not found");
  return shopFrom(rows[0]);
}

async function onlyShop(): Promise<ShopRow> {
  const fromEnv = process.env.NEXT_PUBLIC_SHOP_ID?.trim();
  if (fromEnv) return loadShop(fromEnv);
  const rows = await query(`SELECT id, name, owner_phone, owner_language, upi_vpa FROM shops ORDER BY created_at ASC LIMIT 2`);
  if (rows.length === 0) throw new HttpError(404, "Shop not found");
  if (rows.length > 1) throw new HttpError(400, "shop_id is required");
  return shopFrom(rows[0]);
}

function shopFrom(row: Row): ShopRow {
  return {
    id: String(row.id),
    name: String(row.name),
    ownerPhone: String(row.owner_phone ?? ""),
    ownerLanguage: parseChatLanguagePreference(row.owner_language, "hi"),
    upiVpa: String(row.upi_vpa ?? ""),
  };
}

/** Settings: persist Owner Desk / Owner AI default chat language on the shop. */
export async function updateShopOwnerLanguage(
  shopId: string | null,
  language: ChatLanguagePreference,
): Promise<Record<string, unknown>> {
  if (!isChatLanguagePreference(language)) {
    throw new HttpError(400, CHAT_LANGUAGE_PREFERENCE_ERROR);
  }
  const shop = shopId ? await loadShop(shopId) : await onlyShop();
  await query(`UPDATE shops SET owner_language = $1 WHERE id = $2`, [language, shop.id]);
  return getShop(shop.id);
}

/** Settings: shop name, UPI ID, opening hours and GSTIN. */
export async function updateShopProfile(shopId: string | null, input: ShopProfileInput): Promise<Record<string, unknown>> {
  const profile = parseShopProfile(input);
  const shop = shopId ? await loadShop(shopId) : await onlyShop();
  await query(`UPDATE shops SET name = $2, upi_vpa = $3, hours = $4, gst_number = $5 WHERE id = $1`, [
    shop.id,
    profile.name,
    profile.upiVpa,
    profile.hours || null,
    profile.gstNumber || null,
  ]);
  await query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'shop_profile_update', $2::jsonb)`, [
    shop.id,
    JSON.stringify({ fields: ["name", "upi_vpa", "hours", "gst_number"] }),
  ]);
  return getShop(shop.id);
}

/** Stored PIN hash for the shop, or null when the OWNER_PIN environment value is still the PIN. */
export async function loadOwnerPinHash(): Promise<string | null> {
  const shop = await onlyShop();
  const rows = await query(`SELECT owner_pin_hash FROM shops WHERE id = $1`, [shop.id]);
  const hash = rows[0]?.owner_pin_hash;
  return typeof hash === "string" && hash ? hash : null;
}

export async function storeOwnerPinHash(hash: string): Promise<void> {
  const shop = await onlyShop();
  await query(`UPDATE shops SET owner_pin_hash = $2 WHERE id = $1`, [shop.id, hash]);
  await query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'owner_pin_change', '{}'::jsonb)`, [shop.id]);
}

async function loadOrderRow(orderId: string): Promise<Row | null> {
  const rows = await query(
    `SELECT id, shop_id, status, language, input_format, raw_text, upload_path, customer_id, chat_thread_id
     FROM orders WHERE id = $1`,
    [orderId],
  );
  return rows[0] ?? null;
}

async function loadProduct(id: string): Promise<{ id: string; sku: string; name: string; pricePaise: number; onHand: number } | null> {
  const rows = await query(`SELECT id, sku, name, price_paise, on_hand FROM products WHERE id = $1`, [id]);
  if (rows.length === 0) return null;
  return {
    id: String(rows[0].id),
    sku: String(rows[0].sku),
    name: String(rows[0].name),
    pricePaise: Math.round(Number(rows[0].price_paise ?? 0)),
    onHand: Number(rows[0].on_hand ?? 0),
  };
}

async function storedExtraction(orderId: string): Promise<Extraction | null> {
  const rows = await query(
    `SELECT payload FROM messages
     WHERE order_id = $1 AND direction = 'in' AND payload ? 'extraction'
     ORDER BY created_at ASC LIMIT 1`,
    [orderId],
  );
  const payload = rows[0]?.payload as { extraction?: Extraction } | undefined;
  return payload?.extraction ?? null;
}

/**
 * The signed-in customer's profile. A customer with no saved name still has a saved default
 * language (Settings), so it is returned with a null name instead of being dropped.
 */
async function scopedCustomerProfile(shopId: string): Promise<{ name: string | null; language: ChatLanguagePreference } | null> {
  const scope = currentChatScope();
  if (!scope?.customerId) return null;
  const profile = await loadCustomerProfile(scope.customerId, shopId);
  if (profile) return profile;
  const rows = await query(`SELECT language FROM customers WHERE id = $1 AND shop_id = $2`, [scope.customerId, shopId]);
  return rows[0] ? { name: null, language: parseChatLanguagePreference(rows[0].language) } : null;
}

async function customerIdFor(client: Querier, shopId: string, name: string, language: string): Promise<string> {
  const scope = currentChatScope();
  if (scope?.customerId) {
    // Keep the signed-in Counter profile and Settings language preference.
    // Only fill a missing name. The customer's default language is changed in Settings only, never by
    // the language of a message, so a Kanglish list cannot turn the next chat Kanglish.
    await rowsOf(
      client,
      `UPDATE customers
       SET name = CASE WHEN coalesce(trim(name), '') = '' THEN $2 ELSE name END
       WHERE id = $1 AND shop_id = $3`,
      [scope.customerId, name, shopId],
    );
    return scope.customerId;
  }
  const existing = await rowsOf(
    client,
    `SELECT id FROM customers WHERE shop_id = $1 AND lower(name) = lower($2) AND email IS NULL ORDER BY id ASC LIMIT 1`,
    [shopId, name],
  );
  if (existing.length > 0) return String(existing[0].id);
  const inserted = await rowsOf(
    client,
    `INSERT INTO customers (shop_id, name, language) VALUES ($1, $2, $3) RETURNING id`,
    [shopId, name, language],
  );
  return String(inserted[0].id);
}

function scopedCustomerId(): string | null {
  return currentChatScope()?.customerId ?? null;
}

function scopedChatThreadId(): string | null {
  return currentChatScope()?.chatThreadId ?? null;
}

async function insertLine(client: Querier, orderId: string, line: DraftLine): Promise<string> {
  const inserted = await rowsOf(
    client,
    `INSERT INTO order_lines (
       order_id, product_id, raw_phrase, qty, fulfilled_qty, price_paise, line_total_paise, match_confidence, match_reason, decision
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      orderId,
      line.productId,
      line.rawPhrase,
      line.qty,
      line.fulfilledQty,
      line.pricePaise,
      line.lineTotalPaise,
      line.matchConfidence,
      line.matchReason,
      line.decision,
    ],
  );
  return String(inserted[0].id);
}

async function logMatches(client: Querier, shopId: string, lines: DraftLine[]): Promise<void> {
  for (const line of lines) {
    const action = line.decision === "accept" ? "match_accept" : line.decision === "part_fill" ? "stock_part_fill" : line.decision === "hold" ? "stock_hold" : line.decision === "ask" ? "match_ask" : "match_none";
    await rowsOf(client, `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'agent', $2, $3::jsonb)`, [
      shopId,
      action,
      JSON.stringify({ sku: line.sku, phrase: line.rawPhrase, decision: line.decision, confidence: line.matchConfidence, reason: line.matchReason }),
    ]);
  }
}

async function orderedLines(orderId: string): Promise<DraftLine[]> {
  const rows = await query(
    `SELECT l.id, l.product_id, l.raw_phrase, l.qty, l.fulfilled_qty, l.price_paise, l.line_total_paise,
            l.match_confidence, l.match_reason, l.decision, p.sku, p.name
     FROM order_lines l LEFT JOIN products p ON p.id = l.product_id
     WHERE l.order_id = $1`,
    [orderId],
  );
  const drafts = rows.map(draftFromRow);
  const payloadRows = await query(
    `SELECT payload FROM messages WHERE order_id = $1 AND direction = 'out' AND payload ? 'line_ids'
     ORDER BY created_at DESC LIMIT 1`,
    [orderId],
  );
  const ids = (payloadRows[0]?.payload as { line_ids?: string[] } | undefined)?.line_ids ?? [];
  if (ids.length === 0) return drafts;
  const byId = new Map(drafts.map((line) => [line.id, line]));
  const ordered = ids.map((id) => byId.get(id)).filter((line): line is DraftLine => Boolean(line));
  const rest = drafts.filter((line) => line.id && !ids.includes(line.id));
  return [...ordered, ...rest];
}

async function loadDrafts(orderId: string): Promise<DraftLine[]> {
  const drafts = await orderedLines(orderId);
  const payloadRows = await query(
    `SELECT payload FROM messages
     WHERE order_id = $1 AND direction = 'out' AND payload ? 'pending_lines'
     ORDER BY created_at DESC LIMIT 1`,
    [orderId],
  );
  const pending = (payloadRows[0]?.payload as { pending_lines?: Array<{ line_id?: string | null; candidates?: Candidate[] }> } | undefined)?.pending_lines ?? [];
  const byId = new Map(pending.filter((item) => item.line_id).map((item) => [String(item.line_id), item.candidates ?? []]));
  return drafts.map((line) => (line.id && byId.has(line.id) ? { ...line, candidates: byId.get(line.id) ?? [] } : line));
}

function draftFromRow(row: Row): DraftLine {
  return {
    id: String(row.id),
    productId: row.product_id ? String(row.product_id) : null,
    rawPhrase: String(row.raw_phrase),
    qty: Number(row.qty ?? 0),
    fulfilledQty: Number(row.fulfilled_qty ?? 0),
    pricePaise: row.price_paise == null ? null : Math.round(Number(row.price_paise)),
    lineTotalPaise: row.line_total_paise == null ? null : Math.round(Number(row.line_total_paise)),
    matchConfidence: row.match_confidence == null ? null : Number(row.match_confidence),
    matchReason: String(row.match_reason ?? ""),
    decision: String(row.decision) as Decision,
    sku: row.sku ? String(row.sku) : null,
    productName: row.name ? String(row.name) : null,
    candidates: [],
  };
}

async function insertThreadOn(
  client: Querier,
  orderId: string,
  shopId: string,
  text: string,
  extraction: Extraction,
  reply: ComposedReply,
  payload: object | null,
): Promise<void> {
  await insertMessage(client, {
    shopId,
    orderId,
    direction: "in",
    audience: "customer",
    language: extraction.language,
    body: text,
    blocked: false,
    payload: { extraction },
    verdict: null,
  });
  await saveReply(client, shopId, orderId, extraction.language, reply, payload ?? { total_paise: 0, lines: [], line_ids: [] });
}

async function saveReply(
  client: Querier,
  shopId: string,
  orderId: string | null,
  language: string,
  reply: ComposedReply,
  payload: unknown,
  reorderId: string | null = null,
): Promise<void> {
  const audience = reorderId || (payload && typeof payload === "object" && "suggested_qty" in (payload as object)) ? "owner" : "customer";
  for (const blocked of reply.blocked) {
    await insertMessage(client, {
      shopId,
      orderId,
      reorderId,
      direction: "out",
      audience,
      language,
      body: blocked.body,
      blocked: true,
      payload,
      verdict: blocked.verdict,
    });
  }
  await insertMessage(client, {
    shopId,
    orderId,
    reorderId,
    direction: "out",
    audience,
    language,
    body: reply.sent.body,
    blocked: false,
    payload,
    verdict: reply.sent.verdict,
  });
}

async function insertMessage(
  client: Querier,
  message: {
    shopId: string;
    orderId: string | null;
    reorderId?: string | null;
    direction: "in" | "out";
    audience: "customer" | "owner";
    language: string | null;
    body: string;
    blocked: boolean;
    payload: unknown;
    verdict: unknown;
  },
): Promise<void> {
  const scope = currentChatScope();
  const customerId = message.audience === "customer" ? scope?.customerId ?? null : null;
  const chatThreadId = message.audience === "customer" ? scope?.chatThreadId ?? null : null;
  if (message.audience === "customer" && (!customerId || !chatThreadId)) {
    throw new HttpError(500, "Customer messages require an authenticated chat thread");
  }
  await rowsOf(
    client,
    `INSERT INTO messages (
       shop_id, order_id, reorder_id, direction, audience, language, body, guard_verdict, blocked, payload,
       customer_id, chat_thread_id, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::jsonb, $11, $12, clock_timestamp())`,
    [
      message.shopId,
      message.orderId,
      message.reorderId ?? null,
      message.direction,
      message.audience,
      message.language,
      message.body,
      message.verdict == null ? null : JSON.stringify(message.verdict),
      message.blocked,
      JSON.stringify(message.payload ?? {}),
      customerId,
      chatThreadId,
    ],
  );
  if (chatThreadId) {
    await rowsOf(client, `UPDATE chat_threads SET updated_at = clock_timestamp() WHERE id = $1`, [chatThreadId]);
  }
}

function inboundBody(order: OrderDto | null, reply: ComposedReply): Record<string, unknown> {
  return {
    order_id: order?.id ?? null,
    status: order?.status ?? null,
    language: order?.language ?? null,
    message: reply.sent.body,
    blocked: false,
    order,
  };
}

function baseFacts(language: LanguageId, purpose: ReplyPurpose, lines: ReplyLine[], totalPaise: number): ReplyFacts {
  return { language, purpose, lines, totalPaise };
}

async function catalogueHints(shopId: string, limit = 4): Promise<string[]> {
  const rows = await query(
    `SELECT name FROM products
     WHERE shop_id = $1 AND active = true AND on_hand > 0
     ORDER BY sku ASC
     LIMIT $2`,
    [shopId, limit],
  );
  return rows.map((row) => String(row.name)).filter(Boolean);
}

async function factsWithCatalogue(
  shopId: string,
  language: LanguageId,
  purpose: ReplyPurpose,
  lines: ReplyLine[],
  totalPaise: number,
): Promise<ReplyFacts> {
  const facts = baseFacts(language, purpose, lines, totalPaise);
  if (purpose === "ask_list") {
    facts.catalogueHints = await catalogueHints(shopId);
  }
  return facts;
}

function replyLine(line: DraftLine): ReplyLine {
  return {
    rawPhrase: line.rawPhrase,
    sku: line.sku,
    name: line.productName,
    qty: line.qty,
    fulfilledQty: line.fulfilledQty,
    pricePaise: line.pricePaise,
    lineTotalPaise: line.lineTotalPaise,
    decision: line.decision,
    substitutes: line.substitutes,
  };
}

async function replyLinesWithSubstitutes(shopId: string, drafts: DraftLine[]): Promise<ReplyLine[]> {
  const withSubs = await attachOosSubstitutes(shopId, drafts);
  return withSubs.map(replyLine);
}

function totalsOf(lines: DraftLine[]): { subtotal: number; total: number } {
  const subtotal = lines.reduce((sum, line) => sum + (line.lineTotalPaise ?? 0), 0);
  return { subtotal, total: subtotal };
}

function emptyDraft(phrase: string, decision: Decision, reason: string, qty: number): DraftLine {
  return {
    rawPhrase: phrase,
    qty,
    fulfilledQty: 0,
    pricePaise: null,
    lineTotalPaise: null,
    matchConfidence: null,
    matchReason: reason,
    decision,
    productId: null,
    sku: null,
    productName: null,
    candidates: [],
  };
}

function candidatesOf(candidates: MatchCandidate[]): Candidate[] {
  return candidates.map((candidate) => ({
    productId: candidate.product.id,
    sku: candidate.product.sku,
    name: candidate.product.name,
    aliases: candidate.product.aliases,
    score: candidate.score,
  }));
}

function orderDtoFrom(
  id: string,
  status: OrderStatus,
  payMethod: string | null,
  language: string | null,
  rawText: string,
  uploadPath: string | null,
  totals: { subtotal: number; total: number },
  lines: DraftLine[],
): OrderDto {
  return {
    id,
    status,
    pay_method: payMethod,
    language,
    raw_text: rawText,
    upload_path: uploadPath,
    subtotal_paise: totals.subtotal,
    subtotal_display: formatPaise(totals.subtotal),
    total_paise: totals.total,
    total_display: formatPaise(totals.total),
    upi_link: null,
    fulfillment: "pickup",
    delivery_note: null,
    created_at: null,
    lines: lines.map(lineJson),
  };
}

async function orderDtoIn(client: Querier, orderId: string): Promise<OrderDto | null> {
  const rows = await rowsOf(
    client,
    `SELECT id, shop_id, status, pay_method, language, raw_text, upload_path, subtotal_paise, total_paise, upi_link, fulfillment, delivery_note, created_at FROM orders WHERE id = $1`,
    [orderId],
  );
  if (rows.length === 0) return null;
  const lineRows = await rowsOf(
    client,
    `SELECT l.id, l.product_id, l.raw_phrase, l.qty, l.fulfilled_qty, l.price_paise, l.line_total_paise,
            l.match_confidence, l.match_reason, l.decision, p.sku, p.name
     FROM order_lines l LEFT JOIN products p ON p.id = l.product_id WHERE l.order_id = $1`,
    [orderId],
  );
  const withSubs = await attachOosSubstitutes(String(rows[0].shop_id), lineRows.map(draftFromRow));
  return dtoFromRow(rows[0], withSubs);
}

function dtoFromRow(row: Row, lines: DraftLine[]): OrderDto {
  const subtotal = Math.round(Number(row.subtotal_paise ?? 0));
  const total = Math.round(Number(row.total_paise ?? 0));
  return {
    id: String(row.id),
    status: String(row.status) as OrderStatus,
    pay_method: row.pay_method ? String(row.pay_method) : null,
    language: row.language ? String(row.language) : null,
    raw_text: String(row.raw_text ?? ""),
    upload_path: row.upload_path ? String(row.upload_path) : null,
    subtotal_paise: subtotal,
    subtotal_display: formatPaise(subtotal),
    total_paise: total,
    total_display: formatPaise(total),
    upi_link: row.upi_link ? String(row.upi_link) : null,
    fulfillment: row.fulfillment === "delivery" ? "delivery" : "pickup",
    delivery_note: row.delivery_note ? String(row.delivery_note) : null,
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at ? String(row.created_at) : null,
    lines: lines.map(lineJson),
  };
}

function lineJson(line: DraftLine): Record<string, unknown> {
  return {
    raw_phrase: line.rawPhrase,
    sku: line.sku,
    name: line.productName,
    qty: line.qty,
    fulfilled_qty: line.fulfilledQty,
    price_paise: line.pricePaise,
    price_display: line.pricePaise == null ? null : formatPaise(line.pricePaise),
    line_total_paise: line.lineTotalPaise,
    line_total_display: line.lineTotalPaise == null ? null : formatPaise(line.lineTotalPaise),
    match_confidence: line.matchConfidence,
    match_reason: line.matchReason,
    decision: line.decision,
    substitutes: Array.isArray(line.substitutes) ? line.substitutes.filter(Boolean) : [],
  };
}

function reorderDto(row: Row): Record<string, unknown> {
  const suggested = Number(row.suggested_qty ?? 0);
  const price = Math.round(Number(row.price_paise ?? 0));
  const lineCost = Math.round(suggested * price);
  return {
    id: String(row.id),
    shop_id: String(row.shop_id),
    product_id: String(row.product_id),
    supplier_id: String(row.supplier_id),
    supplier_name: row.supplier_name ? String(row.supplier_name) : null,
    sku: String(row.sku),
    name: String(row.name),
    suggested_qty: suggested,
    confidence: Number(row.confidence ?? 0),
    explanation: String(row.explanation ?? ""),
    status: String(row.status),
    line_cost_paise: lineCost,
    line_cost_display: formatPaise(lineCost),
    created_at: iso(row.created_at),
    resolved_at: row.resolved_at ? iso(row.resolved_at) : null,
  };
}

/** Reply language for this turn: latest message, then the order's first message, then saved defaults. */
export function replyLanguageFor(order: Row | null, text: string, profileLanguage?: string | null): LanguageId {
  const locked = currentChatScope()?.lockedLanguage;
  if (locked) return locked;
  const orderLanguage = order && typeof order.language === "string" && isLanguageId(order.language) ? order.language : null;
  // A persisted order language is the last confident per-turn language: bare replies ("2", "ok")
  // keep it instead of reverting to the order's first message.
  return resolveReplyLanguage({
    latest: text,
    recent: order && !orderLanguage ? [String(order.raw_text ?? "")] : [],
    saved: orderLanguage ?? profileLanguage,
  });
}

/** Reply language for this turn, saved on the order so bot-side canned replies follow the customer's current language. */
async function turnLanguage(order: Row, text: string, profileLanguage?: string | null): Promise<LanguageId> {
  const language = replyLanguageFor(order, text, profileLanguage);
  if (order.language !== language && order.id) {
    await query(`UPDATE orders SET language = $2 WHERE id = $1`, [order.id, language]);
    order.language = language;
  }
  return language;
}

function languageOf(order: Row): LanguageId {
  const locked = currentChatScope()?.lockedLanguage;
  if (locked) return locked;
  return typeof order.language === "string" && isLanguageId(order.language) ? order.language : "hinglish";
}

function matchText(line: ExtractedLine): string {
  const gloss = line.gloss?.trim() ?? "";
  const phrase = line.phrase.trim();
  if (!gloss) return forMatchPhrase(phrase);
  const glossNorm = forMatchPhrase(gloss);
  const phraseNorm = forMatchPhrase(phrase);
  // Same product after qty/plural fold (e.g. gloss "biscuit" + phrase "2 biscuits").
  // Concatenating those made "biscuit 2 biscuit" and tied Parle-G against Glucose rows.
  if (glossNorm && (!phraseNorm || glossNorm === phraseNorm)) return glossNorm;
  if (glossNorm && phraseNorm) {
    const glossToks = new Set(glossNorm.split(" ").filter(Boolean));
    const phraseToks = phraseNorm.split(" ").filter(Boolean);
    const phraseOnlyProduct = phraseToks.every((tok) => /^\d+$/.test(tok) || glossToks.has(tok));
    if (phraseOnlyProduct) return glossNorm;
  }
  if (gloss.toLowerCase() !== phrase.toLowerCase()) {
    return forMatchPhrase(`${gloss}. ${phrase}`);
  }
  return phraseNorm || glossNorm || phrase;
}

/** Strip a leading buy-count and light English plurals so "2 biscuits" / "brushes" hit aliases. */
export function forMatchPhrase(text: string): string {
  return normalizeMatchPhrase(toAsciiDigits(text)) || text;
}

function assertUuid(value: string, label: string): void {
  if (!UUID_RE.test(value)) throw new HttpError(400, `${label} must be a uuid`);
}

function textArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  return [];
}

function bool(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1;
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return new Date(0).toISOString();
}

function norm(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
}
