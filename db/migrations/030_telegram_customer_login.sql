-- In-progress /login conversations on the customer Telegram bot. One row per chat, only while the
-- shopper is mid-login (asked for email, then password). The password is never stored, only the
-- email already typed. Rows expire after 10 minutes and are deleted when login finishes or is cancelled.
-- Additive only.

CREATE TABLE IF NOT EXISTS telegram_customer_login_state (
  chat_id text PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  step text NOT NULL CHECK (step IN ('email', 'password')),
  email text,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
