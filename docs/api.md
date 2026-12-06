# API

All routes are Next.js route handlers on the same origin. Responses are JSON. Errors use `{ "error": string }` and the status codes in [backend-architecture.md](backend-architecture.md).

Prices in JSON are integers in paise, plus a display string the UI may ignore.

## POST /api/auth/signup

```json
{ "email": "ada@shop.example", "password": "at-least-8", "name": "Ada", "phone": "9876543210", "language": "hinglish" }
```

`name` and `phone` (contact number) are required for Counter accounts. Optional `language` is the default chat preference (`hinglish`, `hi`, `kn`, or `kanglish`; default `hinglish`). Sets httpOnly cookie `bk_customer`. Requires `SESSION_SECRET`. The order pipeline uses this session name so logged-in Counter chats skip `needs_name`, and uses `language` when list detection is unclear.

## GET /api/customers

Owner session required. Query `shop_id`. Optional `include_archived=true`. Returns `{ "customers": [ { "id", "name", "phone", "email", "created_at", "archived" } ] }`. Archived and merged customers are hidden by default.

## POST /api/customers

Owner session required. Body `{ "shop_id", "action": "archive" | "unarchive" | "merge", "id", "into"? }`. `merge` moves the orders, chat threads and messages of `id` onto `into` and archives `id`. Both rows must share a contact number (last 10 digits), otherwise 409. Migration 016.

## POST /api/auth/login

```json
{ "email": "ada@shop.example", "password": "at-least-8" }
```

Same cookie as signup. Email + password only (no OTP, no magic link).

## POST /api/auth/reset-password

```json
{ "email": "ada@shop.example", "phone": "9876543210", "password": "at-least-8" }
```

Two steps. `{ email }` emails a one-time code (stored as an HMAC hash, 15 minute expiry, single use, newest code wins) and always answers 200 with the same text, so it does not reveal which emails exist; 503 when mail is not configured. `{ email, token, password }` spends the code, replaces `password_hash`, and sets the same `bk_customer` cookie. A wrong, expired, or reused code gives 401. Both steps and login, signup, and owner PIN login are rate limited in memory; over the limit returns 429 with `Retry-After`. Owner PIN locks an address after 5 wrong PINs for 15 minutes. After a successful change, a confirmation email is attempted (soft-fail); response includes `reset_email` like payment’s `receipt_email`. See [email-trust.md](email-trust.md).

## POST /api/auth/logout

Clears `bk_customer`.

## GET /api/auth/session

```json
{ "authenticated": true, "configured": true, "customer": { "id": "uuid", "shop_id": "uuid", "email": "...", "name": "...", "phone": "...", "language": "hinglish" } }
```

## PUT /api/auth/language

```json
{ "language": "kn" }
```

Customer session required. Updates `customers.language` (Settings default for Counter chats).

## PUT /api/owner/language

```json
{ "language": "kanglish", "shop_id": "uuid" }
```

Owner PIN session required. Updates `shops.owner_language` (Settings default for Owner AI). `shop_id` optional when only one shop exists.

## GET /api/chats

Requires customer session. Returns `{ "chats": [ { "id", "title", "created_at", "updated_at" } ] }` for that customer only.

## POST /api/chats

Requires customer session. Optional `{ "title": "Chat 2" }`. Creates a new private tab/thread.

## DELETE /api/chats/:id

Requires customer session. Deletes that customer's chat thread and its messages. Orders stay; `chat_thread_id` is cleared. Always leaves at least one thread (creates `Chat 1` if needed). Returns `{ "deleted_id", "chats" }`.

## POST /api/inbound

Requires customer session. `multipart/form-data`.

| Field | Required | Notes |
| --- | --- | --- |
| shop_id | yes | Seeded shop. Must match the session shop. |
| chat_id | yes | One of the customer's chat threads. |
| text | no | Typed list. |
| audio | no | Voice file. |
| image | no | Chit photo. |
| order_id | no | Set when the customer is answering a question on an existing order. |

Exactly one of `text`, `audio`, or `image` is required.

Response:

```json
{
  "order_id": "uuid",
  "status": "awaiting_payment_choice",
  "language": "hinglish",
  "message": "string shown in the thread",
  "blocked": false,
  "order": {}
}
```

`order` is the same object as `GET /api/orders/:id`.

## POST /api/orders/:id/payment

Requires the customer session that owns the order. Bot peers still pay through Telegram/WhatsApp without the web cookie.

```json
{ "method": "counter" }
```

`method` is `counter` or `upi`.

Response: the order, the confirmation message, any new reorder drafts, and `receipt_email` (`{ "sent": true, "provider": "resend" }` or `{ "sent": false, "reason": "not_configured" | "no_recipient" | "provider_error" }`). Receipt email soft-fails — payment always completes. See [email-trust.md](email-trust.md).

## POST /api/owner/orders/:id

Owner session required. Body `{ "action": "confirm" | "mark_paid" | "cancel", "reason"? }`. Allowed moves: `confirm` from `held_for_counter`/`upi_draft`; `mark_paid` from `held_for_counter`/`upi_draft`/`confirmed`; `cancel` from any open or held status. Cancelling an order that already took stock returns it through the ledger (`order_cancel`). Other states return 409. The customer gets a chat message. Response `{ "id", "status", "message_sent" }`. Migration 015.

