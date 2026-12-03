# Email trust (receipts + password-reset notice)

BaatKhata uses **email**, not SMS, for post-payment receipts and password-change notices.
Mail is optional: checkout and password reset still succeed when secrets are missing.

## Required env vars

Set **all** of:

| Variable | Purpose |
| --- | --- |
| `MAIL_FROM` (or `EMAIL_FROM`) | From address, e.g. `BaatKhata <orders@yourdomain>` |
| **One** of `RESEND_API_KEY` / `SENDGRID_API_KEY` | Provider API key |

Do **not** commit real values. On Render, declare them with `sync: false` in `render.yaml` and set them in the Dashboard (or an env group).

## Behaviour

1. **Receipt after pay** — After a successful Counter or channel payment choice (`held_for_counter` / `upi_draft`), the server emails the customer’s existing account email (web signup). Bot peers without email are skipped. Soft-fail if mail is unset or the provider errors. Payment still completes. `action_log` records `receipt_email_sent` / `receipt_email_skipped` / `receipt_email_failed`. The payment JSON includes `receipt_email: { sent, … }`.
2. **Password reset notice** — Reset still proves **email + signup contact number** (no SMS OTP). After the password hash updates, a confirmation email is attempted to that same address. Soft-fail if mail is unset. Response includes `reset_email: { sent, … }`. Logs: `password_reset_email_*`.
3. **Vendor PO draft** — Restock / confirm / Send-to-vendor on an email-channel supplier drafts a PO via Resend/SendGrid. Soft-fail when mail is unset; Activity logs `vendor_email_sent` / `vendor_email_skipped` / `vendor_email_failed`.
4. **Owner Activity** — Catalogue/stock writes (`sku_created`, `sku_updated`, `stock_adjusted`) and the email trust rows above (receipt, reset, vendor PO) show on `/owner` → Activity with clearer labels.

## Local

```bash
MAIL_FROM="BaatKhata <onboarding@resend.dev>"
RESEND_API_KEY=re_xxx
```

Restart Next.js. `GET /api/health` returns `mail.configured: true` when both from + key are set (never echoes secrets). `mail.gap` names what is missing.

## Render

1. Service **Environment**: set `MAIL_FROM` and `RESEND_API_KEY` (or `SENDGRID_API_KEY`).
2. Redeploy/restart so the process picks them up.
3. Without them, health stays `ok: true` with `mail.configured: false` — payments and resets still work.

## What stays out of scope

- No SMS / OTP gateway
- No payment-capture emails beyond the payment-choice receipt
- No magic-link login (session cookie + phone-proof reset remain)
