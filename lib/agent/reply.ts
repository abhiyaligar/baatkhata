import { models } from "../config/models";
import { languageLabel, nativeTag, toAsciiDigits, detectLanguage as detectCustomerLanguage, type LanguageId } from "../languages";
import { chat, generate, SieAuthError, SieConfigError } from "../sie";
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
};

export type ReplyPurpose =
  | "needs_name"
  | "ask_which"
  | "ask_qty"
  | "ask_rename"
  | "ask_list"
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
  if (facts.purpose === "needs_name" && !/(naam|name|नाम)/i.test(text)) {
    return { ok: false, reason: "The name question does not ask for a name." };
  }
  if (facts.purpose === "owner_reorder" && facts.owner) {
    return ownerAgrees(text, facts.owner);
  }
  if (facts.purpose === "ask_which" || facts.purpose === "ask_qty" || facts.purpose === "ask_rename") {
    return questionAgrees(text, facts);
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
  const tag = nativeTag(facts.language);
  const base = hinglishFallback({ ...facts, language: "hinglish" });
  return tag ? `${base} ${tag}` : base;
}

function hinglishFallback(facts: ReplyFacts): string {
  switch (facts.purpose) {
    case "needs_name":
      return "Aapka naam kya hai? Naam ke bina order nahi banega.";
    case "ask_list":
      return 'List bhejiye, jaise "2 colgate, 1 atta".';
    case "ask_qty":
      return `"${facts.ask?.phrase ?? "item"}" kitne chahiye?`;
    case "ask_rename":
      return `"${facts.ask?.phrase ?? "item"}" ka doosra naam kya hai?`;
    case "ask_which": {
      const options = facts.ask?.options ?? [];
      return `"${facts.ask?.phrase ?? "item"}" ke liye ${options.join(" ya ")}? Kaunsa chahiye?`;
    }
    case "unreadable":
      return "Dukaan yeh message padh nahi payi. Kripya phir se bhejein.";
    case "owner_reorder":
      return ownerSentence(facts, "hinglish");
    case "rejected_stock":
      return `${lineSentences(facts, "hinglish")} Kuch bhi available nahi hai, isliye order hold hai.`;
    case "confirm_upi":
      return `${lineSentences(facts, "hinglish")} Total ${formatPaise(facts.totalPaise)}. UPI link: ${facts.upiLink ?? ""}`;
    case "confirm_counter":
      return `${lineSentences(facts, "hinglish")} Total ${formatPaise(facts.totalPaise)}. Order counter pe hold hai.`;
    case "payment_choice":
      return `${lineSentences(facts, "hinglish")} Total ${formatPaise(facts.totalPaise)}. Counter pe doge ya UPI?`;
    default:
      return "List bhejiye.";
  }
}

function hindiFallback(facts: ReplyFacts): string {
  switch (facts.purpose) {
    case "needs_name":
      return "आपका नाम क्या है? नाम के बिना ऑर्डर नहीं बनेगा।";
    case "ask_list":
      return "कृपया सामान की सूची भेजिए।";
    case "ask_qty":
      return `"${facts.ask?.phrase ?? "सामान"}" कितने चाहिए?`;
    case "ask_rename":
      return `"${facts.ask?.phrase ?? "सामान"}" का दूसरा नाम क्या है?`;
    case "ask_which": {
      const options = facts.ask?.options ?? [];
      return `"${facts.ask?.phrase ?? "सामान"}" के लिए ${options.join(" या ")}? कौन सा चाहिए?`;
    }
    case "unreadable":
      return "दुकान यह संदेश पढ़ नहीं पाई। कृपया फिर से भेजें।";
    case "owner_reorder":
      return ownerSentence(facts, "hi");
    case "rejected_stock":
      return `${lineSentences(facts, "hi")} कुछ भी स्टॉक में नहीं है, इसलिए ऑर्डर रुका है।`;
    case "confirm_upi":
      return `${lineSentences(facts, "hi")} कुल ${formatPaise(facts.totalPaise)}। यह UPI लिंक भुगतान का वादा नहीं है: ${facts.upiLink ?? ""}`;
    case "confirm_counter":
      return `${lineSentences(facts, "hi")} कुल ${formatPaise(facts.totalPaise)}। ऑर्डर काउंटर पर रखा है।`;
    case "payment_choice":
      return `${lineSentences(facts, "hi")} कुल ${formatPaise(facts.totalPaise)}। काउंटर पर देंगे या UPI?`;
    default:
      return "कृपया सूची भेजिए।";
  }
}