## POST /api/owner/orders/:id/message

Owner session required. Body `{ "message": "string up to 500 chars" }`. Posts into the customer's chat thread for that order. 409 when the order has no customer chat.

`GET /api/orders` also runs a lazy expiry: orders at `awaiting_payment_choice` get a reminder at half of `PAYMENT_CHOICE_TTL_MINUTES` (default 60, range 5 to 10080) and are cancelled at the full TTL. Stock is taken at payment, so these orders hold none to release.

## GET /api/orders/:id

```json
{
  "id": "uuid",
  "status": "held_for_counter",
  "pay_method": "counter",
  "language": "hi",
  "raw_text": "string",
  "upload_path": "voice/case-02.wav",
  "subtotal_paise": 4800,
  "total_paise": 4800,
  "upi_link": null,
  "lines": [
    {
      "raw_phrase": "Maggi 12 wala box",
      "sku": "MAGGI-12",
      "qty": 1,
      "fulfilled_qty": 1,
      "price_paise": 4800,
      "line_total_paise": 4800,
      "match_confidence": 0.91,
      "match_reason": "alias Maggi 12 wala box",
      "decision": "accept"
    }
  ]
}
```

## GET /api/messages?shop_id=&audience=customer|owner

Newest last.

| Audience | Auth | Extra params |
| --- | --- | --- |
| `customer` | Customer session | `chat_id` required. Returns only that customer's thread. |
| `customer` | None (judge) | `order_id` required. Returns messages for that one order. |
| `owner` | Owner PIN session | None. |

Each item:

```json
{
  "id": "uuid",
  "direction": "out",
  "audience": "customer",
  "body": "string",
  "blocked": false,
  "payload": {},
  "order_id": "uuid",
  "reorder_id": null,
  "customer_id": "uuid",
  "chat_thread_id": "uuid",
  "created_at": "2026-12-02T00:00:00.000Z"
}
```

`payload` is the JSON saved with that message. The case view shows `body` and `payload` side by side.

## GET /api/shop

Shop name, owner language, and products: sku, name, aliases, unit, `price_paise`, `on_hand`, `safety_days`, `substitute_group`. No embeddings in this response. Also `upi_vpa`, `hours` and `gst_number`.

## PUT /api/shop

Owner session required. Body: `shop_id` (optional), `name`, `upi_vpa`, `hours` (optional), `gst_number` (optional 15 character GSTIN). Returns `{ shop }`.

## POST /api/owner/pin

Owner session required. Body `{ "current_pin": "...", "new_pin": "4 to 12 digits" }`. The new PIN is stored as a scrypt hash and then replaces `OWNER_PIN` for login. Wrong current PINs share the login lockout (429 with `Retry-After`). PINs are never logged.

## GET /api/orders/last

Customer session. The last placed order as `{ order_id, text, lines }`. Counter sends `text` through the normal order parser (Reorder my last order). 404 when there is none.

## PUT /api/orders/:id/fulfillment

Customer session, own order only. Body `{ "fulfillment": "pickup" | "delivery", "delivery_note": "address" }`. Delivery needs a note. 409 once the order is paid or closed. Order JSON and the owner orders list include `fulfillment` and `delivery_note`.

## GET /api/products?shop_id=

Owner session required. Returns `{ "products": [ … ] }` with the same catalogue fields plus `id`, `supplier_id`, `supplier_name`, and `has_embedding`.

Optional `q` (name, sku or alias search), `limit` (1-100, default 25) and `offset`. When any of `q`, `limit` or `offset` is sent, the response also carries `items`, `total`, `limit` and `offset`. Without them the full list is returned as before.

### Pagination

`GET /api/products`, `/api/owner/unmatched`, `/api/activity`, `/api/customers` and `/api/orders` accept `limit` (clamped to 1-100, default 25) and `offset`. A request with either param returns `{ <key>, items, total, limit, offset }`, where `<key>` is the usual list key. `/api/owner/unmatched` groups the last 30 days of phrases in code and then slices, so its `total` counts groups. `/api/messages` is a chronological thread and is not paged.

## POST /api/products

Owner session required.

```json
{
  "shop_id": "uuid",
  "sku": "SOAP-NEW",
  "name": "Lux Soap",
  "aliases": ["lux", "साबुन"],
  "unit": "pcs",
  "price_rupees": 10,
  "on_hand": 24,
  "safety_days": 3,
  "supplier_id": "uuid"
}
```

Creates the product, seeds a ledger row when `on_hand` > 0, embeds name/aliases via SIE, and writes an `action_log` row. `price_paise` may be sent instead of `price_rupees`. `supplier_id` defaults to the first active vendor.

## GET /api/products/:sku?shop_id=

## PATCH /api/products/:sku

Owner session required. Body includes `shop_id` plus any fields to change (`name`, `aliases`, `unit`, `price_rupees`, `on_hand`, `safety_days`, `supplier_id`, `active`, or a new `sku`). Changing name/aliases re-embeds.

## POST /api/owner/assistant

