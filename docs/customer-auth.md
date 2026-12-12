# Customer auth (email + password)

BaatKhata’s `/` counter requires a customer account. There is no SMS OTP and no magic link.
Password reset emails a one-time code (15 minutes, single use) to the account email, then sets a new password when the code is entered.
When mail secrets are set, a confirmation email is sent to that address (soft-fail if unset). See [email-trust.md](email-trust.md).

## Local

1. Copy `.env.example` → `.env`.
2. Set a long random string:

```bash
SESSION_SECRET=dev-only-change-me
```

3. Restart Next.js. Open `/`, **Sign up** with name, contact number, email + password (min 8), or **Log in**.
   Signed-in Counter orders reuse the account name (and contact) so the bot does not ask “Aapka naam…”.
4. **Reset** (or **Forgot password?**): enter your email, then the emailed code and a new password (min 8). Success signs you in. Needs `MAIL_FROM` plus Resend or SendGrid.
5. Use **New chat** for another private tab. History is per tab.
6. **Log out** clears the `bk_customer` cookie.

Do **not** commit `.env` or a real `SESSION_SECRET`.

## Render

1. Blueprint declares `SESSION_SECRET` with `generateValue: true` (or set it in the dashboard).
2. Redeploy so migrations `004_customer_auth.sql` apply on boot via `DATABASE_URL`.
3. Without `SESSION_SECRET`, `/` shows that sign-in is not configured.

## What it protects

- Page: counter thread after signup/login/reset
- APIs: `/api/chats`, `/api/inbound`, `/api/messages?audience=customer` (without `order_id`), `/api/orders/:id/payment`
- Session cookie: httpOnly `bk_customer` (~14 days; rotating `SESSION_SECRET` invalidates sessions)

## What stays separate

- Owner desk `/owner` still uses `OWNER_PIN` / `bk_owner` (unchanged)
- Telegram and WhatsApp webhooks map peers to customer rows without a web password
- Customer Telegram bot login is the "Share my phone number" button (`/start`, `/login`). The contact is accepted only when `contact.user_id` equals the sender's `from.id`. A customer with that phone (last 10 digits) in the shop is linked to the chat, moving it off the anonymous row. Otherwise the phone is saved on the anonymous Telegram customer row. Replies show a masked number only. `/logout` unlinks. There is no password or email OTP step on Telegram.
- Judge view `/orders/:id` may load that order’s messages with `order_id`
