# Frontend architecture

Next.js App Router. The UI is a demo of the agent, not a storefront. Every important number on screen comes from the API. The client does not recompute prices, confidence, or stock.

## Routes

| Route | Who | Purpose |
| --- | --- | --- |
| `/` | Customer | Signup/login, private chat tabs, thread, and the current order. |
| `/owner` | Owner | Stock, reorder cards, autonomy switch. Locked by a PIN. |
| `/orders/[id]` | Judge | One order: transcript, lines, message, and the JSON payload. |

There are no staff accounts. Customers sign up with email + password (`SESSION_SECRET`, cookie `bk_customer`), and can reset with email + contact number. The seeded `shop_id` is a public config value, `NEXT_PUBLIC_SHOP_ID`. `/owner` and the owner APIs need `OWNER_PIN` and an httpOnly session cookie (`bk_owner`). Log out clears the matching cookie.

## Counter page `/`

- Mandatory signup or login before the thread. No OTP or magic link.
- Chat tabs: each customer can open **New chat**; history is per tab (`chat_threads`). Switching tabs loads only that thread.
- Thread of that customer's `audience=customer` messages for the active `chat_id`. Never other customers' or unscoped demo rows.
- Composer: a text box, an audio file input, an image file input. One send uses one format. Sends include `chat_id`. Placeholder asks what they would like to order today.
- Empty thread greets naturally and offers in-stock SKU chips from `GET /api/shop`. Tapping a chip drafts `1 <name>` in the composer.
- After a reply that asks a question, the next send includes `order_id`.
- When status is `awaiting_payment_choice`, show two buttons: pay at counter, pay contactless. They call `POST /api/orders/:id/payment`.
- Under the thread, the current order card: each line's phrase, SKU or "no match", confidence, decision, qty, fulfilled qty, price, line total, and the order total.
- A link to `/orders/[id]` for the raw JSON.

## Owner page `/owner`

Shared soft-glass theme (Plus Jakarta Sans, pointed edges, light/dark mode) across Counter login and Owner. No floating rounded navbar — flat masthead with text links. Owner Home overview shows funnel KPIs, shelf pulse, system status, and quick jumps. A closable left side nav (desktop collapse + mobile drawer) keeps Overview, Catalogue, Stock, Channels, Customers, and the other desk tabs without leaving the page. The client does not recompute prices, confidence, or stock.

- **Orders.** Newest customer orders: name, status, line count, total, and the original list. Search and status filters narrow the table; the summary counts follow the filter. Refreshes on its own. Each row opens `/orders/[id]`.
- **Home.** Daily sales snapshot (shop-today Asia/Kolkata units from `sales_daily` written at payment + held/UPI value) plus 7d KPIs and stock-alert shortcuts.
- **Stock.** Stock alerts with one-tap **Restock** (`POST /api/reorders/restock`) and **Adjust** (`PATCH /api/products/:sku` on-hand). Then products: name, sku, vendor, on hand, price, safety days. **Add SKU** opens a form that calls `POST /api/products`. Under that, the latest stock ledger rows (reason `order_hold`, `seed`, `delivery`, or `owner_adjust`).
- **Catalogue AI.** Owner chat for create/update SKUs, including pack photos, bulk import, vendor-SKU linking, QA retire, brand alias refresh, substitute groups for OOS alternatives, and undo. The model calls tools (`list_skus`, `get_sku`, `create_sku`, `update_sku`, `list_vendors`, `bulk_import_skus`, `bulk_retire_skus`, `bulk_update_aliases`, `bulk_set_substitute_groups`, `link_vendor_sku`, `undo_last_change`) via `POST /api/owner/assistant`. Missing price/sku/name prompts a follow-up question before write.
- **Analytics.** Daily sales snapshot plus the same seven-day sales window the shelf check uses: units sold, held/UPI order value, top SKUs, and days of cover per product. Data comes from `GET /api/analytics`.
- **Shelf.** Reorder cards. Each card shows the explanation sentence (average daily sales, days of cover, suggested qty, confidence), the vendor, line cost, and status. `pending_owner` cards have Yes and No. Yes sets `confirmed` and may draft a vendor PO on Telegram or email when contacts are set (soft-fail if secrets are unset). Confirmed and auto-created cards have Send to vendor and Mark delivered; delivery adds a `delivery` ledger row. Button "Check shelf" calls `POST /api/reorders/run`.
- **Vendors.** Name, lead time, phone, email, preferred channel (Telegram/email), Telegram chat id, notes, the SKUs they supply, and open purchases. The owner can add a vendor, edit one, or move a SKU. Forms open in popup dialogs.
- **Messages.** Owner messages, including the `wa.me` link built from `owner_phone` and the message body.
- **Autonomy.** Enabled, vendor (or any supplier), max rupees (the UI converts to paise), min confidence. Saving calls `PUT /api/autonomy`. The seeded rule starts off.
- **Activity.** Recent `action_log` rows with clearer labels for catalogue/stock (`sku_created`, `sku_updated`, `stock_adjusted`) and mail trust (receipt / password-reset / vendor PO `vendor_email_*`, soft-fail when mail unset).
- **Channels.** Choose in-app only, WhatsApp, or Telegram for owner notes. Tokens are read from `TELEGRAM_BOT_TOKEN`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, and (for Meta verify) `WHATSAPP_VERIFY_TOKEN`. Live customer inbound uses `/api/webhooks/telegram` and `/api/webhooks/whatsapp` into the same Counter extract/match/pay agent (see [api.md](api.md)). Production Telegram webhook: `https://baatkhata.onrender.com/api/webhooks/telegram`. Owner `POST /api/channels/simulate-inbound` deepens order→pay on the same pipeline when the webhook secret is not on the caller. `/start` `/help` `/cancel` are bot commands, not shopping lists. The desk shows outbound vs inbound readiness and gaps; Telegram soft-fails without a token, WhatsApp stays optional until Meta secrets are set. It never displays or stores the secret.

## Order page `/orders/[id]`

Two columns. Left: messages for that order. Right: `payload` pretty-printed. This is what a judge compares. The prose total and the JSON total must match. The page does not "fix" a mismatch. It shows it.

## Components

Keep these small and dumb. Data fetching stays in the route or a single client container per page.

- `Thread` — list of messages.
- `Composer` — text, audio, image. Disables while a request is in flight.
- `OrderCard` — lines and totals.
- `PayChoice` — the two buttons. Rendered only for `awaiting_payment_choice`.
- `ReorderCard` — explanation, confidence, actions.
- `JsonPane` — `JSON.stringify(payload, null, 2)`.

## Client state

- The open `order_id`, so a follow-up answer stays on the same order.
- A loading flag and the last error string.
- Do not cache stock in the client across requests. Refetch after each inbound, payment, and shelf check.

## Language

The agent reply is in the customer's language. The chrome (buttons, headings) can be English. Do not translate prices in the client. A bubble is right-to-left only when its own text is mostly Arabic script.

## Layout

One column on a narrow screen, thread above the order card. On a wide screen, thread and order card side by side. The owner page uses a left side nav for desk tabs (drawer on narrow screens). No marketing homepage.

## Files

| Path | Role |
| --- | --- |
| `app/page.tsx` | Counter. |
| `app/owner/page.tsx` | Owner. |
| `app/orders/[id]/page.tsx` | Judge view. |
| `app/components/` | The components above. |
| `app/globals.css` | Plain, readable styles. No component library is required. |

Counter chat stays order-focused (lists and follow-ups), with natural prompts and SKU chips. Owner Catalogue AI is a tool-calling assistant for SKUs only — not a general chatbot. Autonomy and Channels remain settings tabs.