Owner session required. JSON or `multipart/form-data`.

| Field | Notes |
| --- | --- |
| shop_id | Required. |
| text | Owner message (optional if an image or voice note is attached, or when confirming/cancelling). |
| history | Prior `{ role, content }` turns (JSON array, or a JSON string in multipart). |
| session | Optional scoped memory `{ last_sku, last_vendor_id, last_vendor_name }` so follow-ups like “make it 50” resolve. |
| confirm_action | Optional pending write plan from a prior response; executes stock/price/restock/vendor-send without re-proposing. |
| cancel_pending | Optional boolean; clears a pending plan without mutating. |
| image | Optional product photo (`multipart`). |
| audio | Optional voice note (`multipart`). Uses the same Whisper path as Counter talk (`readInbound`). Send alone — not with text or image. |

A question first goes through the rule router (`lib/owner-ai-router.ts`). When the whole question is understood and needs one read-only tool, tier 1 answers it with no model call (`lib/owner-ai-fast-path.ts`). Everything else runs the chat model (`google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec`, `Qwen/Qwen3.5-4B` as fallback) with tool calling, up to 6 tool rounds. The tool list is the `OWNER_ONLY_TOOL_NAMES` set in `lib/counter-guardrails.ts`: catalogue and stock (`list_skus`, `search_products`, `get_sku`, `create_sku`, `update_sku`, `bulk_*`, `link_vendor_sku`, `undo_last_change`, `adjust_stock`, `restock_sku`, `restock_matching`, `list_stock_alerts`), sales and reports (`daily_sales`, `sales_period`, `compare_sales_days`, `explain_sku_sales`, `weekly_sku_sales`, `margin_report`, `top_customers`, `customer_history`, `sales_by_hour`, `slow_movers`, `list_orders`, `list_recent_orders`), udhaar and vendor payables (`udhaar_balances`, `customer_udhaar`, `add_udhaar`, `record_udhaar_payment`, `send_udhaar_reminder`, `vendor_dues`, `vendor_account`, `add_vendor_bill`, `record_vendor_payment`, `payables_vs_receivables`), pricing (`bulk_price_change`, `best_margin_items`, `suggest_price`, `clearance_suggestions`), vendors and mail (`list_vendors`, `get_vendor`, `draft_vendor_email`, `send_vendor_email`, `send_owner_summary`, `estimate_reorder_cost`), and `get_daily_brief`, `export_data`, `export_tally`, `confirm_pending_action`. Response: `{ "message": string, "tool_trace": [ { "name", "ok", "summary" } ], "pending_action": object|null, "activity_lines": string[], "session": { last_sku, last_vendor_id, last_vendor_name }, "transcript"? }`.

- Calendar periods ("last week", "this month") are computed in code from the shop calendar (`lib/shop-calendar.ts`, Monday-start weeks, Asia/Kolkata days). The model does not do date arithmetic.
- After the model replies, `lib/owner-money-check.ts` compares rupee amounts and counts with the tool results of that turn and replaces a wrong total.
- Pack photos are pre-read into a draft SKU (`name`, `pack`, `mrp_rupees`, `barcode`) via `lib/owner-vision-sku.ts`. The assistant asks only for fields still missing, then maps barcode→sku (or a name slug), pack→name/unit, MRP→`price_rupees`, and calls `create_sku`. A photo of a written stock note (`New Stock / 1) parle +70 / ...`) is read with GLM-OCR first (`lib/owner-stock-list.ts`). When it has `<name> +<qty>` lines it becomes one confirm-then-act restock plan (one `adjust_stock` step per matched line); a line that fits several products is asked about first (reply with its number). The internal `[draft ...]` marker is never shown: replies carry it only in stored history (`history_message` on the web route).
- Replies follow Counter language detection for Hinglish / Hindi / Kannada / Kanglish (`lib/owner-assistant-language.ts`), falling back to the shop’s Settings default (`shops.owner_language`) when the turn is ambiguous.
- `bulk_import_skus` creates many SKUs in one call (max 40). Incomplete rows are reported; successful creates are one undoable `sku_bulk_import` action.
- `bulk_retire_skus` hides QA junk (`active=false`); `bulk_update_aliases` refreshes staple brand nicknames in one turn.
- `bulk_set_substitute_groups` assigns staple families so Counter can suggest in-stock brand alternatives on OOS holds.
- `link_vendor_sku` assigns an existing SKU to a vendor by `supplier_id` or `vendor_name` (same effect as `POST /api/suppliers/:id/assign`).
- `undo_last_change` reverses the latest catalogue write (`sku_created`, `sku_updated`, `sku_linked`, or `sku_bulk_import`) that still has an undo snapshot.
- `compare_sales_days` compares two shop days from `sales_daily` (honest when coverage is thin).
- `explain_sku_sales` explains a SKU pattern/spike from `sales_daily` plus nearby Activity; says when shop logs do not explain the cause.
- Create/update/import accept optional `substitute_group`.
- Ops writes (`adjust_stock`, `restock_sku`, `restock_matching`, `bulk_price_change`, price via `update_sku`, `draft_vendor_email` with `send=true`, `add_udhaar`, `record_udhaar_payment`, `add_vendor_bill`, `record_vendor_payment`) are confirm-then-act: tools return `needs_confirmation` / `pending_action` (with `steps[]` for multi-step plans). Multiple pending tools in one turn merge into one plan; the owner confirms once in the UI or chat before mutate.
- Failed sends (e.g. vendor email) return `recovery` with `can_retry`, optional `draft`, and `retry_action` for Retry / Copy draft.
- Successful tools return short `activity_lines` (for example `Restocked MILK-1L +12`) for the chat and Activity refresh.
- `list_stock_alerts` / `daily_sales` / `list_recent_orders` are live reads for stock-aware answers.
- Voice notes return `transcript` (Whisper) alongside the assistant reply.