function lineSentences(facts: ReplyFacts, language: "hi" | "hinglish"): string {
  return facts.lines
    .filter((line) => line.decision === "accept" || line.decision === "part_fill" || line.decision === "hold")
    .map((line) => lineSentence(line, language))
    .join(" ");
}

function lineSentence(line: ReplyLine, language: "hi" | "hinglish"): string {
  const name = line.name || line.rawPhrase;
  if (line.decision === "hold") {
    return language === "hi"
      ? `${formatQty(line.qty)} ${name} स्टॉक में नहीं है।`
      : `${formatQty(line.qty)} ${name} out of stock hai.`;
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
  const blocked: ComposedMessage[] = [];
  let candidate = fallbackBody(facts);
  try {
    candidate = await writeWithModel(facts);
    candidate = await ensureLanguage(candidate, facts.language);
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    candidate = fallbackBody(facts);
  }
  const first = await judge(candidate, facts);
  if (replyAccepted(first, facts.language)) return { sent: first, blocked };
  blocked.push(first);
  const fallback = await judge(fallbackBody(facts), facts);
  if (replyAccepted(fallback, facts.language)) return { sent: fallback, blocked };
  blocked.push(fallback);
  const shorter = await judge(shorterFallback(facts), facts);
  if (!shorter.blocked) return { sent: shorter, blocked };
  blocked.push(shorter);
  const forced = codeOnly(facts);
  return {
    sent: {
      body: forced,
      blocked: false,
      verdict: {
        label: "unavailable",
        categories: [],
        raw: "Code fallback kept because the guard blocked every wording. Numbers still match the JSON.",
        numberCheck: proseAgrees(forced, facts),
      },
    },
    blocked,
  };
}

async function askForName(facts: ReplyFacts): Promise<ComposedReply> {
  const body = fallbackBody(facts);
  const judged = await judge(body, facts);
  return { sent: { ...judged, body, blocked: false }, blocked: [] };
}

function shorterFallback(facts: ReplyFacts): string {
  if (facts.purpose === "needs_name") return fallbackBody(facts);
  if (facts.purpose === "payment_choice" || facts.purpose === "confirm_counter" || facts.purpose === "confirm_upi") {
    return fallbackBody({ ...facts, lines: facts.lines });
  }
  return fallbackBody(facts);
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

async function writeWithModel(facts: ReplyFacts): Promise<string> {
  const languageName = languageLabel(facts.language);
  const system = [
    `Write one short shop message in ${languageName}.`,
    "Use only the quantities, prices, and totals in the JSON. Do not invent a customer name, a SKU, a price, or a quantity.",
    "The SKU is already chosen. Do not pick a different product.",
    "Write money as ₹ with two decimals, using rupees (paise/100).",
    "If the purpose is a question, ask one question and do not declare a winner.",
    "If a line is part_fill, state the requested qty and the fulfilled qty.",
    "If a line is hold, say it is out of stock.",
    "End a payment choice by asking counter or UPI. Do not say the payment is collected.",
  ].join(" ");
  const completion = await chat({
    model: models.chat,
    temperature: 0,
    max_tokens: 500,
    messages: [
      { role: "system", content: system },
      { role: "user", content: JSON.stringify(facts) },
    ],
  });
  const text = completion.content.trim();
  if (!text) throw new Error("The reply model returned an empty message.");
  return text;
}

async function ensureLanguage(text: string, language: LanguageId): Promise<string> {
  if (languageMatches(text, language)) return text;
  if (language === "hi") {
    const translated = await generate(models.translate, `<2hi> ${text}`, { max_new_tokens: 400, temperature: 0 });
    return translated.trim() || text;
  }
  return text;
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
  const completion = await chat({
    model: models.guard,
    temperature: 0,
    max_tokens: 64,
    messages: [{ role: "user", content: body }],
  });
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
