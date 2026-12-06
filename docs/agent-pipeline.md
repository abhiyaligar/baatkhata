# Agent pipeline

SIE is called through the official SDK, [`@superlinked/sie-sdk`](https://www.npmjs.com/package/@superlinked/sie-sdk), wrapped in `lib/sie.ts`. The wrapper keeps the `extract` / `encode` / `score` / `chat` / `generate` signatures and maps SDK errors to `SieConfigError`, `SieAuthError` and `SieRequestError`. Each call's `timeoutMs` is the SDK per-attempt timeout, `retry: false` turns off the SDK capacity wait (`waitForCapacity`), and a hard deadline (4 min with retry, `timeoutMs` without) caps the total. The SDK does not re-send chat or generate after a connection failure. The SDK is bundled into the Next server build and the backfill bundle, so the runner image needs no extra `node_modules`. The TypeScript SDK has no `warm_up`, so `warmUp()` in `lib/sie.ts` sends one tiny real request per model (1-token chat, one-item encode and score, a silent WAV for whisper, a 1x1 PNG for OCR). `instrumentation.ts` `register()` starts it in the background about 3 seconds after the server starts (Node runtime only, not during `next build`, not in tests, skipped without `SIE_API_KEY` or with `SIE_WARM_UP=0`). It warms chat primary, chat fallback, embed, rerank and guard, logs `sie warm-up: <model> ok|fail <ms>ms` per model, and never blocks or throws. `SIE_WARM_UP_MEDIA=1` adds whisper and OCR. `SIE_KEEP_WARM_MINUTES=N` (off by default; `render.yaml` sets 10 in production) re-runs chat primary, embed and rerank every N minutes on an unref'd timer, skipping a run while the previous one is in flight; each run is a few tiny billable calls (10 minutes is about 144 runs a day). `npm run doctor:sie -- --warm` runs the same warm-up by hand, and `npm run doctor:sie` warns about configured model ids that SIE does not list.

SIE base URL: `https://api.superlinked.com` (override with `SIE_BASE_URL`). Auth header from `SIE_API_KEY`. Model ids live in one module, `lib/config/models.ts`, so a weak Hindi result is a one-line change.

The chat model does not pick the SKU and does not decide whether money or stock moves.

```mermaid
flowchart TD
  inbound[Text voice or photo] --> specialist[Whisper or GLM-OCR]
  specialist --> extract[Gemma structured lines]
  extract --> shortlist[bge-m3 plus pgvector]
  shortlist --> rerank[Qwen reranker]
  rerank --> unsure{Score and gap}
  unsure -->|Too close or too low| ask[Ask one question]
  unsure -->|Clear match| rules[Stock rules in code]
  rules --> short{Enough on hand?}
  short -->|No| hold[Part-fill or hold]
  short -->|Yes| pay[Counter or contactless]
  pay --> guard[Guard then save JSON]
  guard --> shelf[Days of cover]
  shelf --> reorder{Below safety?}
  reorder -->|Yes and inside cap| po[Create PO and tell owner]
  reorder -->|Yes otherwise| draft[Draft and wait for yes]
  reorder -->|No| stopNode[No reorder]
```

## 1. Specialist read

| Input | Model id | Endpoint | Notes |
| --- | --- | --- | --- |
| Voice | `openai/whisper-large-v3`, fallback `openai/whisper-large-v3-turbo` | `POST /v1/extract/{model}` | Multilingual (Kannada / Tamil / Kanglish / Tanglish lists). Prefer full large-v3 when SIE serves it; Serverless currently falls back to turbo. Pass a kirana prior-context `instruction` (Whisper prompt_ids), never a command. Do not use Parakeet. |
| Photo | `zai-org/GLM-OCR` | `POST /v1/extract/{model}` | Clean OCR markdown into a comma list, then store that text on the order for extract. |
| Text | none | | The raw text is the transcript. |

If a handwritten Kannada / Tamil / Devanagari / Latin-mix chit comes back empty, the photo step uses the chat model (`google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec`) as image input. Leave the rest of the pipeline.

## 2. Structured lines

Model: `google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec` (non-thinking profile; the bare `google/gemma-4-31B-it` returns `model_not_found` on SIE, and the thinking profiles are too slow for the counter; strict `json_schema`), with `Qwen/Qwen3.5-4B` as the fallback on MODEL_NOT_FOUND, 5xx or timeout (`lib/agent/chat-fallback.ts`). Sarvam and AI4Bharat models are not on SIE. The system prompt stays short; the schema is only in `response_format`. The primary gets 20 seconds, the fallback 9 seconds, and the whole chain stops at 45 seconds, after which the rules answer.

Each line also carries `normalized`, the Latin brand form (`ಪಾರ್ಲೆ-ಜಿ` gives `Parle-G`). Matching runs both the customer's phrase and `normalized` through alias, embed and rerank and keeps the better result. A rule-parsed line still in a non-Latin, non-Devanagari script (Kannada, Tamil, Telugu, Malayalam, ...) goes to the model instead of straight to matching, so the shop asks for another name only after the model pipeline also finds nothing. Bare digits such as `2` never call the model.

```json
{
  "customer_name": null,
  "language": "hi",
  "lines": [{ "phrase": "Maggi 12 wala box", "qty": 1, "unit": "box" }]
}
```

- `customer_name` is null when the message has no name. A name before "mere liye" counts, as in "chotu mere liye 2 biscuits".
- `language` is detected from the script and a few distinctive words. It is one of the ids in `lib/languages.ts` (Hindi, Hinglish, Kannada, Kanglish, Telugu, Telgish, and the rest of the scheduled languages). The model does not choose it.
- `qty` defaults to 1 only when the message clearly implies one item and no number. If the quantity itself is ambiguous, ask. Do not invent a number for a line like "lots of rice".

## 3. Shortlist

Model: `BAAI/bge-m3` via `POST /v1/encode/{model}` with `output_types: ["dense"]`.

- Encode every product alias once at seed time. Store the vector on `products.embedding`.
- Encode every customer phrase in one batch at request time, then shortlist and rerank those phrases in parallel. Encode and score calls wait at most 25 seconds.
- Take the top 8 by pgvector cosine distance.
- `bge-m3` dense size is 1024. If the first encode response has a different size, set the column to that size before seeding. Do not guess twice.
- Swap model, if Hindi ranks poorly: `Qwen/Qwen3-Embedding-4B`.

## 4. Rerank

Model: `Qwen/Qwen3-Reranker-0.6B` via `POST /v1/score/{model}` on those 8.

- Decision: keep the 0.6B reranker for latency. `Qwen/Qwen3-Reranker-4B` is the serverless upgrade if ranking quality matters more than speed.
- `BAAI/bge-reranker-v2-m3` and `jina-reranker-v2-base-multilingual` are NOT serverless on SIE, so they are not options.
- Do not pick a reranker that the SIE model list marks as unavailable on Serverless.

Thresholds, from [product-decisions.md](product-decisions.md):

- Top score ≥ 0.75 and gap to second ≥ 0.12 → accept that SKU.
- Two scores ≥ 0.55 and gap < 0.12 → ask which one. Do not pick.
- Top score < 0.55 → no match. Ask for another name.

One question at a time. If several lines need a question, ask about the first and keep the others pending.

## 4b. Script variants

When a product is created (`createProduct`, `bulkCreateProducts`) or seeded (`scripts/seed.ts`), `lib/agent/script-variants.ts` writes its name once in Hindi, Kannada, Tamil, Telugu and Malayalam. It calls `google/madlad400-3b-mt` through `generate` with the prompt `<2kn> Sugar`. If that fails it tries `tencent/Hy-MT2-1.8B` with a plain instruction. Brand names are transliterated.

- Output is kept only if it is non-empty, differs from the Latin name, is in the target script and is not a duplicate.
- Variants are stored as plain entries in `products.aliases` and embedded with bge-m3 together with the name, so alias match and pgvector read them with no schema change. Owner-learned aliases and slang stay Latin and separate. A variant is recognised by its script.
- Generation is best effort. If SIE fails, the product is created without variants and a warning is logged.
- Existing products: `npm run backfill:variants -- --dry-run`, then without the flag. Options: `--shop <id>`, `--concurrency <n>`. Products that already have a variant for a script are skipped, so re-runs are safe. Variants are not refreshed when a product is renamed; run the backfill after clearing stale aliases if needed.
- Cleaning aliases saved by the old MADLAD code ("மெட்ரோ ரயில் துறை" on MTR Toor Dal): `--revalidate`. Every alias containing Indic script goes through the gate against the product name. Failures are removed, the scripts that are then missing are regenerated through the gated Gemma path, and the embedding is re-encoded only for products whose aliases changed. Latin aliases are never touched. Good aliases are kept exactly as stored (sizes are not stripped). Run the dry run first and review the `remove:` lines (`remove: SKU lang "alias" (similarity x, reason)`; also `keep:`, `protected:`, `would add:`, `rejected:`). The summary JSON adds `removed` and `kept`.
- Provenance: `products.aliases` is a plain `text[]` with no provenance. Owner-added aliases are recovered from `action_log`: every owner write goes through `updateProduct`, which logs a `sku_updated` row with `patch.aliases` and `undo.before.aliases`; an alias in the first and not the second was added by an owner and is protected (`protected:` lines). Generated variants are written by direct SQL and never logged, so they are never protected. Limitations: aliases saved before action logging existed, or whose log rows were pruned, are not protected, and an owner-added alias that is itself wrong is kept (remove it in the product editor). `match_accept` rows are not used: they show an alias was used, not that anyone confirmed it.
- Render shell, in order: `npm run backfill:variants -- --revalidate --dry-run`, review, then `npm run backfill:variants -- --revalidate`, then repeat the dry run (expect `removed: 0`). Both `npm run backfill:variants` and `npx tsx scripts/backfill-script-variants.ts` accept `--revalidate`, `--dry-run`, `--shop <id>`.

## Model options

SIE ids may need a serving-profile suffix after ":" (Gemma does). Unverified for the other ids: whisper, GLM-OCR, bge-m3, Qwen3-Reranker-0.6B, madlad400, Qwen3Guard, Qwen3.5-4B.

Checked against the SIE model list (serverless flag). No Sarvam or AI4Bharat model is served on SIE.

| Role | Model | Decision |
| --- | --- | --- |
| Chat | `google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec` | Chosen (profile-suffixed id; the bare id is `model_not_found`). Strict `json_schema`, strongest multilingual extraction among serverless chat models. |
| Chat | `Qwen/Qwen3.5-4B` | Final fallback. Small, weaker on Indic scripts. |
| Chat | `Qwen/Qwen3.8-27B-FP8` | Rejected. Thinking is on by default, too slow for chat. |
| Chat | `deepseek-ai/DeepSeek-V4.1-Flash-1017`, `zai-org/GLM-5.3-Flash` | Rejected. Strict `json_schema` and Indic extraction unverified. |
| Chat | gemma-4-26B-A4B/E4B/E2B, Qwen3.6-27B/35B, Qwen3-4B-Instruct-2507 | Rejected. Not serverless. |
| Translate | `google/madlad400-3b-mt` | Chosen for script variants. |
| Translate | `tencent/Hy-MT2-1.8B` | Fallback translator. |
| Embed | `BAAI/bge-m3` | Chosen. |
| Embed | `Qwen/Qwen3-Embedding-4B` | Swap if Hindi ranks poorly. |
| Embed | `snowflake-arctic-embed-l-v2.0` | Not needed. |
| Rerank | `Qwen/Qwen3-Reranker-0.6B` | Chosen, for latency. |
| Rerank | `Qwen/Qwen3-Reranker-4B` | Serverless upgrade. |
| Rerank | `tencent/R3-rerank-0.6b`, `BAAI/bge-m3` (score) | Not chosen. Less tested here. |
| Rerank | `bge-reranker-v2-m3`, `jina-reranker-v2-base-multilingual` | Rejected. Not serverless. |

Not verified live (no SIE key in the build environment): that `google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec` (confirmed by SIE's own did-you-mean list; its serverless status is not confirmed), `google/madlad400-3b-mt` (generate route, `<2xx>` prefix) and `tencent/Hy-MT2-1.8B` (generate route and prompt format) exist and respond on Serverless, and that Gemma passes strict `json_schema`. If a model is missing, extraction falls back automatically and variants are skipped.

## 5. Stock, in code

For each accepted SKU:

- On hand ≥ qty → decision `accept`, fulfilled qty = requested qty.
- On hand > 0 and < qty → decision `part_fill`, fulfilled qty = on hand. The message states both numbers.
- On hand = 0 → decision `hold`, fulfilled qty = 0. The message says it is out of stock.

Then, only if at least one line is `accept` or `part_fill`, ask counter versus contactless.

- Counter → order status `held_for_counter`. Stock falls by fulfilled qty in the same transaction, because the shop is holding the goods.
- Contactless → order status `upi_draft` and a mock link `upi://pay?pa={shop.upi_vpa}&am={rupees}&cu=INR&tn={order_id}`. Stock falls the same way. The link is not a collected payment.
- If every line is `hold`, `ask`, or `no_match`, do not ask for payment. Status stays `needs_clarification` or `rejected` as appropriate.

`products.on_hand` and a `stock_ledger` row update in one transaction.

## 6. Reply and guard

The shop sentence is the factual template for that purpose. It already contains the quantities, prices, and total from the JSON, in the customer's language. The chat model is not called to paraphrase it. That call was slower than the sentence it replaced, and a blocked paraphrase fell back to the same template.

1. `Qwen/Qwen3Guard-Gen-4B` checks that template before it is presented as sent. The guard call waits at most 8 seconds and is not retried.
2. A code check confirms qty, unit price, and total in the text equal the JSON. The guard model does not replace this check.
3. If the guard says the template is safe, that sentence is the sent message.
4. If the guard times out or is unavailable, the same template is sent. A timeout is not an unsafe verdict.
5. If the guard marks the template unsafe, that wording is saved with `blocked = true` and is not the sent bubble. The counter still receives the template, because the prices in it match the JSON and the shop cannot go silent.
6. A missing name does not call the chat model. The sent sentence asks for the name.

The counter can ask `/api/inbound` for a stream (`stream=1` or `Accept: text/event-stream`). Status events name the SIE model doing the work and carry `text`, `model` and `stage`: `SIE · Google Gemma is reading the list…`, `SIE · Google Gemma is pulling out the items…`, `SIE · Google Gemma is still reading the list…` (while extraction is slow, or `SIE · Alibaba Qwen is still reading the list…` when the fallback serves), `SIE · bge-m3 is matching the shelf…`, and `SIE · Qwen Guard is checking the reply…`, then the same JSON result as the ordinary response. Display names come from `lib/model-display.ts`, which reads the ids in `lib/config/models.ts`. The phrase after `SIE · <Model>` is shown in the customer's reply language (this message if clear, else the saved default), from `lib/progress-labels.ts`; the prefix is never translated. Non-English phrases need native-speaker review. Callers that do not ask for a stream still get one JSON body.

## 7. Reorder, in code

After the stock transaction:

- `avg_daily` = sum of `sales_daily.qty` over the last 7 days / 7.
- `days_cover` = `on_hand / avg_daily` (no reorder when avg is 0).
- Suggest a reorder when `days_cover < lead_time_days + safety_days`.
- `suggested_qty` = ceil(`avg_daily * (lead_time_days + safety_days) - on_hand`).
- `confidence` = count of those 7 days with `is_observed = true` / 7.
- Confidence < 0.70 → status `pending_owner`. Never auto-create.
- Auto-create only when an `autonomy_rules` row is enabled, the line cost in paise is ≤ `max_paise`, confidence ≥ `min_confidence`, and the SKU already has sales. Status `auto_created`. Still write an owner message and an `action_log` row.
- Otherwise status `pending_owner`.

The owner card shows avg daily, days of cover, suggested qty, confidence, and the sentence that explains them. A button runs this function. Stock does not wait for that button. Accepted orders already reduced qty.

## Owner replies

- Yes on a `pending_owner` draft → `confirmed`. This demo does not invent a supplier API. When the vendor has a preferred Telegram or email contact (or legacy WhatsApp) and the matching server secrets, confirm also drafts a plain-text PO. Missing secrets soft-fail. The owner can retry with Send to vendor. Stock alerts can one-tap restock via `POST /api/reorders/restock`.
- Mark delivered on a `confirmed` or `auto_created` draft → `delivered`, and a positive `stock_ledger` row with reason `delivery`.
- No → `rejected`.

## Owner AI routing (fast path and model)

The Owner AI (`POST /api/owner/assistant`, `lib/owner-assistant.ts`) has two tiers.

1. **Tier 1, instant.** `lib/owner-ai-router.ts` is pure rules with no I/O. A question gets tier 1 only when every word is a known keyword for exactly one intent, a period word or filler. Intents: sales, compare sales, profit, best margin, low stock, udhaar, vendor dues, lena-dena, top customers, busiest hour, slow movers, clearance, daily brief, SKU count, orders waiting and reorder cost. Periods: today, yesterday, 7 days, 30 days. `lib/owner-ai-fast-path.ts` then runs one read-only tool (17 allowed, all inside `OWNER_ONLY_TOOL_NAMES`) and fills a per-language template from the tool's structured result. No model is called, and every number is copied from the tool result. If the tool fails or returns an unexpected shape, the question goes to the model.
2. **Model with tools.** Any leftover word (a product, customer or vendor name), a write, a multi-part question or a why/how question goes to `google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec` with the owner tool list, up to 6 tool rounds. Greetings, "what can you do" and "explain that" are logged as `would_be_tier2` and still answered by the model.

Calendar periods such as this week, last week, this month, last month and the day before yesterday come from `lib/shop-calendar.ts` (Monday-start weeks, Asia/Kolkata days). The model is given the computed ranges and does no date arithmetic. After the model replies, `lib/owner-money-check.ts` compares rupee amounts and counts with the tool results of the turn, and `correctSkuCount` fixes the catalogue count. A wrong total is replaced by the tool's number. Routing counts are kept in memory (`lib/owner-ai-metrics.ts`) and read from `GET /api/owner/ai-routing-stats`.

Keyword lists and templates for the non-English languages have not had a native-speaker review. A missed keyword only costs speed, because the model answers.

## Owner AI product search

The Owner AI finds a product from what the owner typed with the `search_products` tool (`lib/agent/search.ts`). The model never types a SKU code of its own: it uses a `sku` the tool returned, and every write still goes through confirm-then-act.

Stages, cheapest first. Results from all stages are merged by product, keeping the best score and the union of `matched_by`.

1. Alias and name ranking over every product (`rankAliasCandidates`). It returns the full ranking, not one decision, so "atta" returns every atta SKU.
2. Native script: `transliterateIndic` to Latin, then the same alias ranking plus `rankPhoneticCandidates` (sound-alike).
3. Lexical fallback: every content word of the query appears in the name, SKU or an alias (Latin or native script, case-insensitive). Hinglish chatter such as "ka stock kitna hai" or "wala" is ignored. This needs no model.
4. Embedding plus rerank (`models.embed`, pgvector top 8, `models.rerank`), only when stages 1 to 3 gave fewer results than `limit` or the best score is below `acceptScore` (0.75). Vector hits below `askScore` (0.55) are dropped. Alias and lexical hits are never dropped for score.

Result fields per SKU: `sku, name, price_display, price_paise, on_hand, unit, supplier_name, active, score, matched_by, why`. The tool wrapper adds `count` (all matches before the limit), `returned`, `summary_sentence`, `ambiguous`, `degraded` and a `note`. `limit` defaults to 5 and is clamped to 10. Retired SKUs are excluded unless `include_inactive` is true.

`ambiguous` is true when two or more SKUs carry every word the owner said ("atta", "dal", a brand with several packs). When one SKU carries all the words and the others only part of them ("fortune atta"), it is not ambiguous. When no SKU carries all the words (fuzzy or semantic hits), it is true if the top two scores are within `acceptGap` (0.12). The prompt tells the model to list the top 2 or 3 and ask before any write when `ambiguous` is true, and to answer for all of them on read-only questions. `session.last_sku` is only set when the top result is not ambiguous.

Degrade behaviour: if the embedding or rerank call fails with a SIE outage (`isSieOutage`) or misses its deadline, the search returns the alias, transliteration and lexical hits with `degraded: true` and a note. Other errors are not swallowed.

### list_skus cap

`list_skus` returns one page sorted by SKU code: `limit` (default 50, max 100) and `offset`. `count` is always the exact total of active SKUs because the SKU count correction (`correctSkuCount`) quotes it. The result adds `returned`, `offset` and `has_more`. Under the cap the `summary_sentence` is unchanged ("You have N active SKUs in your catalogue."). When more rows exist it adds "Showing N of M; call search_products to find a specific product or list_skus with offset for the next page." Reason: dumping the whole catalogue into the model context grows with the shop, and models miss rows in long lists. Finding a product is search's job, counting and browsing is list_skus.

## Customer questions (counter read-only questions)

Customers ask "maggi hai kya?", "atta ka rate", "mera order kahan hai?", "bill kitna hua?" and "kab tak khula?" in any of the 11 chat languages. These are answered from code, never by the chat model. `handleInboundScoped` in `lib/orders.ts` wires the pieces below into the inbound flow.

- `lib/agent/question.ts`: `detectQuestion(text)` returns `question` (intent stock, price, order_status, bill_total or shop_hours, plus the product phrase), `maybe` or `order`. Pure rules, marker tables per intent in Latin and native script. Orders, close phrases, bare yes/no, payment claims, cart edits, "x ka doosra naam" answers and a leading count ("2 maggi hai?") are never questions. `splitMixed` cuts on the rule parser's conjunctions and separates question fragments from the order text ("2 maggi aur dove hai kya?").
- `lib/agent/question-model.ts`: `classifyQuestionWithModel` runs only for `maybe`, through the same Gemma then Qwen chain with a strict json_schema, under a 4 second budget. It sees the customer text only, never stock, prices or orders, and never returns a SKU or a number. Any failure returns `order`, so the existing order flow runs unchanged. There is no SIE tool calling on the counter: the lookups are deterministic, one round trip is enough, and tool calling would pass numbers through model text.
- `lib/agent/question-answer.ts`: `answerQuestion` returns structured facts using SELECT statements only. The product comes from the counter matcher (alias, transliteration, embeddings and rerank), so the model does not pick it. A generic word ("atta") returns up to four options instead of asking. Order facts are read only by the customer id (latest order) or by an order id the caller already checked; with neither, nothing is read. `renderQuestionAnswer` turns facts into fixed copy from `lib/reply-templates.ts` (keys `q*`, all 11 tables).

### Wiring in `handleInbound`

Detection order for each text message: unreadable, payment claim (`isPaymentClaimText`, unchanged), then the question rules, then the live add offer, then the normal status dispatch.

1. `splitMixed` runs first (`detectQuestion` returns `order` for a mixed message). All fragments questions: the message is a pure question. Only a single fragment the rules call `maybe` may go to `classifyQuestionWithModel`; an ordinary order has no question marker, so it stays on the pure-rules fast path with no extra network call.
2. Pure question: answered in any order state (open cart, needs_name, needs_clarification, awaiting_payment_choice, held_for_counter, upi_draft, paid), including with an old order id after a bill was held, so the "not waiting for an answer" 409 is never hit. The inbound message (payload `question`) and the fixed-copy reply are saved with `order_id` of the current order or null. `orders`, `order_lines`, `products` and `stock_ledger` are not written, and the order language is not rewritten.
3. Mixed message ("2 maggi aur dove hai kya?"): the order fragments go through the normal flow unchanged, then the answers are appended to the reply and to the saved outbound message. Mixed text in a state that takes no order text (held, paid, upi_draft) keeps the existing 409. No add offer is made on a mixed message.

What the model can do: classify an unmarked question into an intent and copy the product words. What it cannot do: see stock, prices or orders, output a SKU or a number, or decide that anything moves. Failures, timeouts and `other` fall through to the order flow.

Order status privacy: with a signed-in chat scope, `order_status` reads the latest order of that customer in this shop (any thread) and `bill_total` reads the current order (checked by `assertOrderInChatScope`, with the customer id in the query). Without scope only the checked order id is read. Otherwise the reply is "no order". Another customer's order is never read.

Latency: no marker means no model call. A `maybe` message adds at most one model round trip under 4 seconds, then falls back to the order flow.

### Add offer ("Order mein add karun?")

A stock answer for exactly one resolved, in-stock product appends `qOfferAdd` and stores `payload.offer_add = {product_id, sku, qty: 1}` on that outbound message. Rules and limits:

- Only when the customer has a name (signed in with a name) and the order is absent or `confirming_done`, `awaiting_payment_choice`, `held_for_counter` or `paid`. Never while the order is `needs_name` or `needs_clarification`, so a bare yes keeps answering the pending question.
- Only one question in the message, never out of stock, never for price answers, option lists or mixed messages.
- A bare affirmative honours the offer only if that message is the latest customer-facing outbound message of the chat thread. Any other message, including a no, an item or "bill", makes it no longer the latest, so it lapses. It is single use.
- The product must still be active and in stock when the customer says yes. Otherwise nothing is added and the usual bare-yes behaviour applies.
- The add is one pinned line (`pinnedProductId`) through `draftsFromLines` and `saveSettled`, so stock, price and status come from the normal code. If the product is already in the cart, its quantity goes up by one. On `awaiting_payment_choice` the add reopens the bill (status `confirming_done`) like any added item. On held or paid orders it starts a new order; the old order is untouched.
- Without a live offer the bare affirmative handling in `continueConfirmingDone` and `confirmedSuggestion` is unchanged.

### Owner AI progress stream

`POST /api/owner/assistant` accepts `stream=1` (form field, JSON field or query) or `Accept: text/event-stream`. The owner session check is unchanged and runs first. Status events carry `text`, `model` and `stage` (`thinking`, `tools`, `fallback`): `SIE · Google Gemma is thinking…`, then the tool in plain words (`is checking sales…`, `is looking up products…`, `is checking udhaar…`, `is reading vendor dues…`, `is preparing an export…`, `is using tools…` for an unlisted tool), and `SIE · Alibaba Qwen is thinking…` when the fallback model serves. The last event is `result` with the same JSON as the plain response. The instant tier-1 answer sends no status events. The tool-to-phrase table is `OWNER_TOOL_PHRASES` in `lib/owner-progress.ts`. Tool arguments, results and customer data never appear in status text. Without the flag the route returns one JSON body as before.

## Chat language command

`/language <name>` (also `/lang`, `/bhasha`, `/language@Bot`) sets the chat language; `/language` shows it; `/language auto` clears the lock. Names and aliases are in `lib/chat-language-command.ts` (english/en/angrezi, hindi/hi/हिंदी, hinglish, kannada/kn/ಕನ್ನಡ, kanglish, tamil/ta/தமிழ், tanglish, telugu/te/తెలుగు, telgish, malayalam/ml/മലയാളം, malayalish/manglish). Unknown names get a friendly list.

Storage: customers (web, Telegram, WhatsApp all resolve to a customers row) use `customers.language` + `customers.language_locked`. The owner (web and Telegram) uses `shops.owner_language` + `shops.owner_language_locked`. Only `/language` sets or clears the lock. Saving a Settings language updates the stored language and leaves the lock as it was, so an unlocked chat keeps mirroring the language written. A locked language beats detection in `resolveReplyLanguage` (`locked`), `replyLanguageFor` (chat scope `lockedLanguage`) and `resolveOwnerReplyLanguage` (4th argument). Customer `/language` is answered in `handleInbound` (`applyChatLanguage`), before the order pipeline. Owner `/language` is answered at the top of `runOwnerAssistant`, before the fast path and any model call; the chosen language reaches the model through `ownerLanguageSystemAddon`.