## POST /api/reorders/run

Body: `{ "shop_id": "uuid" }`.

Response: the current drafts after recomputation.

## POST /api/reorders/:id/confirm

## POST /api/reorders/:id/reject

Empty body. Response is the draft plus the owner message. Confirm also attempts a vendor PO draft when the supplier has Telegram or email (or legacy WhatsApp) set; the result is in `vendor_notify` (`sent`, `skipped`, `channel`, `error`). Missing tokens or contacts soft-fail and do not roll back the confirm.

## POST /api/reorders/restock

```json
{ "shop_id": "uuid", "sku": "BRUSH" }
```

One-tap restock from Owner stock alerts. Refreshes the SKU draft, confirms when `pending_owner`, then soft-fails vendor Telegram/email notify the same way as confirm. Response includes `reorder`, `vendor_notify`, `restocked`, and `already_confirmed`.

## POST /api/reorders/:id/notify-vendor

Empty body. Sends the purchase-order text on the vendor preferred channel for a `confirmed` or `auto_created` draft. Missing token or contact is a 400 that names what to set. Delivery is still `POST .../receive`.

## GET /api/reorders?shop_id=

Drafts with `explanation`, `confidence`, `suggested_qty`, `status`, sku, and line cost in paise.

## PUT /api/autonomy

```json
{
  "shop_id": "uuid",
  "enabled": false,
  "supplier_id": null,
  "max_paise": 20000,
  "min_confidence": 0.9,
  "daily_cap_paise": 100000,
  "sku_rules": [{ "sku": "MAGGI-70", "blocked": false, "max_paise": 5000 }]
}
```

`daily_cap_paise` (optional, null for no cap) limits the total line cost auto-created per shop day. `sku_rules` (optional) replaces the per-item rules: `blocked: true` always asks the owner, `max_paise` tightens the cap for that item. Block reasons `sku_blocked` and `daily_cap` appear in the action log. Updates the seeded rule. Default remains off until the owner enables it. `supplier_id` null means any supplier. The shelf demo turns it on only for the cheap-SKU case, then the case script can turn it off again.

## GET /api/autonomy?shop_id=

The seeded rule: `enabled`, `supplier_id`, `max_paise`, `min_confidence`, `daily_cap_paise`, `sku_rules`.

## GET /api/suppliers?shop_id=

Vendors for the shop, with lead time, phone, email, notes, preferred channel (`none` / `telegram` / `email` / legacy `whatsapp`), Telegram chat id, product count, open drafts, and the SKUs they supply.

## POST /api/suppliers

```json
{
  "shop_id": "uuid",
  "name": "Sharma Wholesale",
  "lead_time_days": 2,
  "phone": null,
  "email": "po@sharma.example",
  "notes": null,
  "preferred_channel": "email",
  "telegram_chat_id": null
}
```

## PATCH /api/suppliers/:id

Any of `name`, `lead_time_days`, `phone`, `email`, `notes`, `preferred_channel`, `telegram_chat_id`, `active`.

## POST /api/suppliers/:id/assign

```json
{ "sku": "BRUSH" }
```

Moves that SKU to this vendor. The shelf check then uses this vendor's lead time.

## POST /api/reorders/:id/receive

Only for `confirmed` or `auto_created`. Optional `{ "qty": 4 }`. Default qty is the suggested qty. Adds a `delivery` ledger row and sets status `delivered`. It does not call a supplier.

## GET /api/analytics?shop_id=

Seven-day owner desk stats aligned with the shelf check window, plus a daily snapshot:

- `sales` — units from `sales_daily`, held/UPI order count and value, window ending at `max(latest sales day, shop today)` in Asia/Kolkata
- `daily` — shop-today (Asia/Kolkata) units from `sales_daily`, held/UPI order count and value (Owner desk snapshot). Payments upsert `sales_daily` so units stay accurate.
- `paid_held` — 7 day value split: `paid_*` (status paid) against `held_*` (held, UPI draft, confirmed, not yet paid)
- `top_customers` — top 5 customers by counted order value
- `hourly_sales` — 24 buckets of order count and value by shop-local hour
- `margin` — margin over sold lines whose product has `cost_paise`; null when none do
- `top_skus` — highest week qty
- `cover` — on hand, average daily, days of cover, horizon (lead + safety), suggested qty
- `stock_alerts` — out of stock or days of cover below horizon, with `suggested_qty` for one-tap restock

## GET /api/ledger?shop_id=

