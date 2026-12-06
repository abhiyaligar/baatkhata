-- WhatsApp Cloud API settings saved from the owner dashboard. One row per deployment (id is always true).
-- token_enc, verify_token_enc and app_secret_enc hold AES-256-GCM ciphertext (key derived from
-- TELEGRAM_CONFIG_KEY or SESSION_SECRET, see lib/secret-box.ts), never plaintext. phone_number_id is the
-- Meta phone number id and is not a secret. A null column means "not saved here", so the environment
-- variable applies.
-- Additive only.

CREATE TABLE IF NOT EXISTS whatsapp_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  token_enc text,
  phone_number_id text,
  verify_token_enc text,
  app_secret_enc text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
