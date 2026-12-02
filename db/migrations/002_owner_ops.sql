-- Vendor contact fields, a delivered purchase status, and which bot the owner selected.
-- Bot tokens are environment variables. They are not columns.

ALTER TABLE suppliers
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

ALTER TABLE reorder_drafts DROP CONSTRAINT IF EXISTS reorder_drafts_status_check;
ALTER TABLE reorder_drafts ADD CONSTRAINT reorder_drafts_status_check CHECK (status IN (
  'pending_owner',
  'auto_created',
  'rejected',
  'confirmed',
  'delivered'
));

CREATE TABLE IF NOT EXISTS shop_channels (
  shop_id uuid PRIMARY KEY,
  channel text NOT NULL DEFAULT 'none',
  telegram_chat_id text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shop_channels_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  CONSTRAINT shop_channels_channel_check CHECK (channel IN ('none', 'whatsapp', 'telegram')),
  CONSTRAINT shop_channels_chat_id_check CHECK (
    telegram_chat_id IS NULL OR telegram_chat_id ~ '^-?[0-9]{1,32}$'
  )
);