Latest stock ledger rows: sku, delta, reason.

## Catalogue / stock owner audit

Owner catalogue writes (`POST /api/products`, `PATCH /api/products/:sku`, Catalogue AI tools) insert `action_log` rows with `actor=owner`:

| action | When |
| --- | --- |
| `sku_created` | New SKU (detail includes `source`: `manual` or `catalogue_ai`) |
| `sku_updated` | Field patch on an existing SKU |
| `stock_adjusted` | Opening stock on create, or `on_hand` change via owner adjust |

`GET /api/activity` returns these with other agent/owner rows. Owner desk still unlocks with `OWNER_PIN` only.

Email trust rows (same feed): `receipt_email_sent` / `receipt_email_skipped` / `receipt_email_failed`, `password_reset_email_sent` / `password_reset_email_skipped` / `password_reset_email_failed`, plus vendor PO drafts `vendor_email_sent` / `vendor_email_skipped` / `vendor_email_failed` (soft-fail when mail secrets unset).

## GET /api/activity?shop_id=

Latest `action_log` rows (up to 60).

## GET /api/channels?shop_id=

```json
{
  "channel": "none",
  "telegram_chat_id": null,
  "owner_phone": "919800000000",
  "whatsapp": {
    "configured": false,
    "token_set": false,
    "phone_number_id_set": false,
    "verify_token_set": false,
    "outbound_ready": false,
    "inbound_ready": false,
    "inbound_gap": "Save the WhatsApp access token in the owner dashboard (Channels) or set WHATSAPP_TOKEN on the server. Saved tokens are stored encrypted."
  },
  "telegram": {
    "configured": false,
    "webhook_secret_set": false,
    "outbound_ready": false,
    "inbound_ready": false,
    "inbound_gap": "Set TELEGRAM_USER_BOT_TOKEN on the server or save the bot token in the owner dashboard (Channels). Saved tokens are stored encrypted.",
    "webhook_url": "/api/webhooks/telegram"
  },
  "gap": null
}
```

`configured` / `outbound_ready` are true when send/probe secrets are present (`WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` or the same values saved in the dashboard, or `TELEGRAM_USER_BOT_TOKEN`, legacy `TELEGRAM_BOT_TOKEN`, or a token saved in the dashboard). WhatsApp `inbound_ready` also needs a verify token (`WHATSAPP_VERIFY_TOKEN` or saved in the dashboard) for the Meta GET handshake. `whatsapp.inbound_gap` / `telegram.inbound_gap` name the first missing secret (Telegram soft-fails; WhatsApp stays optional until Meta is wired). `telegram.webhook_url` is the relative inbound path. `verify_token_set` / `webhook_secret_set` reflect webhook handshake secrets. The response never includes the token.

## PUT /api/channels

```json
{ "shop_id": "uuid", "channel": "telegram", "telegram_chat_id": "12345" }
```

`channel` is `none`, `whatsapp`, or `telegram`.

## POST /api/channels/probe

Body `{ "shop_id": "uuid" }`. Checks `getMe` or the WhatsApp phone-number endpoint. A missing token is a 400 that names the environment variable.

## POST /api/channels/notify

Body `{ "shop_id": "uuid" }`. Sends the latest unblocked owner note on the selected channel.

## POST /api/channels/simulate-inbound

Owner-only deepen path for live Telegram (or WhatsApp) order→pay when the webhook secret is not on the caller. Runs the same `processBotInbound` pipeline the bot webhooks use. Requires the channel token already on the server (`TELEGRAM_USER_BOT_TOKEN` or a dashboard-saved token for Telegram). WhatsApp stays optional until Meta secrets are set.

```json
{
  "shop_id": "uuid",
  "channel": "telegram",
  "text": "Maggi 2",
  "remote_id": "900001",
  "skip_reply": true
}
```

`remote_id` is optional for Telegram (a synthetic numeric chat id is generated). `skip_reply` defaults to **true** so owner E2E does not call Telegram/WhatsApp send. Slash commands `/start`, `/help`, and `/cancel` are handled without creating a shopping-list order.

## Bot webhooks (live inbound)

Customer shopping lists can arrive from Telegram or WhatsApp Cloud API. Both routes map into the same order agent as `POST /api/inbound` (text, voice, or photo). The seeded shop is used (`NEXT_PUBLIC_SHOP_ID` when set). Replies are sent back on the same chat. Follow-ups (name, clarification, counter vs UPI) stay tied to that chat.

Bot tokens come from environment variables or from the owner dashboard (stored encrypted, see the Telegram and WhatsApp settings sections). They are never returned by the API. A missing token is a **503** whose `error` names the variable.

### GET/POST /api/webhooks/whatsapp

**Verify (Meta):** `GET` with `hub.mode=subscribe`, `hub.verify_token`, and `hub.challenge`. The server compares `hub.verify_token` (constant time) to the effective verify token (saved in the dashboard, else `WHATSAPP_VERIFY_TOKEN`) and returns the challenge as plain text. **503** when no verify token is set or saved settings cannot be read, **403** on a mismatch.

