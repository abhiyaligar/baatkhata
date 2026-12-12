# Frontend architecture

Next.js App Router. The UI is a demo of the agent, not a storefront. Every important number on screen comes from the API. The client does not recompute prices, confidence, or stock.

## Routes

| Route | Who | Purpose |
| --- | --- | --- |
| `/` | Public | Landing page with Infer-a-Thon, models and partners sections (CTAs to Counter / Owner). |
| `/counter` | Customer | Signup/login, private chat tabs, thread, and the current order. |
| `/owner` | Owner | Stock, reorder cards, autonomy switch. Locked by a PIN. |
| `/settings` | Either | Log out, theme, font scale, and other client prefs. |
| `/orders/[id]` | Judge | One order: transcript, lines, message, and the JSON payload. |
| `/landing` | Public | Redirects to `/`. |

There are no staff accounts. Customers sign up with email + password (`SESSION_SECRET`, cookie `bk_customer`), and can reset with an emailed one-time code. The seeded `shop_id` is a public config value, `NEXT_PUBLIC_SHOP_ID`. `/owner` and the owner APIs need `OWNER_PIN` and an httpOnly session cookie (`bk_owner`). Log out lives on `/settings` (clears the matching cookie).

## Counter page `/counter`

- Mandatory signup or login before the thread. No OTP or magic link. Signup asks for a default chat language (Hinglish / Hindi / Kannada / Kanglish); change it anytime on `/settings`.
- Chat tabs: each customer can open **New chat**; history is per tab (`chat_threads`). Switching tabs loads only that thread.
- Thread of that customer's `audience=customer` messages for the active `chat_id`. Never other customers' or unscoped demo rows.
- Composer: a text box, an audio file input, an image file input. One send uses one format. Sends include `chat_id`. Placeholder asks what they would like to order today.
- Empty thread greets naturally and offers in-stock SKU chips from `GET /api/shop`. Tapping a chip drafts `1 <name>` in the composer.
- After a reply that asks a question, the next send includes `order_id`.
- When lines settle, status is `confirming_done` and chat asks “Anything else?”. Saying no/done closes the bill into `awaiting_payment_choice`.
- When status is `awaiting_payment_choice`, show two buttons: cash on delivery, pay contactless. They call `POST /api/orders/:id/payment`.
- Under the thread, the current order card: each line's phrase, SKU or "no match", confidence, decision, qty, fulfilled qty, price, line total, and the order total. On mobile the Order rail starts minimized so chat fills the viewport.
- A link to `/orders/[id]` for the raw JSON.

## Owner page `/owner`

Shared Clean Desk theme (Instrument Sans / Wix Madefor, light/dark via `bk-theme`, client font scale via `bk-font-scale`) across Counter and Owner. No top mast on Counter/Owner — prefs and log out live on `/settings`. Owner Home overview shows funnel KPIs, shelf pulse, system status, and quick jumps. A thin left Desk rail groups focused areas (**Stock**, **Orders**, **Customers**, **Channels**) plus Overview — expanded rail or completely hidden (no icon strip); Catalogue AI / Owner chat is whole-screen. Owner-only ⌘K opens a Gemini-like search overlay from the Search control. Sticky filters, denser tables, inline row actions, empty/loading next-step copy, and shortcuts (`/` search, `n` new SKU, `Esc` close / Ctrl+K). Restock/vendor/adjust dialogs use a mobile bottom sheet. The client does not recompute prices, confidence, or stock.

