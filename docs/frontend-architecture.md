# Frontend architecture

Next.js App Router. The UI is a demo of the agent, not a storefront. Every important number on screen comes from the API. The client does not recompute prices, confidence, or stock.

## Routes

| Route | Who | Purpose |
| --- | --- | --- |
| `/` | Customer | WhatsApp-style thread and the current order. |
| `/owner` | Owner | Stock, reorder cards, autonomy switch. |
| `/orders/[id]` | Judge | One order: transcript, lines, message, and the JSON payload. |

There is no login. The seeded `shop_id` is a public config value, `NEXT_PUBLIC_SHOP_ID`. That id cannot do anything except call this app's routes.

## Counter page `/`

- Thread of `audience=customer` messages. Inbound on one side, outbound on the other. Blocked outbound messages are visible to the judge as blocked, and are not styled as a normal reply.
- Composer: a text box, an audio file input, an image file input. One send uses one format.
- After a reply that asks a question, the next send includes `order_id`.
- When status is `awaiting_payment_choice`, show two buttons: pay at counter, pay contactless. They call `POST /api/orders/:id/payment`.
- Under the thread, the current order card: each line's phrase, SKU or "no match", confidence, decision, qty, fulfilled qty, price, line total, and the order total.
- A link to `/orders/[id]` for the raw JSON.

## Owner page `/owner`

- Table of products: name, sku, on hand, price, safety days.
- Cards for reorder drafts. Each card shows the explanation sentence, confidence, suggested qty, line cost, and status.
- `pending_owner` cards have Yes and No.
- Autonomy form: enabled, max rupees (the UI converts to paise), min confidence. Saving calls `PUT /api/autonomy`. The control starts off.
- Button "Check shelf" calls `POST /api/reorders/run`.
- Owner messages listed under the cards, including the `wa.me` link built from `owner_phone` and the message body.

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

One column on a narrow screen, thread above the order card. On a wide screen, thread and order card side by side. The owner page is a simple stack: stock, then drafts, then autonomy. No marketing homepage.

## Files

| Path | Role |
| --- | --- |
| `app/page.tsx` | Counter. |
| `app/owner/page.tsx` | Owner. |
| `app/orders/[id]/page.tsx` | Judge view. |
| `app/components/` | The components above. |
| `app/globals.css` | Plain, readable styles. No component library is required. |

Do not add a chat widget, a prompt box for free conversation, or a settings page beyond autonomy.