**Receive:** `POST` JSON from the WhatsApp Cloud API. Supported message types: `text`, `audio` / `voice`, `image` (optional caption is kept with the photo). Other callbacks are acknowledged with `{ "ok": true, "ignored": true }`.

**Signature:** when an app secret is set (dashboard, else `WHATSAPP_APP_SECRET`), the route checks `X-Hub-Signature-256` (`sha256=` plus the HMAC-SHA256 of the raw body with the app secret, constant time compare) and answers **403** when it is missing or wrong. Without an app secret unsigned calls are accepted for backward compatibility, and `GET /api/owner/whatsapp` warns "App secret not set". When saved settings cannot be loaded, or a saved app secret cannot be decrypted, the route answers **503** instead of skipping the check.

Required (optional until Meta is enabled): access token, phone number id, and a verify token for the GET handshake, each from the dashboard or `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`. Recommended: the app secret (`WHATSAPP_APP_SECRET`). Outbound owner notes / vendor POs need only the token and phone-number id.

Configure the Meta app webhook callback URL to `https://<host>/api/webhooks/whatsapp` and subscribe to `messages`. Use the same string for Meta's verify token and the saved verify token.

### WhatsApp settings from the dashboard

Owner-only (owner session cookie, else **401**). Health tab, Channels group, WhatsApp card. Precedence per field: value saved here, then the env variable (`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`). The token, verify token and app secret are stored AES-256-GCM encrypted (same key as the Telegram settings: `TELEGRAM_CONFIG_KEY` when set, else `SESSION_SECRET`). The phone number id is stored plain. No value is ever returned. A saved value that cannot be decrypted reports source `unreadable` and never falls back to env. Other instances may use an old value for up to 30 seconds (cache).

- `GET /api/owner/whatsapp` returns `token_set`, `token_source`, `phone_number_id_set`, `phone_number_id_source`, `verify_token_set`, `verify_token_source`, `app_secret_set`, `app_secret_source` (sources: `dashboard`, `env`, `none`, `unreadable`), `unknown` (saved settings could not be read), `warnings` (short plain sentences) and `callback_url`.
- `PUT /api/owner/whatsapp` body `{ token?, phone_number_id?, verify_token?, app_secret?, clear? }`. An omitted field keeps its saved value. `clear` lists `token`, `phone_number_id`, `verify_token`, `app_secret`. The phone number id is digits, the verify token uses letters, digits, `_` and `-` (8 to 256), the app secret is letters and digits. Returns the same status view. **400** on bad input, **503** when `SESSION_SECRET` is not set.
- `POST /api/owner/whatsapp/test` calls the Graph API for the effective phone number id with the effective token. Always **200**: `{ "ok": true, "display_phone_number": "+91 ...", "verified_name": "..." }` or `{ "ok": false, "message": "..." }` with a short message that never contains the token.

### POST /api/webhooks/telegram

Telegram does not use a GET challenge. Production webhook URL:

`https://baatkhata.onrender.com/api/webhooks/telegram`

Set the bot webhook with `setWebhook` to that URL (or `https://<host>/api/webhooks/telegram` on another host). Supported updates: text, voice/audio, photo, and image documents. Captions stay with photos (same extract/match/pay path as Counter).

This URL is for the customer bot (`@baatkhatabot`) only. The owner bot (`@baatkhataownerbot`) must use `/api/webhooks/telegram-owner` below. Pointing the owner bot at the customer URL makes its messages run as customer orders, so voice notes and photos get the shopper "what would you like to order" prompt. Check each bot with `getWebhookInfo`.

Each `update_id` is processed once per server process. Telegram resends an update until it gets a 2xx, and voice notes and photos are slow, so a re-delivery is acknowledged with `{ "ok": true, "duplicate": true }` and gets no second reply. A voice note or photo that cannot be downloaded or read gets one short "could not read this" reply and a 200, never a raw provider error.

Optional: set `TELEGRAM_USER_WEBHOOK_SECRET` (legacy `TELEGRAM_WEBHOOK_SECRET`, or save it in the dashboard) and pass the same value as `secret_token` to `setWebhook`. The route then requires header `X-Telegram-Bot-Api-Secret-Token`.

Required: `TELEGRAM_USER_BOT_TOKEN` (legacy `TELEGRAM_BOT_TOKEN`) or a token saved in the dashboard. When it is missing the route soft-fails with **503** `{ "ok": false, "skipped": true, "error": "…" }` naming the variable; Counter keeps working. WhatsApp remains optional.

Slash commands `/start`, `/help`, and `/cancel` get a short help/cancel reply and do **not** open a shopping-list order. `/cancel` rejects any open peer order for that chat.

### Telegram settings from the dashboard

Owner-only (owner session cookie, else **401**). Kept separate per bot: `user` (customer bot) and `owner` (Owner AI bot). Precedence per field: value saved here, then the new env name (`TELEGRAM_USER_BOT_TOKEN`, `TELEGRAM_USER_WEBHOOK_SECRET`, `TELEGRAM_OWNER_BOT_TOKEN`, `TELEGRAM_OWNER_WEBHOOK_SECRET`, `OWNER_TELEGRAM_CHAT_IDS`), then the legacy name (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, customer bot only). Saved tokens and secrets are stored AES-256-GCM encrypted with a key derived from `TELEGRAM_CONFIG_KEY` when set, else `SESSION_SECRET` (rotating the key orphans saved values; status then reports source `unreadable` and the value must be re-entered), and are never returned. When saved settings cannot be loaded or read, the customer webhook secret check and the owner chat allowlist fail closed. Changing a token or secret needs `POST /api/owner/telegram/connect` afterwards so Telegram gets the new secret_token. Other instances may use an old value for up to 30 seconds (cache).

