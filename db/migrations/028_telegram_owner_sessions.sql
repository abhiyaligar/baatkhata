-- Owner AI over Telegram (@baatkhataownerbot). One row per unlocked private chat.
-- The owner password is never stored here. A row exists only after the password was accepted,
-- and it expires after 12 hours like the web owner session. history/session hold the Owner AI
-- conversation memory, pending_action holds a write waiting for Confirm/Cancel so it survives restarts.
-- Additive only.

CREATE TABLE IF NOT EXISTS owner_telegram_sessions (
  chat_id text PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  authed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  session jsonb NOT NULL DEFAULT '{}'::jsonb,
  pending_action jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS owner_telegram_sessions_expires_idx ON owner_telegram_sessions (expires_at);
