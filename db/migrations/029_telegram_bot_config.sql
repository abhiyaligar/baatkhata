-- Telegram bot settings saved from the owner dashboard. One row per bot ('user' = customer bot,
-- 'owner' = Owner AI bot). Global per deployment, not per shop. token_enc and webhook_secret_enc hold
-- AES-256-GCM ciphertext (key derived from SESSION_SECRET), never plaintext. owner_chat_ids is the
-- optional comma separated allowlist for the owner bot and is not a secret. A null column means
-- "not saved here", so the environment variable applies.
-- Additive only.

CREATE TABLE IF NOT EXISTS telegram_bot_config (
  bot text PRIMARY KEY CHECK (bot IN ('user', 'owner')),
  token_enc text,
  webhook_secret_enc text,
  owner_chat_ids text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
