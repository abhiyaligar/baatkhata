# Backend architecture

One Next.js App Router process. Route handlers are the API. There is no second server. The browser never calls SIE and never sees `DATABASE_URL` or `SIE_API_KEY`.

## Modules

| Path | Responsibility |
| --- | --- |
| `lib/config/models.ts` | SIE model ids. |
| `lib/config/thresholds.ts` | Match and reorder numbers from [product-decisions.md](product-decisions.md). |
| `lib/db.ts` | Postgres pool. Max a few connections. Web service uses the internal URL. Scripts use the external URL. |
| `lib/sie.ts` | `extract`, `encode`, `score`, `chat`. No business rules. |
| `lib/agent/read.ts` | Text, Whisper, or OCR. Writes uploads under `UPLOAD_DIR` (atomic temp+rename; `ensureUploadDir` probe). |
| `lib/agent/extract.ts` | Structured lines schema. |
| `lib/agent/match.ts` | Embed phrase, top 8, rerank, threshold. |
| `lib/agent/reply.ts` | Wording, optional translation, guard, number check. |
| `lib/rules/stock.ts` | Accept, part-fill, hold. Pure function, unit-tested without SIE. |
| `lib/rules/reorder.ts` | Days of cover, qty, confidence. Pure function, unit-tested without SIE. |
| `lib/rules/autonomy.ts` | Whether a draft may be created. Pure function. |
| `lib/orders.ts` | Transactions: order, lines, ledger, on_hand, messages, log. |
| `lib/owner-ops.ts` | Vendors, ledger list, activity, channel preference, delivery receipt. |
| `lib/channels.ts` | Channel names and which bot secrets are present. Tokens are not returned. |
| `lib/customer-auth.ts` | Email/password helpers and `bk_customer` session tokens. |
| `lib/customer-session.ts` | Signup, login, password reset (emailed one-time code), session cookie helpers. |
| `lib/mail.ts` | Optional Resend/SendGrid send; soft-fail when unset. |
| `lib/trust-email.ts` | Order receipt + password-reset notice builders and `action_log` trust rows. |
| `lib/products.ts` | Owner catalogue create/update with ledger + `action_log` (`sku_*`, `stock_adjusted`). |
| `lib/chats.ts` | Private `chat_threads` list/create and bot peer resolution. |
| `lib/bot-inbound.ts` | Maps Telegram/WhatsApp peer messages into `handleInbound` / `payOrder` and replies on the same chat. Handles `/start` `/help` `/cancel` without opening a shopping-list order. |
| `lib/webhooks/telegram.ts` | Parse Telegram updates (text, voice, photo + caption, image docs), download media, send replies. |
| `lib/webhooks/whatsapp.ts` | WhatsApp verify challenge, parse Cloud API payloads, download media, send replies. |
| `app/api/**` | HTTP. See [api.md](api.md). |

On first inbound use, if `fixtures/` files are missing under `UPLOAD_DIR`, copy them. The disk is not mounted during `docker build`, so this copy runs at runtime after `ensureUploadDir` proves the mount is writable. `/api/health` runs the same probe.

## Request flow

`POST /api/webhooks/telegram` and `POST /api/webhooks/whatsapp` download any media, resolve or create a customer row for that peer (`telegram_chat_id` / `whatsapp_remote_id`), attach a private `chat_thread`, resume an open order for that peer when one exists, then call the same `handleInbound` / `payOrder` path. The customer reply is sent back on Telegram or WhatsApp. Web counter traffic uses `POST /api/inbound` with a customer session + `chat_id`.

`POST /api/inbound`

1. Save the upload if there is a file. Record `upload_path`.
2. Read to text (Whisper, OCR, or the typed body).
3. Extract lines.
4. If `customer_name` is null, save the order as `needs_name`, ask for the name, stop.
5. Match each line.
6. If any line is `ask` or `no_match`, save `needs_clarification`, ask one question, stop. Do not charge and do not reduce stock.
7. Apply stock rules.
8. If nothing can be fulfilled, save `rejected` or leave the lines on hold, explain, stop.
9. Save `awaiting_payment_choice` and ask counter versus contactless. Do not reduce stock until the answer.

`POST /api/orders/:id/payment`

1. Only from `awaiting_payment_choice`.
2. `counter` → `held_for_counter`. `upi` → `upi_draft` and the mock link.
3. In one transaction, insert negative ledger rows for fulfilled qty and set `products.on_hand`.
4. Guard the confirmation message. Save JSON.
5. Run reorder math for the touched SKUs. Insert drafts and the owner message.

`POST /api/reorders/run` repeats the math for the whole catalogue. The owner button calls it. It is the daily check. It does not change stock.

`POST /api/reorders/:id/confirm` and `.../reject` are the owner's yes and no. Confirm may send a WhatsApp or Telegram PO using vendor contact fields and env tokens; `.../notify-vendor` retries that send. There is no fake supplier API.

## Transactions

Stock changes are one database transaction with the order update and the ledger insert. A failed guard after the stock write must not leave a "sent" message. Save the blocked row, then the fallback, in the same request. Do not roll back a valid stock hold because the first wording was blocked.

## Errors

- SIE timeout or 5xx: save an inbound message and reply that the shop could not read it. Do not invent lines.
- Unknown order id: 404.
- Payment called twice: 409. Do not decrement stock again.
- Empty catalogue or null embeddings: 503 with a clear body. The seed script is expected to have run.

## Tests that do not need SIE

- Stock: full, short, zero.
- Reorder: below safety, avg daily 0, confidence 0.5 blocked, confidence 1.0 inside cap, new SKU blocked.
- JSON totals equal the sum of fulfilled lines.
- Guard number check fails when the prose total disagrees with `total_paise`.

## Tests that need SIE

The five fixtures in [demo-cases.md](demo-cases.md), via `scripts/run-cases.ts`, against the external database URL. This script is the proof in the README. A passing UI click is not a substitute.

## What the backend will not do

- Choose a SKU inside the reply prompt.
- Call OpenAI or Anthropic.
- Trust the browser for prices. Prices come from `products.price_paise`.
- Expose the service role or database URL to the client.
