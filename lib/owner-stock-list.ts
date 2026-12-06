/**
 * Owner photo of a written stock note ("New Stock / 1) parle +70 / 2) Aashirvad Atta 5kg +20") versus a product
 * pack photo. The parser is deterministic: it reads OCR text, never calls a model. Matching uses the catalogue
 * search with the exact-name rule, and never guesses: a line with several close products is asked about.
 */
import { nearTieRows, searchProducts, type SearchRow } from "./agent/search";
import { toAsciiDigits } from "./languages";

export type StockLine = { text: string; name: string; qty: number };
/** skipped: lines that look like a quantity change but are not a whole-number addition ("-5", "+2.5"). */
export type ParsedStockList = { isStockList: boolean; lines: StockLine[]; skipped: string[] };

const HEADER_RE =
  /^(?:new\s+stock|stock(?:\s+(?:in|list|received|update))?|restock(?:ing)?|received|receive|inward|purchase|delivery|ಸ್ಟಾಕ್|ಹೊಸ\s*ಸ್ಟಾಕ್|स्टॉक|नया\s*स्टॉक)\b[\s:.\-–]*$/iu;
/** Words printed on a product pack, never on a stock note. */
const PACK_WORDS_RE = /\bmrp\b|net\s*(?:wt|weight|qty|quantity)|\bmfd\b|\bbatch\b|best\s*before|\bexp(?:iry)?\b|fssai|\bbarcode\b/i;
const PLUS_RE = /^(.*?[\p{L}\p{M}].*?)\s*\+\s*(\d+)\s*(?:pcs?|pkts?|packets?|units?|nos?|kg|ltr?)?\s*$/iu;
/** A signed quantity the list cannot apply: a subtraction, or a decimal. Reported back, never guessed. */
const ODD_QTY_RE = /^(.*?[\p{L}\p{M}].*?)\s*(?:[+\-–]\s*\d+\.\d+|[\-–]\s*\d+)\s*[\p{L}]{0,6}\s*$/iu;
const TIMES_RE = /^(.*?[\p{L}\p{M}].*?)\s+[x×]\s*(\d+)\s*(?:pcs?|pkts?|packets?|units?|nos?)?\s*$/iu;

function cleanLine(raw: string): string {
  return toAsciiDigits(raw)
    .replace(/```\w*/g, " ")
    .replace(/^\s*#{1,6}\s*/, "")
    .replace(/[*_`~|]/g, "")
    .replace(/^\s*[-•·]+\s*/, "")
    .replace(/^\s*\d{1,2}\s*[.)\]:]\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Reads OCR text. A stock list has at least one "<name> +<qty>" line, or a stock header with "<name> x<qty>" lines. */
export function parseStockList(ocrText: string): ParsedStockList {
  const none: ParsedStockList = { isStockList: false, lines: [], skipped: [] };
  const rawLines = ocrText.replace(/\r\n/g, "\n").split("\n");
  let header = false;
  const plus: StockLine[] = [];
  const times: StockLine[] = [];
  const skipped: string[] = [];
  for (const raw of rawLines) {
    const line = cleanLine(raw);
    if (!line) continue;
    if (HEADER_RE.test(line)) {
      header = true;
      continue;
    }
    const p = PLUS_RE.exec(line);
    if (p) {
      plus.push({ text: line, name: p[1]!.replace(/[\s:,\-–]+$/, "").trim(), qty: Number(p[2]) });
      continue;
    }
    if (ODD_QTY_RE.test(line)) {
      skipped.push(line);
      continue;
    }
    const t = TIMES_RE.exec(line);
    if (t) times.push({ text: line, name: t[1]!.replace(/[\s:,\-–]+$/, "").trim(), qty: Number(t[2]) });
  }
  if (!header && PACK_WORDS_RE.test(ocrText)) return none;
  const lines = [...plus, ...(header ? times : [])].filter((line) => line.name && line.qty > 0);
  if (plus.length === 0 && !(header && times.length > 0)) return none;
  return lines.length > 0 ? { isStockList: true, lines, skipped } : none;
}

export type StockMatch =
  | { kind: "resolved"; line: StockLine; sku: string; name: string }
  | { kind: "ambiguous"; line: StockLine; options: SearchRow[] }
  | { kind: "not_found"; line: StockLine };

/** Matches each line to the catalogue. Several close products: ambiguous (asked, not guessed). Nothing: not found. */
export async function matchStockLines(shopId: string, lines: StockLine[]): Promise<StockMatch[]> {
  const out: StockMatch[] = [];
  for (const line of lines) {
    const found = await searchProducts(shopId, line.name, { limit: 5 });
    if (found.results.length === 0) {
      out.push({ kind: "not_found", line });
      continue;
    }
    if (!found.ambiguous) {
      const top = found.results[0]!;
      out.push({ kind: "resolved", line, sku: top.sku, name: top.name });
      continue;
    }
    const options = nearTieRows(line.name, found.results).slice(0, 5);
    if (options.length === 1) out.push({ kind: "resolved", line, sku: options[0]!.sku, name: options[0]!.name });
    else out.push({ kind: "ambiguous", line, options });
  }
  return out;
}
