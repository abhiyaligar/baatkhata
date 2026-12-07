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
  /^(?:new\s+stock|stock(?:\s+(?:in|list|received|update|aaya|aya|aagaya))?|(?:naya|nayi|new)\s+maal|maal\s+aaya|restock(?:ing)?|received|receive|inward|purchase|delivery|ಸ್ಟಾಕ್|ಹೊಸ\s*ಸ್ಟಾಕ್|स्टॉक|नया\s*स्टॉक)\b[\s:.\-–]*$/iu;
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
    .replace(/[\s,;]+$/, "")
    .trim();
}

/** A trailing size such as "- 750ml": a pack size, never a subtraction. */
const SIZE_TAIL_RE = /[-–]\s*\d+(?:\.\d+)?\s*(?:ml|ltr|lt|l|mg|gms?|g|kg)\s*$/i;
/** "name - 20", "name : 20", "name 20 pcs". A dash needs spaces on both sides: "name -5" is a subtraction. */
const DASH_RE = /^(.*?[\p{L}\p{M}].*?)\s+[-–:=]\s+(\d+)\s*(?:pcs?|pkts?|packets?|packs?|units?|nos?)?\s*$/iu;
const PCS_RE = /^(.*?[\p{L}\p{M}].*?)\s+(\d+)\s*(?:pcs?|pkts?|packets?|packs?|units?|nos?)\s*$/iu;
/** Quantity first: "20) Thums Up - 750ml", "15. Sprite 750ml", "10 - pepsi", "10 x pepsi", "12 pcs maggi". */
const LEADING_RE = /^(\d{1,4})(?:\s*(?:[).\]:]|[-–]|[x×]|pcs?|pkts?|packets?|packs?|nos?)\s*|\s+)([\p{L}\p{M}].*)$/iu;
/** Printed on a product pack (or its barcode), so the photo is a product, not a note. */
const LABEL_RE = /\bingredients?\b|\b\d{12,14}\b/i;

/** True when OCR text carries pack-label words: MRP, net weight, batch, barcode digits, ingredients. */
export function looksLikeProductLabel(ocrText: string): boolean {
  return PACK_WORDS_RE.test(ocrText) || LABEL_RE.test(toAsciiDigits(ocrText));
}

/**
 * True for a handwritten-list shape that is not a pack: two or more text lines, a line with a number, and no
 * pack-label words. Used to ask "stock list or new product?" instead of drafting a SKU from a list.
 */
export function looksLikeWrittenList(ocrText: string): boolean {
  if (looksLikeProductLabel(ocrText)) return false;
  const lines = ocrText.split(/\r?\n/).map((l) => l.trim()).filter((l) => /[\p{L}\p{M}]/u.test(l));
  return lines.length >= 2 && /\d/.test(toAsciiDigits(ocrText));
}

function stripName(name: string): string {
  return name.replace(/\s+[-–]\s+(?=\d)/g, " ").replace(/[\s:,;\-–]+$/, "").replace(/\s+/g, " ").trim();
}

/** Typed or OCR text can hold several entries on one line: "Thums Up 750ml - 20 , Sprite 750ml - 15". */
function splitEntries(raw: string): string[] {
  return raw.split(/\s*[,;]\s*(?=[\p{L}\p{M}])/u).filter((part) => part.trim());
}

/**
 * Reads OCR (or typed) text. A stock list has at least one "<name> +<qty>" line, or a stock header with
 * quantity lines ("<name> x<qty>", "<name> - <qty>", "<name> <qty> pcs", "<qty>) <name>"), or two or more
 * "<name> - <qty>" lines. A size such as 750ml is never a quantity.
 */
export function parseStockList(ocrText: string): ParsedStockList {
  const none: ParsedStockList = { isStockList: false, lines: [], skipped: [] };
  const rawLines = ocrText.replace(/\r\n/g, "\n").split("\n");
  let header = false;
  const plus: StockLine[] = [];
  const times: StockLine[] = [];
  const dashes: StockLine[] = [];
  const leading: StockLine[] = [];
  const skipped: string[] = [];
  for (const rawLine of rawLines) {
    for (const raw of splitEntries(rawLine)) {
      const line = cleanLine(raw);
      if (!line) continue;
      if (HEADER_RE.test(line)) {
        header = true;
        continue;
      }
      const p = PLUS_RE.exec(line);
      if (p) {
        plus.push({ text: line, name: stripName(p[1]!), qty: Number(p[2]) });
        continue;
      }
      const d = DASH_RE.exec(line) ?? PCS_RE.exec(line);
      if (d) {
        dashes.push({ text: line, name: stripName(d[1]!), qty: Number(d[2]) });
        continue;
      }
      if (ODD_QTY_RE.test(line) && !SIZE_TAIL_RE.test(line)) {
        skipped.push(line);
        continue;
      }
      const t = TIMES_RE.exec(line);
      if (t) {
        times.push({ text: line, name: stripName(t[1]!), qty: Number(t[2]) });
        continue;
      }
      const lead = LEADING_RE.exec(
        toAsciiDigits(raw).replace(/[*_`~|]/g, "").replace(/[\s,;]+$/, "").replace(/^\s*[-•·]+\s*/, "").replace(/\s+/g, " ").trim(),
      );
      if (lead) leading.push({ text: line, name: stripName(lead[2]!), qty: Number(lead[1]) });
    }
  }
  if (!header && PACK_WORDS_RE.test(ocrText)) return none;
  // Without a header only "+N" lines, or two "name - N" lines, are enough; the rest need the header.
  const useDashes = header || dashes.length >= 2 || plus.length > 0;
  const picked = [...plus, ...(useDashes ? dashes : []), ...(header ? [...times, ...leading] : [])];
  const lines = picked.filter((line) => line.name && line.qty > 0);
  if (lines.length === 0) return none;
  return { isStockList: true, lines, skipped };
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