- **Orders (area).** Incoming orders with sticky search/status filters; Messages; Activity. Empty copy nudges “No sales today” when the list is clear. Each order row opens `/orders/[id]`.
- **Home.** Daily sales snapshot (shop-today Asia/Kolkata units from `sales_daily` written at payment + held/UPI value) plus 7d KPIs and stock-alert shortcuts.
- **Stock (area).** Alerts & SKUs with sticky catalogue search; **Restock** runs inline (`POST /api/reorders/restock`); **Adjust** uses a sheet/dialog (`PATCH /api/products/:sku`) with notice **Undo adjust**; row jumps to Activity/Vendors. Catalogue AI, Shelf, Vendors, Analytics sit under the same area. **Add SKU** (`n` or button) calls `POST /api/products`. Ledger reasons: `order_hold`, `seed`, `delivery`, `owner_adjust`.
- **Owner AI (Catalogue tab).** Owner chat for catalogue plus ops: create/update SKUs (pack photos, bulk import, vendor link, QA retire, aliases, substitute groups, undo), live stock alerts, daily sales, recent orders, stock adjust/restock, vendor email drafts, multi-step restock+email plans, bulk price changes, pins/favorites, sales day/SKU Q&A, and Counter-style voice notes (Whisper). Tools run via `POST /api/owner/assistant`. Pack photos draft `name` / `pack` / `MRP` / `barcode` first; the assistant asks only for gaps, then creates via catalogue tools. Stock/price/restock/vendor-send are confirm-then-act (UI Confirm or chat “yes”) before mutate. Scoped session memory keeps last SKU/vendor for follow-ups like “make it 50”. Successful tools narrate short Activity lines in chat. Owner replies use Hinglish / Hindi / Kannada / Kanglish paths aligned with Counter language helpers, defaulting to the Settings chat language (`shops.owner_language`) — no separate language control on the Owner Desk.
- **Analytics.** Daily sales snapshot plus the same seven-day sales window the shelf check uses: units sold, held/UPI order value, top SKUs, and days of cover per product. Data comes from `GET /api/analytics`.
- **Shelf.** Reorder cards. Each card shows the explanation sentence (average daily sales, days of cover, suggested qty, confidence), the vendor, line cost, and status. `pending_owner` cards have Yes and No. Yes sets `confirmed` and may draft a vendor PO on Telegram or email when contacts are set (soft-fail if secrets are unset). Confirmed and auto-created cards have Send to vendor and Mark delivered; delivery adds a `delivery` ledger row. Button "Check shelf" calls `POST /api/reorders/run`. Destructive reject keeps a confirm dialog.
- **Vendors.** Name, lead time, phone, email, preferred channel (Telegram/email), Telegram chat id, notes, the SKUs they supply, and open purchases. The owner can add a vendor, edit one, or move a SKU. Forms open in popup dialogs / mobile bottom sheets.
- **Customers (area).** Sticky search over Counter sign-up and chat peers.
- **Messages.** Owner messages, including the `wa.me` link built from `owner_phone` and the message body.
- **Autonomy.** Enabled, vendor (or any supplier), max rupees (the UI converts to paise), min confidence. Saving calls `PUT /api/autonomy`. The seeded rule starts off. Lives under Channels.
- **Activity.** Recent `action_log` rows with clearer labels for catalogue/stock (`sku_created`, `sku_updated`, `stock_adjusted`) and mail trust (receipt / password-reset / vendor PO `vendor_email_*`, soft-fail when mail unset).
- **Channels (area) — health board.** Choose in-app only, WhatsApp, or Telegram for owner notes. Board shows outbound/inbound readiness, Telegram webhook, and email receipts/PO status (surfaces Resend onboarding From gap when that mail PR is merged; otherwise shows configured vs not set from `mailEnv`). Tokens stay in server env. Live inbound: `/api/webhooks/telegram` and `/api/webhooks/whatsapp`.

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

One column on a narrow screen, thread above the order card. On a wide screen, thread and order card side by side. The owner page uses a closable left Desk rail (fully hidden when collapsed; mobile opens as a drawer). Marketing landing is `/`.

## Files

| Path | Role |
| --- | --- |
| `app/page.tsx` | Landing. |
| `app/counter/page.tsx` | Counter. |
| `app/owner/page.tsx` | Owner. |
| `app/settings/page.tsx` | Settings (logout, theme, font scale, default chat language). |
| `app/orders/[id]/page.tsx` | Judge view. |
| `app/components/` | The components above. |
| `app/globals.css` | Plain, readable styles. No component library is required. |

Counter chat stays order-focused (lists and follow-ups), with natural prompts and SKU chips. Owner Catalogue AI is a tool-calling assistant for SKUs only — not a general chatbot. Autonomy and Channels remain settings tabs.
