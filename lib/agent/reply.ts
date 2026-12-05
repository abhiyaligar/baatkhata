import { models } from "../config/models";
import { nativeTag, toAsciiDigits, detectLanguage as detectCustomerLanguage, type LanguageId } from "../languages";
import { guardTimeoutMs } from "../config/timeouts";
import { chat, SieAuthError, SieConfigError } from "../sie";
import { fromDevanagariDigits } from "./extract";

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
  return detected === "unknown" || detected === expected;
}

export function proseAgrees(body: string, facts: ReplyFacts): { ok: boolean; reason: string } {
  const text = fromDevanagariDigits(toAsciiDigits(body));
  if (facts.purpose === "needs_name" && !/(naam|name|नाम|call you|बुलाना|कहें)/i.test(text)) {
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
  if (facts.purpose === "ask_qty" && !/(कितन|kitn|how many|quantity)/i.test(text)) {
    return { ok: false, reason: "The quantity question does not ask how many." };
  }
  return unexpectedMoney(text, facts);
}

/** Soft cart confirm + close question — no rupee totals until the bill step. */
function anythingElseAgrees(text: string, facts: ReplyFacts): { ok: boolean; reason: string } {
  if (!/(anything else|aur kuch|और कुछ|bill|बिल|bas|बस|\?)/i.test(text)) {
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
  return /out of stock|out hai|stock mein nahi|स्टॉक में नहीं|उपलब्ध नहीं|खत्म|khatam/i.test(text);
}

function roundCover(value: number): number {
  return Math.round(value * 100) / 100;
}

export function fallbackBody(facts: ReplyFacts): string {
  if (facts.language === "hi") return hindiFallback(facts);
  if (facts.language === "hinglish") return hinglishFallback(facts);
  // Kannada / Kanglish get native unreadables (and other templates when purpose needs them).
  // Do not fall through to Hindi — shop Owner language must never leak into Counter copy.
  if (facts.language === "kn" || facts.language === "kanglish") {
    if (facts.purpose === "unreadable") return unreadableFallback(facts.language);
    if (facts.purpose === "needs_name") return needsNameFallback(facts.language);
  }
  const base = hinglishFallback({ ...facts, language: "hinglish" });
  // Payment / stock tags only — never append "Counter or UPI?" onto ask_list / name / clarify prompts.
  if (!MONEY_PURPOSES.has(facts.purpose) && facts.purpose !== "rejected_stock") return base;
  const tag = nativeTag(facts.language);
  return tag ? `${base} ${tag}` : base;
}

/** Failure / name prompts that must stay in the customer's script family. */
export function unreadableFallback(language: LanguageId): string {
  switch (language) {
    case "hi":
      return "दुकान यह संदेश पढ़ नहीं पाई। कृपया फिर से भेजें।";
    case "kn":
      return "ದುಕಾನ ಈ ಸಂದೇಶ ಓದಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಕಳುಹಿಸಿ.";
    case "kanglish":
      return "Dukaan ee message oodakke agilla. Dayavittu matte kalisi.";
    default:
      return "Dukaan yeh message padh nahi payi. Kripya phir se bhejein.";
  }
}

function needsNameFallback(language: "kn" | "kanglish"): string {
  if (language === "kn") {
    return "ನಮಸ್ಕಾರ! ಆರ್ಡರ್‌ಗಾಗಿ ನಿಮ್ಮನ್ನು ಯಾವ ಹೆಸರಿನಿಂದ ಕರೆಯೋಣ?";
  }
  return "Namaskara! Order ge nimmannu yaava hesru inda kareyali?";
}

function hinglishFallback(facts: ReplyFacts): string {
  switch (facts.purpose) {
    case "needs_name":
      return "Namaste! Order ke liye aapko kya naam se bulaun?";
    case "ask_list":
      return askListSentence(facts, "hinglish");
    case "ask_qty":
      return `"${facts.ask?.phrase ?? "item"}" kitne chahiye?`;
    case "ask_rename":
      return `"${facts.ask?.phrase ?? "item"}" ka doosra naam kya hai?`;
    case "ask_which": {
      const options = facts.ask?.options ?? [];
      return `"${facts.ask?.phrase ?? "item"}" ke liye ${options.join(" ya ")}? Kaunsa chahiye?`;
    }
    case "unreadable":
      return unreadableFallback("hinglish");
    case "owner_reorder":
      return ownerSentence(facts, "hinglish");
    case "rejected_stock":
      return `${lineSentences(facts, "hinglish")} Catalogue mein mil gaya, lekin abhi stock mein nahi hai — order hold pe hai.`;
    case "confirm_upi":
      return `${lineSentences(facts, "hinglish")} Total ${formatPaise(facts.totalPaise)}. UPI draft ready (payment not collected yet): ${facts.upiLink ?? ""}`;
    case "confirm_counter":
      return `${lineSentences(facts, "hinglish")} Total ${formatPaise(facts.totalPaise)}. Order counter pe hold hai — pay when you pick up.`;
    case "ask_anything_else":
      return `${softCartSentence(facts, "hinglish")} Aur kuch chahiye, ya bill banaun?`;
    case "payment_choice":
      return `${lineSentences(facts, "hinglish")} Total ${formatPaise(facts.totalPaise)}. Counter pe doge ya UPI? Add/remove, qty change, OOS skip, ya "uske jagah …" substitute likh do.`;
    default:
      return askListSentence(facts, "hinglish");
  }
}

function hindiFallback(facts: ReplyFacts): string {
  switch (facts.purpose) {
    case "needs_name":
      return "नमस्ते! ऑर्डर के लिए आपको किस नाम से बुलाएँ?";
    case "ask_list":
      return askListSentence(facts, "hi");
    case "ask_qty":
      return `"${facts.ask?.phrase ?? "सामान"}" कितने चाहिए?`;
    case "ask_rename":
      return `"${facts.ask?.phrase ?? "सामान"}" का दूसरा नाम क्या है?`;
    case "ask_which": {
      const options = facts.ask?.options ?? [];
      return `"${facts.ask?.phrase ?? "सामान"}" के लिए ${options.join(" या ")}? कौन सा चाहिए?`;
    }
    case "unreadable":
      return unreadableFallback("hi");
    case "owner_reorder":
      return ownerSentence(facts, "hi");
    case "rejected_stock":
      return `${lineSentences(facts, "hi")} कैटलॉग में मिल गया, लेकिन अभी स्टॉक में नहीं है — ऑर्डर होल्ड पर है।`;
    case "confirm_upi":
      return `${lineSentences(facts, "hi")} कुल ${formatPaise(facts.totalPaise)}। यह UPI लिंक भुगतान का वादा नहीं है: ${facts.upiLink ?? ""}`;
    case "confirm_counter":
      return `${lineSentences(facts, "hi")} कुल ${formatPaise(facts.totalPaise)}। ऑर्डर काउंटर पर रखा है।`;
    case "ask_anything_else":
      return `${softCartSentence(facts, "hi")} और कुछ चाहिए, या बिल बनाऊँ?`;
    case "payment_choice":
      return `${lineSentences(facts, "hi")} कुल ${formatPaise(facts.totalPaise)}। काउंटर पर देंगे या UPI? जोड़ें/हटाएँ, मात्रा बदलें, आउट-ऑफ़-स्टॉक छोड़ें, या “उसके जगह …” लिख दें।`;
    default:
      return askListSentence(facts, "hi");
  }
}

function askListSentence(facts: ReplyFacts, language: "hi" | "hinglish"): string {
  const hints = (facts.catalogueHints ?? []).map((name) => name.trim()).filter(Boolean).slice(0, 4);
  if (language === "hi") {
    if (hints.length === 0) {
      return "आज क्या ऑर्डर करना चाहेंगे? सूची लिखिए, आवाज़ भेजिए, या चिट की फोटो लगाइए।";
    }
    return `आज क्या ऑर्डर करना चाहेंगे? जैसे ${hints.join(", ")} — मात्रा के साथ भेज दीजिए।`;
  }
  if (hints.length === 0) {
    return "What would you like to order today? Type a list, send a voice note, or a photo of the chit.";
  }
  return `What would you like to order today? We have ${hints.join(", ")} — just say how many.`;
}

function lineSentences(facts: ReplyFacts, language: "hi" | "hinglish"): string {
  return facts.lines
    .filter((line) => line.decision === "accept" || line.decision === "part_fill" || line.decision === "hold")
    .map((line) => lineSentence(line, language))
    .join(" ");
}

/** Item list without rupees — used before the bill / PayChoice step. */
function softCartSentence(facts: ReplyFacts, language: "hi" | "hinglish"): string {
  const bits = facts.lines
    .filter((line) => line.decision === "accept" || line.decision === "part_fill" || line.decision === "hold")
    .map((line) => softLineBit(line, language));
  if (bits.length === 0) {
    return language === "hi" ? "ठीक है।" : "Theek hai.";
  }
  const list = bits.join(", ");
  return language === "hi" ? `ठीक है — ${list}.` : `Theek hai — ${list}.`;
}

function softLineBit(line: ReplyLine, language: "hi" | "hinglish"): string {
  const name = line.name || line.rawPhrase;
  if (line.decision === "hold") {
    return language === "hi"
      ? `${formatQty(line.qty)} ${name} (स्टॉक में नहीं)`
      : `${formatQty(line.qty)} ${name} (out of stock)`;
  }
  if (line.decision === "part_fill") {
    return language === "hi"
      ? `${formatQty(line.fulfilledQty)} ${name} (माँगे ${formatQty(line.qty)})`
      : `${formatQty(line.fulfilledQty)} ${name} (asked ${formatQty(line.qty)})`;
  }
  return `${formatQty(line.qty)} ${name}`;
}

function lineSentence(line: ReplyLine, language: "hi" | "hinglish"): string {
  const name = line.name || line.rawPhrase;
  if (line.decision === "hold") {
    const alts = (line.substitutes ?? []).map((item) => item.trim()).filter(Boolean).slice(0, 3);
    if (language === "hi") {
      const hint =
        alts.length > 0 ? ` विकल्प: ${alts.join(" / ")} — “उसके जगह …” लिख सकते हैं।` : "";
      return `${formatQty(line.qty)} ${name} मैच हो गया, लेकिन स्टॉक में नहीं / out of stock है।${hint}`;
    }
    const hint =
      alts.length > 0 ? ` Try ${alts.join(" / ")} instead — bolo "uske jagah …".` : "";
    return `${formatQty(line.qty)} ${name} matched, lekin out of stock hai.${hint}`;
  }
  const price = line.pricePaise == null ? "" : formatPaise(line.pricePaise);
  const total = line.lineTotalPaise == null ? "" : formatPaise(line.lineTotalPaise);
  if (line.decision === "part_fill") {
    return language === "hi"
      ? `${formatQty(line.qty)} ${name} माँगे, ${formatQty(line.fulfilledQty)} मिलेंगे। ${price} प्रति, लाइन ${total}।`
      : `Aapne ${formatQty(line.qty)} ${name} maange, ${formatQty(line.fulfilledQty)} denge. ${price} each, line ${total}.`;
  }
  return language === "hi"
    ? `${formatQty(line.qty)} ${name} ${price} प्रति, लाइन ${total}।`
    : `${formatQty(line.qty)} ${name} ${price} each, line ${total}.`;
}

function ownerSentence(facts: ReplyFacts, language: "hi" | "hinglish"): string {
  const owner = facts.owner;
  if (!owner) return language === "hi" ? "कोई रीऑर्डर नहीं।" : "Koi reorder nahi.";
  const cover = owner.daysCover == null ? "0" : trimNumber(roundCover(owner.daysCover));
  const cost = formatPaise(owner.lineCostPaise);
  if (language === "hi") {
    const action = owner.autoCreated
      ? "नियम के अंदर ऑर्डर बन गया है। सप्लायर को कॉल नहीं किया।"
      : "यह ड्राफ्ट है। हाँ या ना बताइए। अपने आप नहीं बना।";
    return `${owner.sku}: औसत रोज ${trimNumber(owner.avgDaily)}। Days of cover ${cover}। Suggested qty ${formatQty(owner.suggestedQty)}। लागत ${cost}। भरोसा ${trimNumber(owner.confidence)}। ${action}`;
  }
  const action = owner.autoCreated
    ? "Rule ke andar auto-create ho gaya. Supplier ko call nahi kiya."
    : "Yeh draft hai. Haan ya naa boliye. Auto-create nahi hua.";
  return `${owner.sku}: avg daily ${trimNumber(owner.avgDaily)}. Days of cover ${cover}. Suggested qty ${formatQty(owner.suggestedQty)}. Cost ${cost}. Confidence ${trimNumber(owner.confidence)}. ${action}`;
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
  if (replyAccepted(judged, facts.language)) return { sent: judged, blocked: [] };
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

function replyAccepted(message: ComposedMessage, language: LanguageId): boolean {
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
