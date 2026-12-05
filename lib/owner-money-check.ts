/**
 * Final-reply post-check for money totals and counts (sits next to correctSkuCount).
 * The model must quote tool numbers. This compares the rupee amounts and "N orders"-style counts
 * in its reply with the numbers the tools returned this turn. It never blocks a reply: a wrong
 * grand total is swapped for the tool's, anything else unverified gets the tool's own sentence appended.
 */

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

export function checkReplyNumbers(body: string, results: VerifiedToolResult[], userText = ""): string {
  if (!body.trim() || results.length === 0) return body;
  const paise = new Set<number>();
  const ints = new Set<number>();
  const sentences: string[] = [];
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
    if (typeof record.summary_sentence === "string") sentences.push(record.summary_sentence);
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
