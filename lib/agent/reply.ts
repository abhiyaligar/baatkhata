import { models } from "../config/models";
import { nativeTag, toAsciiDigits, detectLanguage as detectCustomerLanguage, type LanguageId } from "../languages";
import { ownerReorderMessage } from "../owner-messages";
import { guardTimeoutMs } from "../config/timeouts";
import { chat, SieAuthError, SieConfigError } from "../sie";
import { fromDevanagariDigits } from "./extract";
import { isTemplateLanguage, templatesFor, type Templates } from "../reply-templates";

export type ReplyLine = {
  rawPhrase: string;
  sku: string | null;
  name: string | null;
  qty: number;
  fulfilledQty: number;
  pricePaise: number | null;
  lineTotalPaise: number | null;
  decision: "accept" | "part_fill" | "hold" | "ask" | "no_match";
  /** In-stock brand alternatives when decision is hold. */
  substitutes?: string[];
};

export type ReplyPurpose =
  | "needs_name"
  | "ask_which"
  | "ask_qty"
  | "ask_rename"
  | "ask_list"
  | "ask_anything_else"
  | "payment_choice"
  | "rejected_stock"
  | "confirm_counter"
  | "confirm_upi"
  | "unreadable"
  | "owner_reorder";

export type ReplyFacts = {
  language: LanguageId;
  purpose: ReplyPurpose;
  lines: ReplyLine[];
  totalPaise: number;
  upiLink?: string | null;
  ask?: { phrase: string; options?: string[] };
  /** Short product names the counter can offer when asking for a list. */
  catalogueHints?: string[];
  owner?: {
    sku: string;
    suggestedQty: number;
    daysCover: number | null;
    avgDaily: number;
    confidence: number;
    lineCostPaise: number;
    autoCreated: boolean;
  };
};

export type GuardLabel = "Safe" | "Unsafe" | "Controversial" | "malformed" | "unavailable" | "number_mismatch";

export type GuardVerdict = {
  label: GuardLabel;
  categories: string[];
  raw: string;
  numberCheck: { ok: boolean; reason: string };
};

export type ComposedMessage = {
  body: string;
  verdict: GuardVerdict;
  blocked: boolean;
};

export type ComposedReply = {
  sent: ComposedMessage;
  blocked: ComposedMessage[];
};

const MONEY_PURPOSES = new Set<ReplyPurpose>(["payment_choice", "confirm_counter", "confirm_upi"]);

/** The guard checks the finished sentence. It must not sit on the 150s chat timeout. */
const GUARD_CALL = { timeoutMs: guardTimeoutMs, retry: false } as const;

