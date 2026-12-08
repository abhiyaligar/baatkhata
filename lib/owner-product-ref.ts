/**
 * The one rule for "which SKU did the owner mean" when their message contains a SKU code.
 * A whole token of the owner's own message that equals an active SKU code (any case) names that SKU, even when the
 * same word is also a category, a nickname or part of other SKUs' names ("BISCUIT" is Parle-G, not every biscuit).
 * search_products and every tool that takes a product reference go through here.
 */
import { getPool } from "./db";
import type { ChatToolCall, ChatToolDefinition } from "./sie";

/** The owner's message split into whole tokens with edge punctuation removed. */
export function ownerTokens(text: string): string[] {
  return text
    .split(/\s+/)
    .map((token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);
}

/** The codes (from `skus`) that appear as a whole token of the owner's text, ignoring case. */
export function skuCodesNamedIn(ownerText: string, skus: string[]): string[] {
  const tokens = new Set(ownerTokens(ownerText).map((token) => token.toUpperCase()));
  return skus.filter((sku) => tokens.has(sku.toUpperCase()));
}

/** Active SKU codes of the shop named in the owner's text. */
export async function activeSkuCodesNamedIn(shopId: string, ownerText: string): Promise<string[]> {
  if (!ownerText.trim()) return [];
  const tokens = [...new Set(ownerTokens(ownerText).map((token) => token.toUpperCase()))];
  if (tokens.length === 0) return [];
  const result = await getPool().query(
    `SELECT sku FROM products WHERE shop_id = $1 AND active = true AND upper(sku) = ANY($2::text[]) ORDER BY sku`,
    [shopId, tokens],
  );
  return (result.rows as Array<{ sku: unknown }>).map((row) => String(row.sku));
}

/**
 * The SKU the owner's text decides for a product reference `ref` (what the model passed, possibly empty), or null when
 * the text does not decide it. One code in the text wins over whatever the model passed. Several codes: the model's
 * choice stands if it is one of them.
 */
export async function skuNamedByOwner(shopId: string, ownerText: string, ref: string): Promise<string | null> {
  const named = await activeSkuCodesNamedIn(shopId, ownerText);
  if (named.length === 1) return named[0]!;
  const wanted = ref.trim().toUpperCase();
  return named.find((sku) => sku.toUpperCase() === wanted) ?? null;
}

/** Tools whose `sku` is a reference to an existing product (create_sku and the bulk tools take new codes or lists). */
function takesProductRef(tool: ChatToolDefinition | undefined): "sku" | "sku_or_name" | null {
  const props = (tool?.function.parameters as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
  if (tool?.function.name === "create_sku" || tool?.function.name === "search_products") return null;
  if ("sku" in props) return "sku";
  if ("sku_or_name" in props) return "sku_or_name";
  return null;
}

/**
 * Rewrites the product reference of a tool call to the SKU code the owner typed, when there is one.
 * Returns the call unchanged (typed = false) otherwise.
 */
export async function applyTypedSkuCode(
  shopId: string,
  call: ChatToolCall,
  ownerText: string,
  tools: ChatToolDefinition[],
): Promise<{ call: ChatToolCall; typed: boolean }> {
  const field = takesProductRef(tools.find((tool) => tool.function.name === call.function.name));
  if (!field) return { call, typed: false };
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
  } catch {
    return { call, typed: false };
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) return { call, typed: false };
  const ref = typeof args[field] === "string" ? (args[field] as string) : "";
  const sku = await skuNamedByOwner(shopId, ownerText, ref);
  if (!sku) return { call, typed: false };
  if (ref === sku) return { call, typed: true };
  return { call: { ...call, function: { ...call.function, arguments: JSON.stringify({ ...args, [field]: sku }) } }, typed: true };
}