- `GET /api/owner/telegram` returns `{ user, owner }`, each with `token_set`, `token_source` (`dashboard`, `env`, `none`), `secret_set`, `secret_source`, `webhook_url`. The owner entry also has `chat_ids` and `chat_ids_source`.
- `PUT /api/owner/telegram` body `{ bot, token?, webhook_secret?, owner_chat_ids?, clear? }`. An omitted field keeps its saved value. `clear` is a list of `token`, `webhook_secret`, `owner_chat_ids`. The token must look like `123456789:AbC...`, the secret uses letters, digits, `_` and `-` (1 to 256), chat ids are numbers separated by commas (owner bot only). Returns the same status view. **503** when `SESSION_SECRET` is not set.
- `POST /api/owner/telegram/connect` body `{ bot }`. Calls Telegram `getMe`, `setWebhook` (public base URL plus `/api/webhooks/telegram` or `/api/webhooks/telegram-owner`, with the secret as `secret_token`) and `getWebhookInfo`. Returns `{ ok, bot_username, webhook_url, pending_update_count, last_error_message }`. The owner bot needs a secret (**400** otherwise). Errors are short provider messages, never the token.

### POST /api/webhooks/telegram-owner

Owner AI over Telegram, served by a second bot (`@baatkhataownerbot`). It is separate from the customer bot, uses its own token, and never touches customer chats. Production URL:

`https://baatkhata.onrender.com/api/webhooks/telegram-owner`

Setup:

1. In Telegram open `@BotFather`, send `/newbot`, name it, and pick the username `baatkhataownerbot`. Copy the token.
2. Either save the token and secret in the owner dashboard (Channels, then Connect), or on Render set `TELEGRAM_OWNER_BOT_TOKEN=<TOKEN>` and `TELEGRAM_OWNER_WEBHOOK_SECRET=<SECRET>` (any random string of letters, digits, `_` or `-`). Redeploy.
   Optional: set `OWNER_TELEGRAM_CHAT_IDS` to a comma separated list of Telegram chat ids. Only those chats may try the password, which stops strangers from guessing it. Wrong passwords are limited per chat (5 per 15 minutes), so one stranger cannot lock the owner out. The password travels through Telegram as a chat message and the bot deletes it right after checking.
3. Register the webhook:

```bash
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d url=https://baatkhata.onrender.com/api/webhooks/telegram-owner \
  -d secret_token=<SECRET> \
  -d 'allowed_updates=["message","callback_query"]'
curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
```

Responses: **503** `{ "ok": false, "skipped": true, "error": "…" }` when `TELEGRAM_OWNER_BOT_TOKEN` is missing (Counter keeps working). **403** when `TELEGRAM_OWNER_WEBHOOK_SECRET` is unset, or the `X-Telegram-Bot-Api-Secret-Token` header is missing or different. Unlike the customer bot, the secret is required. Once accepted, every update is acknowledged with 200, including ones that failed, so Telegram does not retry.

Chat flow (private chats only, groups are ignored):

- `/start` asks for the owner password. Any text from a locked chat is a password attempt, checked with the same rule as the web login (the hashed password from Settings, else `OWNER_PIN`). The bot deletes the message after checking it and never stores or logs it.
- Wrong attempts share the web login limits: 5 per 15 minutes per chat, then a 15 minute lockout for that chat only. There is no global lockout, so a stranger cannot block the owner. Counters live in memory, so a restart clears them.
- After unlock the chat is a session for 12 hours (table `owner_telegram_sessions`). Text, voice notes and photos go to Owner AI (`runOwnerAssistant`, SIE models only). History (last 20 turns) and memory are kept per chat on the server.
- A write shows a plan with **Confirm** and **Cancel** buttons and runs only after Confirm. A button that is stale, already used, or from a locked chat is rejected.
- `/new` starts a fresh conversation, `/logout` (or `/lock`) ends the session, `/help` lists commands.
- Failures reach the chat as short friendly messages. Model and provider error text is never sent.

## Owner session

Light PIN gate for the one seeded shop. No staff accounts.

### POST /api/owner/login

```json
{ "pin": "string matching OWNER_PIN" }
```

Sets httpOnly cookie `bk_owner`. Wrong PIN → 401. Missing `OWNER_PIN` on the server → 503.

### POST /api/owner/logout

Clears `bk_owner`.

### GET /api/owner/session

`{ "ok": true, "configured": true }` when the cookie is valid. 401 when locked. 503 when `OWNER_PIN` is unset.

Owner-only routes (`/api/reorders`, `/api/suppliers`, `/api/products`, `/api/owner/assistant`, `/api/ledger`, `/api/activity`, `/api/analytics`, `/api/autonomy`, `/api/channels`, `GET /api/orders`, and `GET /api/messages?audience=owner`) return 401 without that cookie. Counter routes stay open.

