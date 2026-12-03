-- Vendor chat destination for purchase-order messages.
-- Bot tokens stay in the environment. They are not columns.

ALTER TABLE suppliers
  ADD COLUMN IF NOT EXISTS preferred_channel text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS telegram_chat_id text;

ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS suppliers_preferred_channel_check;
ALTER TABLE suppliers ADD CONSTRAINT suppliers_preferred_channel_check
  CHECK (preferred_channel IN ('none', 'whatsapp', 'telegram'));

ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS suppliers_telegram_chat_id_check;
ALTER TABLE suppliers ADD CONSTRAINT suppliers_telegram_chat_id_check
  CHECK (
    telegram_chat_id IS NULL OR telegram_chat_id ~ '^-?[0-9]{1,32}$'
  );
