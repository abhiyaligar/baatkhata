/**
 * Model classification for counter messages that look like a question but carry no marker the rules
 * know ("bhaiya woh dove wala kya mil sakta hai"). Called ONLY for the 'maybe' verdict of detectQuestion.
 *
 * Design: one strict json_schema call through the same Gemma then Qwen chain as extraction. The model
 * sees only the customer's text. It never sees stock, prices or orders and never outputs a SKU or a
 * number: its product_phrase only goes into the counter matcher, like any typed phrase. There is
 * deliberately no SIE tool calling on the counter: the lookups are deterministic, one round trip is
 * enough, and tool calling would put numbers through model text.
 *
 * Any failure (outage, timeout, bad JSON, schema miss, 'other') returns 'order' so the existing order
 * flow runs unchanged.
 */
import { DeadlineError, withDeadline } from "./deadline";
import { chatWithFallback } from "./chat-fallback";
import type { QuestionIntent } from "./question";

/** Tight budget for the whole fallback chain. A slow model must not hold up an ordinary message. */
export const QUESTION_MODEL_TIMEOUT_MS = 4_000;

export type ModelQuestionVerdict =
  | { verdict: "question"; intent: QuestionIntent; phrase: string | null }
  | { verdict: "order" };

const INTENTS = ["order", "stock", "price", "order_status", "bill_total", "shop_hours", "other"] as const;

const QUESTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["intent", "product_phrase"],
  properties: {
    intent: { type: "string", enum: [...INTENTS] },
    product_phrase: { type: ["string", "null"] },
  },
} as const;

const SYSTEM_PROMPT = [
  "You read one message a customer sent to a small Indian shop's chat counter. It may be in English, Hindi, Kannada, Tamil, Telugu or Malayalam, in native script or in English letters.",
  "Classify it:",
  "- order: the customer is asking for items, naming items, or adding, removing or changing items.",
  "- stock: asking whether a product is available.",
  "- price: asking the price of a product.",
  "- order_status: asking where their order is or what state it is in.",
  "- bill_total: asking how much their bill or total is.",
  "- shop_hours: asking when the shop is open.",
  "- other: anything else.",
  "For stock and price put the product words the customer typed in product_phrase, copied from the message. Otherwise product_phrase is null.",
  "Never invent a product, price, quantity or number. Reply with JSON only.",
].join("\n");

const NEEDS_PHRASE = new Set<string>(["stock", "price"]);

function parse(content: string): { intent?: unknown; product_phrase?: unknown } | null {
  const trimmed = content.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  try {
    const value = JSON.parse(trimmed) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Never throws. 'order' means "leave the message to the order flow". */
export async function classifyQuestionWithModel(text: string): Promise<ModelQuestionVerdict> {
  const message = text.trim().slice(0, 500);
  if (!message) return { verdict: "order" };
  try {
    const completion = await withDeadline(
      chatWithFallback(
        {
          temperature: 0,
          max_tokens: 80,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: message },
          ],
          response_format: {
            type: "json_schema",
            json_schema: { name: "counter_question", strict: true, schema: QUESTION_SCHEMA },
          },
        },
        { log: () => undefined },
      ),
      QUESTION_MODEL_TIMEOUT_MS,
      "question classification",
    );
    if (completion.finishReason === "length") return { verdict: "order" };
    const parsed = parse(completion.content);
    if (!parsed) return { verdict: "order" };
    const intent = parsed.intent;
    if (typeof intent !== "string" || intent === "order" || intent === "other" || !INTENTS.includes(intent as (typeof INTENTS)[number])) {
      return { verdict: "order" };
    }
    if (!NEEDS_PHRASE.has(intent)) return { verdict: "question", intent: intent as QuestionIntent, phrase: null };
    const raw = typeof parsed.product_phrase === "string" ? parsed.product_phrase.trim().slice(0, 120) : "";
    // The phrase must be words, not a number or a SKU-like code the model made up.
    if (!raw || !/\p{L}/u.test(raw) || /^[A-Z0-9_-]{6,}$/.test(raw)) return { verdict: "order" };
    return { verdict: "question", intent: intent as QuestionIntent, phrase: raw };
  } catch (err) {
    if (!(err instanceof DeadlineError)) console.warn("[question] model classification failed, treating as an order");
    return { verdict: "order" };
  }
}
