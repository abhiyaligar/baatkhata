-- "/language <name>" locks the chat language so it beats per-message detection until "/language auto".
ALTER TABLE customers ADD COLUMN IF NOT EXISTS language_locked boolean NOT NULL DEFAULT false;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS owner_language_locked boolean NOT NULL DEFAULT false;