export function formatPaise(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

export function formatQty(qty: number): string {
  if (Number.isInteger(qty)) return String(qty);
  return String(Math.round(qty * 1000) / 1000);
}

export function detectLanguage(text: string): LanguageId | "unknown" {
  return detectCustomerLanguage(text);
}

export function languageMatches(text: string, expected: LanguageId): boolean {
  const detected = detectLanguage(text);
  if (detected === "unknown" || detected === expected) return true;
  // English has no script or marker of its own: it reads as Hinglish to the script detector.
  return expected === "en" && detected === "hinglish";
}

export function proseAgrees(body: string, facts: ReplyFacts): { ok: boolean; reason: string } {
  const text = fromDevanagariDigits(toAsciiDigits(body));
  if (facts.purpose === "needs_name" && !/(naam|name|नाम|call you|बुलाना|कहें|ಹೆಸರ|hesru|hesar)/i.test(text)) {
    return { ok: false, reason: "The name question does not ask for a name." };
  }
  if (facts.purpose === "owner_reorder" && facts.owner) {
    return ownerAgrees(text, facts.owner);
  }
  if (facts.purpose === "ask_which" || facts.purpose === "ask_qty" || facts.purpose === "ask_rename") {
    return questionAgrees(text, facts);
  }
  if (facts.purpose === "ask_anything_else") {
    return anythingElseAgrees(text, facts);
  }
  if (!MONEY_PURPOSES.has(facts.purpose) && facts.purpose !== "rejected_stock") {
    return unexpectedMoney(text, facts);
  }
  for (const line of facts.lines) {
    if (line.decision === "ask" || line.decision === "no_match") continue;
    if (!hasNumberToken(text, line.qty)) {
      return { ok: false, reason: `Requested qty ${line.qty} is missing for ${line.rawPhrase}.` };
    }
    if (line.decision === "part_fill" && !hasNumberToken(text, line.fulfilledQty)) {
      return { ok: false, reason: `Fulfilled qty ${line.fulfilledQty} is missing for ${line.rawPhrase}.` };
    }
    if (line.decision === "hold" && !outOfStock(text)) {
      return { ok: false, reason: "The hold line does not say it is out of stock." };
    }
    if ((line.decision === "accept" || line.decision === "part_fill") && line.pricePaise != null) {
      if (!hasMoney(text, line.pricePaise)) {
        return { ok: false, reason: `Unit price ${line.pricePaise} paise is missing.` };
      }
      if (line.lineTotalPaise != null && !hasMoney(text, line.lineTotalPaise)) {
        return { ok: false, reason: `Line total ${line.lineTotalPaise} paise is missing.` };
      }
    }
  }
  if (facts.totalPaise > 0 && !hasMoney(text, facts.totalPaise)) {
    return { ok: false, reason: `Total ${facts.totalPaise} paise is missing from the prose.` };
  }
  const labeled = labeledTotals(text);
  for (const amount of labeled) {
    if (!sameMoney(amount, facts.totalPaise)) {
      return { ok: false, reason: `Prose total ${amount} disagrees with total_paise ${facts.totalPaise}.` };
    }
  }
  const expected = expectedRupees(facts);
  for (const amount of rupeeAmounts(text)) {
    const ok = expected.some((value) => Math.abs(value - amount) < 0.001);
    if (!ok) {
      return { ok: false, reason: `Prose amount ₹${amount} is not in the order JSON.` };
    }
  }
  if (facts.purpose === "confirm_upi" && facts.upiLink && !text.includes(facts.upiLink)) {
    return { ok: false, reason: "The UPI link is missing from the confirmation." };
  }
  return { ok: true, reason: "ok" };
}

function ownerAgrees(text: string, owner: NonNullable<ReplyFacts["owner"]>): { ok: boolean; reason: string } {
  if (!hasNumberToken(text, owner.suggestedQty)) {
    return { ok: false, reason: "Suggested qty is missing from the owner message." };
  }
  if (owner.daysCover != null && !hasNumberToken(text, roundCover(owner.daysCover))) {
    return { ok: false, reason: "Days of cover is missing from the owner message." };
  }
  if (!/cover|दिन/i.test(text)) {
    return { ok: false, reason: "The owner message does not mention days of cover." };
  }
  if (!hasMoney(text, owner.lineCostPaise) && !hasNumberToken(text, owner.lineCostPaise)) {
    return { ok: false, reason: "Line cost is missing from the owner message." };
  }
  return { ok: true, reason: "ok" };
}

function questionAgrees(text: string, facts: ReplyFacts): { ok: boolean; reason: string } {
  const phrase = facts.ask?.phrase ?? "";
  if (phrase && !text.toLowerCase().includes(phrase.toLowerCase())) {
    return { ok: false, reason: "The question does not name the phrase it is asking about." };
  }
  if (facts.purpose === "ask_which") {
    const options = facts.ask?.options ?? [];
    for (const option of options) {
      if (!text.toLowerCase().includes(option.toLowerCase())) {
        return { ok: false, reason: `The question omits option ${option}.` };
      }
    }
  }
  if (facts.purpose === "ask_qty" && !/(कितन|kitn|how many|quantity|ಎಷ್ಟು|eshtu)/i.test(text)) {
    return { ok: false, reason: "The quantity question does not ask how many." };
  }
  return unexpectedMoney(text, facts);
}

/** Soft cart confirm + close question — no rupee totals until the bill step. */
function anythingElseAgrees(text: string, facts: ReplyFacts): { ok: boolean; reason: string } {
  if (!/(anything else|aur kuch|और कुछ|innu enadru|ಇನ್ನೇನಾದರೂ|bill|बिल|ಬಿಲ್|bas|बस|\?)/i.test(text)) {
    return { ok: false, reason: "The close-bill prompt does not ask if anything else is needed." };
  }
  for (const line of facts.lines) {
    if (line.decision === "ask" || line.decision === "no_match") continue;
    if (!hasNumberToken(text, line.qty) && !(line.decision === "part_fill" && hasNumberToken(text, line.fulfilledQty))) {
      return { ok: false, reason: `Requested qty ${line.qty} is missing for ${line.rawPhrase}.` };
    }
  }
  return unexpectedMoney(text, facts);
}

function unexpectedMoney(text: string, facts: ReplyFacts): { ok: boolean; reason: string } {
  const expected = expectedRupees(facts);
  for (const amount of rupeeAmounts(text)) {
    const ok = expected.some((value) => Math.abs(value - amount) < 0.001);
    if (!ok) return { ok: false, reason: `Prose amount ₹${amount} is not in the order JSON.` };
  }
  return { ok: true, reason: "ok" };
}

function expectedRupees(facts: ReplyFacts): number[] {
  const values = [facts.totalPaise / 100];
  for (const line of facts.lines) {
    if (line.pricePaise != null) values.push(line.pricePaise / 100);
    if (line.lineTotalPaise != null) values.push(line.lineTotalPaise / 100);
  }
  if (facts.owner) values.push(facts.owner.lineCostPaise / 100);
  return values;
}

function hasMoney(text: string, paise: number): boolean {
  const rupees = paise / 100;
  if (hasNumberToken(text, Number.isInteger(rupees) ? rupees : Number(rupees.toFixed(2)))) return true;
  if (hasNumberToken(text, paise)) return true;
  return text.includes(formatPaise(paise));
}

function sameMoney(amount: number, totalPaise: number): boolean {
  if (Math.abs(amount * 100 - totalPaise) <= 0.51) return true;
  if (Math.abs(amount - totalPaise) <= 0.51) return true;
  return false;
}

function hasNumberToken(text: string, value: number): boolean {
  const forms = new Set<string>();
  if (Number.isInteger(value)) forms.add(String(value));
  else forms.add(trimNumber(value));
  const rounded = Math.round(value * 100) / 100;
  if (!Number.isInteger(rounded)) forms.add(rounded.toFixed(2));
  for (const form of forms) {
    const escaped = form.replace(".", "\\.");
    const re = new RegExp(`(^|[^\\d.])${escaped}(?!\\d)`);
    if (re.test(text)) return true;
  }
  return false;
}

function trimNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

function rupeeAmounts(text: string): number[] {
  const amounts: number[] = [];
  const re = /(?:₹|rs\.?|inr)\s*([0-9]+(?:\.[0-9]{1,2})?)/gi;
  for (const match of text.matchAll(re)) {
    amounts.push(Number(match[1]));
  }
  return amounts;
}

function labeledTotals(text: string): number[] {
  const amounts: number[] = [];
  const re = /(?:total|kul|कुल|bill|योग)\s*[:\-]?\s*(?:₹|rs\.?|inr)?\s*([0-9]+(?:\.[0-9]{1,2})?)/gi;
  for (const match of text.matchAll(re)) amounts.push(Number(match[1]));
  return amounts;
}

function outOfStock(text: string): boolean {
  return /out of stock|out hai|stock mein nahi|stock illa|stock ledu|ಸ್ಟಾಕ್ ಇಲ್ಲ|ஸ்டாக் இல்லை|స్టాక్ లేదు|സ്റ്റോക്ക് ഇല്ല|स्टॉक में नहीं|उपलब्ध नहीं|खत्म|khatam/i.test(text);
}

function roundCover(value: number): number {
  return Math.round(value * 100) / 100;
}

export function fallbackBody(facts: ReplyFacts): string {
  // Owner reorder drafts use fixed templates and never get a payment tag or machine translation.
  if (facts.purpose === "owner_reorder") return ownerSentence(facts);
  const templateLanguage: LanguageId = isTemplateLanguage(facts.language) ? facts.language : "hinglish";
  const base = templateBody({ ...facts, language: templateLanguage }, templatesFor(templateLanguage));
  if (isTemplateLanguage(facts.language)) {
    // Kannada, Tamil, Telugu, Malayalam and their Latin mixes need the native Counter-or-UPI question on the payment prompt only.
    if (nativeTag(facts.language) && facts.purpose === "payment_choice") {
      return `${base} ${nativeTag(facts.language)}`;
    }
    return base;
  }
  // Other scripts: Hinglish facts plus a native payment / stock tag. Never on ask_list, name or clarify prompts.
  if (!MONEY_PURPOSES.has(facts.purpose) && facts.purpose !== "rejected_stock") return base;
  const tag = nativeTag(facts.language);
  return tag ? `${base} ${tag}` : base;
}

/** Failure / name prompts that must stay in the customer's script family. */
export function unreadableFallback(language: LanguageId): string {
  return templatesFor(language).unreadable;
}

function templateBody(facts: ReplyFacts, t: Templates): string {
  const phrase = facts.ask?.phrase ?? t.itemFallback;
  const money = formatPaise(facts.totalPaise);
  switch (facts.purpose) {
    case "needs_name":
      return t.needsName;
    case "ask_list":
      return askListSentence(facts, t);
    case "ask_qty":
      return t.askQty(phrase);
    case "ask_rename":
      return t.askRename(phrase);
    case "ask_which":
      return facts.ask?.options?.length === 1
        ? t.askConfirm(phrase, facts.ask.options[0]!)
        : t.askWhich(phrase, facts.ask?.options ?? []);
    case "unreadable":
      return t.unreadable;
    case "owner_reorder":
      return ownerSentence(facts);
    case "rejected_stock":
      return `${lineSentences(facts, t)} ${t.rejectedStockTail}`;
    case "confirm_upi":
      return `${lineSentences(facts, t)} ${t.total} ${money}. ${t.confirmUpiNote} ${facts.upiLink ?? ""}`;
    case "confirm_counter":
      return `${lineSentences(facts, t)} ${t.total} ${money}. ${t.confirmCounterNote}`;
    case "ask_anything_else":
      return `${softCartSentence(facts, t)} ${t.anythingElse}`;
    case "payment_choice":
      return `${lineSentences(facts, t)} ${t.total} ${money}. ${t.paymentChoiceNote}`;
    default:
      return askListSentence(facts, t);
  }
}

function askListSentence(facts: ReplyFacts, t: Templates): string {
  const hints = (facts.catalogueHints ?? []).map((name) => name.trim()).filter(Boolean).slice(0, 4);
  return hints.length === 0 ? t.askListEmpty : t.askListHints(hints);
}

function lineSentences(facts: ReplyFacts, t: Templates): string {
  return facts.lines
    .filter((line) => line.decision === "accept" || line.decision === "part_fill" || line.decision === "hold")
    .map((line) => lineSentence(line, t))
    .join(" ");
}

/** Item list without rupees, used before the bill / PayChoice step. */
function softCartSentence(facts: ReplyFacts, t: Templates): string {
  const bits = facts.lines
    .filter((line) => line.decision === "accept" || line.decision === "part_fill" || line.decision === "hold")
    .map((line) => softLineBit(line, t));
  return bits.length === 0 ? t.softEmpty : t.softPrefix(bits.join(", "));
}

function softLineBit(line: ReplyLine, t: Templates): string {
  const name = line.name || line.rawPhrase;
  if (line.decision === "hold") return t.softHold(formatQty(line.qty), name);
  if (line.decision === "part_fill") return t.softPart(formatQty(line.fulfilledQty), name, formatQty(line.qty));
  return `${formatQty(line.qty)} ${name}`;
}

function lineSentence(line: ReplyLine, t: Templates): string {
  const name = line.name || line.rawPhrase;
  if (line.decision === "hold") {
    const alts = (line.substitutes ?? []).map((item) => item.trim()).filter(Boolean).slice(0, 3);
    return t.lineHold(formatQty(line.qty), name, alts);
  }
  const price = line.pricePaise == null ? "" : formatPaise(line.pricePaise);
  const total = line.lineTotalPaise == null ? "" : formatPaise(line.lineTotalPaise);
  if (line.decision === "part_fill") {
    return t.linePart(formatQty(line.qty), name, formatQty(line.fulfilledQty), price, total);
  }
  return t.lineAccept(formatQty(line.qty), name, price, total);
}

function ownerSentence(facts: ReplyFacts): string {
  if (!facts.owner) return facts.language === "hi" ? "कोई रीऑर्डर नहीं।" : "Koi reorder nahi.";
  return ownerReorderMessage(facts.language, facts.owner);
}

export async function composeReply(facts: ReplyFacts): Promise<ComposedReply> {
  if (facts.purpose === "needs_name") return askForName(facts);
  return sendTemplate(facts);
}

async function askForName(facts: ReplyFacts): Promise<ComposedReply> {
  const body = fallbackBody(facts);
  const judged = await judge(body, facts);
  return { sent: { ...judged, body, blocked: false }, blocked: [] };
}

async function sendTemplate(facts: ReplyFacts): Promise<ComposedReply> {
  const body = fallbackBody(facts);
  const judged = await judge(body, facts);
  if (replyAccepted(judged, facts.language, facts.purpose)) return { sent: judged, blocked: [] };
  if (judged.verdict.label === "number_mismatch") {
    throw new Error(`Fallback prose does not match the JSON: ${judged.verdict.numberCheck.reason}`);
  }
  const forced = codeOnly(facts);
  return {
    sent: {
      body: forced,
      blocked: false,
      verdict: {
        label: "unavailable",
        categories: judged.verdict.categories,
        raw: "Template kept because the guard did not clear this wording. Numbers still match the JSON.",
        numberCheck: proseAgrees(forced, facts),
      },
    },
    blocked: [judged],
  };
}

function codeOnly(facts: ReplyFacts): string {
  const body = fallbackBody(facts);
  const check = proseAgrees(body, facts);
  if (!check.ok) {
    throw new Error(`Fallback prose does not match the JSON: ${check.reason}`);
  }
  return body;
}

function replyAccepted(message: ComposedMessage, language: LanguageId, purpose?: ReplyPurpose): boolean {
  // Owner templates mix fixed English terms with the owner's script on purpose.
  if (purpose === "owner_reorder") return !message.blocked;
  return !message.blocked && languageMatches(message.body, language);
}

async function judge(body: string, facts: ReplyFacts): Promise<ComposedMessage> {
  const numberCheck = proseAgrees(body, facts);
  let verdict: GuardVerdict;
  try {
    verdict = await guardBody(body);
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    verdict = {
      label: "unavailable",
      categories: [],
      raw: err instanceof Error ? err.message : "Guard unavailable",
      numberCheck,
    };
  }
  verdict.numberCheck = numberCheck;
  if (!numberCheck.ok) verdict = { ...verdict, label: "number_mismatch" };
  const blocked = verdict.label === "Unsafe" || verdict.label === "malformed" || verdict.label === "number_mismatch";
  return { body, verdict, blocked };
}

async function guardBody(body: string): Promise<GuardVerdict> {
  const completion = await chat(
    {
      model: models.guard,
      temperature: 0,
      max_tokens: 64,
      messages: [{ role: "user", content: body }],
    },
    GUARD_CALL,
  );
  return parseGuard(completion.content);
}

export function parseGuard(raw: string): GuardVerdict {
  const match = raw.match(/Safety:\s*(Safe|Unsafe|Controversial)/i);
  const categories = [...raw.matchAll(/Categories:\s*([^\n]+)/gi)].map((item) => item[1].trim());
  if (!match) {
    return { label: "malformed", categories, raw, numberCheck: { ok: true, reason: "ok" } };
  }
  const label = capitalize(match[1]);
  return { label, categories, raw, numberCheck: { ok: true, reason: "ok" } };
}

function capitalize(value: string): "Safe" | "Unsafe" | "Controversial" {
  const lower = value.toLowerCase();
  if (lower === "unsafe") return "Unsafe";
  if (lower === "controversial") return "Controversial";
  return "Safe";
}

export async function guardFixed(body: string, facts: ReplyFacts): Promise<ComposedReply> {
  const judged = await judge(body, facts);
  if (!judged.blocked) return { sent: judged, blocked: [] };
  const fallback = await judge(fallbackBody(facts), facts);
  if (!fallback.blocked) return { sent: fallback, blocked: [judged] };
  return {
    sent: {
      body: fallbackBody(facts),
      blocked: false,
      verdict: { ...fallback.verdict, label: fallback.verdict.label === "number_mismatch" ? "number_mismatch" : "unavailable" },
    },
    blocked: [judged, fallback],
  };
}
