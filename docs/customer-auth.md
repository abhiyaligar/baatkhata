# Customer auth (email + password)

BaatKhata’s `/` counter requires a customer account. There is no OTP and no magic link.

## Local

1. Copy `.env.example` → `.env`.
2. Set a long random string:

```bash
SESSION_SECRET=dev-only-change-me
```

3. Restart Next.js. Open `/`, **Sign up** with name, contact number, email + password (min 8), or **Log in**.
   Signed-in Counter orders reuse the account name (and contact) so the bot does not ask “Aapka naam…”.
4. Use **New chat** for another private tab. History is per tab.
5. **Log out** clears the `bk_customer` cookie.

Do **not** commit `.env` or a real `SESSION_SECRET`.

## Render

1. Blueprint declares `SESSION_SECRET` with `generateValue: true` (or set it in the dashboard).
2. Redeploy so migrations `004_customer_auth.sql` apply on boot via `DATABASE_URL`.
3. Without `SESSION_SECRET`, `/` shows that sign-in is not configured.

## What it protects

- Page: counter thread after signup/login
- APIs: `/api/chats`, `/api/inbound`, `/api/messages?audience=customer` (without `order_id`), `/api/orders/:id/payment`
- Session cookie: httpOnly `bk_customer` (~14 days; rotating `SESSION_SECRET` invalidates sessions)

## What stays separate

- Owner desk `/owner` still uses `OWNER_PIN` / `bk_owner`
- Telegram and WhatsApp webhooks map peers to customer rows without a web password
- Judge view `/orders/:id` may load that order’s messages with `order_id`