## Health

`GET /api/health` does not call SIE or Postgres. It probes that `UPLOAD_DIR` (default `/var/data/uploads`) is writable.

- **200** `{ "ok": true, "uploads": { "ok": true, "root": "…" }, "mail": { "configured", "onboarding_from", "gap" } }` when the disk probe succeeds.
- **503** `{ "ok": false, "uploads": { "ok": false, "root": "…", "error": "…" }, "mail": { … } }` when the mount is missing or not writable.

`mail` is informational only (never secrets) and does **not** fail the check. When `MAIL_FROM` is still Resend’s onboarding sender, `configured` stays true, `onboarding_from` is true, and `gap` tells you to verify a domain then set `MAIL_FROM`.

Render's health check uses this path. A 503 blocks the deploy from going live.

## POST /api/owner/match-corrections

Owner only. Body `{ "shop_id", "sku", "phrase" }`. Saves the phrase as an alias on the SKU. Returns 400 for an empty, over-long, numeric-only, or duplicate phrase, and 409 when another SKU already owns it.

## GET /api/owner/unmatched?shop_id=

Owner only. Phrases from the last 30 days that did not resolve to a SKU, grouped and sorted by count: `{ "phrases": [{ "phrase", "count", "last_seen", "kind" }] }`. Phrases that are now aliases are left out.

## POST /api/cron/daily-summary

Sends the owner daily summary to the shop channel. Auth: `Authorization: Bearer $CRON_SECRET` or an owner session. Optional body `{ "shop_id" }`. See docs/infrastructure.md for scheduling.

## /api/owner/daily-brief

Owner only. `GET ?shop_id=` returns `{ enabled, send_time, channel, channel_gap, last_send }`. `PUT { shop_id, enabled?, send_time? }` saves settings (`send_time` is `HH:MM`, India time, else 400). `GET /api/owner/daily-brief/preview?shop_id=` returns `{ text }` and sends nothing. `POST /api/owner/daily-brief/send-now { shop_id }` sends the brief now.

## POST /api/inbound with `preview=1`

Customer session. Send one `audio` or `image` file with `preview=1`. Returns `{ "format": "voice" | "image", "text" }` and builds nothing. The counter shows the text for correction and sends the edited text as a normal message.

## Owner udhaar (customer credit)

Owner only. Table `customer_ledger`, append-only (migration 024).

- `GET /api/owner/udhaar?shop_id&q&sort=balance|name|oldest|recent&dir&limit&offset` returns `{ customers, total, limit, offset, total_outstanding_paise }`.
- `GET /api/owner/udhaar/:customerId?shop_id&limit&offset` returns one customer's balance and entries, newest first.
- `POST /api/owner/udhaar/:customerId` body `{ shop_id, action: "add_credit" | "record_payment" | "send_reminder", amount_rupees?, method?: "cash" | "upi", note? }`. The desk asks for confirmation first.
- `POST /api/owner/udhaar/entries/:entryId` body `{ shop_id, note? }` reverses an entry by adding the opposite one.

## Owner vendor payables

Owner only. Table `vendor_ledger`, append-only (migration 025).

- `GET /api/owner/vendor-payables?shop_id&q&sort=balance|name|oldest|due|overdue&dir&overdue=1&limit&offset` returns vendors with `total_outstanding_paise`, `total_overdue_paise` and whole-shop totals.
- `GET /api/owner/vendor-payables/:vendorId?shop_id&limit&offset` returns balance, aging and entries.
- `POST /api/owner/vendor-payables/:vendorId` body `{ shop_id, action: "add_bill" | "record_payment" | "set_credit_days", amount_rupees?, method?: "cash" | "upi" | "bank" | "cheque", bill_no?, due_date?, reorder_id?, advance?, reference?, credit_days?, note? }`.
- `POST /api/owner/vendor-payables/entries/:entryId` body `{ shop_id, note? }` reverses an entry.

## Owner connectors

Owner only, under `/api/owner/connectors/`: `status`, `template`, `import/products/{preview,confirm}`, `import/udhaar/{preview,confirm}`, `export/:kind`, `tally`, `google-sheets/sync` and `download?token=`. Contracts, limits and safety rules are in [connectors.md](connectors.md).

## GET /api/owner/counts?shop_id=

Owner only. The numbers behind the desk nav badges (drafts, orders, alerts, udhaar, payables) in one small response.

## GET /api/owner/warmup-status

Owner only, read-only. SIE warm-up status for the Health tab: per model `ok` or `fail`, milliseconds, and `server_time`. No secrets.

## GET /api/owner/ai-routing-stats

Owner only, read-only. In-memory Owner AI routing counts (tier 1, would-be tier 2, model) and latency since the server started, plus `server_time`. No question text is kept. Counts reset on restart.

## `/language` command

Send `/language <name>` as the text of `POST /api/inbound` (web counter, Telegram, WhatsApp) or `POST /api/owner/assistant`. The response carries `command: "language"` and `message` in the chosen language (customer) or a normal assistant `message` (owner). No model is called.
