/**
 * Final-reply post-check for money totals and counts (sits next to correctSkuCount).
 * The model must quote tool numbers. This compares the rupee amounts and "N orders"-style counts
 * in its reply with the numbers the tools returned this turn. It never blocks a reply: a wrong
 * grand total is swapped for the tool's, anything else unverified gets the tool's own sentence appended.
 */

import type { OwnerReplyLanguage } from "./owner-assistant-language";
import { fastPathTemplates } from "./owner-ai-fast-path";

export type VerifiedToolResult = { name: string; content: string };

const RUPEE_RE = /(?:₹|\bRs\.?|\bINR)\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*(?:rupees|rupaye|rupay)\b/gi;
const COUNT_RE = /\b(\d+)\s+(orders?|customers?|vendors?|bills?)\b/gi;
const TOTAL_KEYS = ["total_paise", "estimated_total_paise"];

function toPaise(raw: string): number {
  return Math.round(Number(raw.replace(/,/g, "")) * 100);
}

function normalizeSentence(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the body already says this sentence, ignoring case, punctuation and quote style (curly vs straight). */
export function bodyHasSentence(body: string, sentence: string): boolean {
  const key = normalizeSentence(sentence);
  return key.length > 0 && normalizeSentence(body).includes(key);
}

function collect(value: unknown, key: string, paise: Set<number>, ints: Set<number>): void {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (key.endsWith("_paise")) paise.add(Math.round(value));
    else if (key.endsWith("_rupees")) paise.add(Math.round(value * 100));
    if (Number.isInteger(value)) ints.add(value);
  } else if (typeof value === "string") {
    for (const m of value.matchAll(RUPEE_RE)) paise.add(toPaise(m[1] ?? m[2]!));
  } else if (Array.isArray(value)) {
    ints.add(value.length);
    for (const item of value) collect(item, key, paise, ints);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) collect(v, k, paise, ints);
  }
}

function fillTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ""));
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * One correction line in the reply language for a tool result, from the fast-path templates (so it carries the
 * same facts as a tier-1 answer). Null when no template covers this tool or a field is missing.
 */
function localizedSentence(name: string, record: Record<string, unknown>, language: OwnerReplyLanguage): string | null {
  const dict = fastPathTemplates(language);
  const text = (v: unknown) => (typeof v === "string" && v ? v : null);
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  if (name === "sales_period" || name === "daily_sales") {
    const src = name === "daily_sales" ? asRecord(record.daily) : record;
    const p = name === "daily_sales" ? text(src.day) : text(asRecord(record.period).label);
    const value = text(src.sales_value_display);
    const orderValue = text(src.order_value_display);
    const units = n(name === "daily_sales" ? src.units_sold : src.units_total);
    const orders = n(src.order_count);
    if (!p || !value || !orderValue || units === null || orders === null) return null;
    return fillTemplate(dict.sales, { p, value, units, orders, orderValue });
  }
  if (name === "margin_report") {
    const profit = text(record.profit_display);
    const revenue = text(record.revenue_display);
    const cost = text(record.cost_display);
    const actual = text(record.actual_profit_display);
    const expenses = text(record.expenses_display);
    const margin = n(record.margin_percent);
    const p = text(asRecord(record.period).label);
    if (!p || !profit || !actual || !expenses || !revenue || !cost || margin === null || n(record.revenue_paise) === 0) return null;
    return fillTemplate(dict.profit, { p, profit, actual, expenses, margin, revenue, cost });
  }
  return null;
}

export function checkReplyNumbers(
  body: string,
  results: VerifiedToolResult[],
  userText = "",
  language: OwnerReplyLanguage = "en",
): string {
  if (!body.trim() || results.length === 0) return body;
  const paise = new Set<number>();
  const ints = new Set<number>();
  const sentences: string[] = [];
  const localized: string[] = [];
  const totals: Array<{ paise: number; display: string }> = [];
  for (const result of results) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(result.content);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const record = parsed as Record<string, unknown>;
    if (record.error) continue;
    collect(record, "", paise, ints);
    if (typeof record.summary_sentence === "string") {
      sentences.push(record.summary_sentence);
      if (language !== "en") {
        const line = localizedSentence(result.name, record, language);
        if (line) localized.push(line);
      }
    }
    for (const key of TOTAL_KEYS) {
      if (typeof record[key] === "number") {
        totals.push({ paise: record[key] as number, display: `₹${((record[key] as number) / 100).toFixed(2)}` });
        break;
      }
    }
  }
  if (sentences.length === 0) return body;
  for (const m of userText.matchAll(RUPEE_RE)) paise.add(toPaise(m[1] ?? m[2]!));

  const wrongAmounts = [...body.matchAll(RUPEE_RE)].filter((m) => !paise.has(toPaise(m[1] ?? m[2]!)));
  let out = body;
  let fixed = false;
  if (wrongAmounts.length === 1 && totals.length === 1) {
    const m = wrongAmounts[0]!;
    out = body.slice(0, m.index) + totals[0]!.display + body.slice(m.index! + m[0].length);
    fixed = true;
  }
  const wrongCounts = [...body.matchAll(COUNT_RE)].filter((m) => !ints.has(Number(m[1])));
  if (!fixed && language !== "en" && (wrongAmounts.length > 0 || wrongCounts.length > 0)) {
    // Never append an English sentence to a non-English reply: use the reply-language template, else only the
    // tool's rupee amounts that the reply does not already show.
    const lines = localized.filter((line) => !bodyHasSentence(out, line));
    if (lines.length > 0) return `${out}\n${lines.join(" ")}`;
    if (localized.length > 0) return out;
    const shown = new Set([...out.matchAll(RUPEE_RE)].map((m) => toPaise(m[1] ?? m[2]!)));
    const figures: string[] = [];
    for (const sentence of sentences) {
      for (const m of sentence.matchAll(RUPEE_RE)) {
        const value = toPaise(m[1] ?? m[2]!);
        if (shown.has(value)) continue;
        shown.add(value);
        figures.push(`₹${(value / 100).toFixed(2)}`);
      }
    }
    return figures.length > 0 ? `${out}\n${figures.join(", ")}` : out;
  }
  if (!fixed && (wrongAmounts.length > 0 || wrongCounts.length > 0)) {
    const seen = new Set<string>();
    const normalizedBody = normalizeSentence(out);
    const missing = sentences.filter((sentence) => {
      const key = normalizeSentence(sentence);
      if (!key || seen.has(key) || normalizedBody.includes(key)) return false;
      seen.add(key);
      return true;
    });
    if (missing.length > 0) out = `${out}\n${missing.join(" ")}`;
  }
  return out;
}
