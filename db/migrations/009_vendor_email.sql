-- Vendor email for purchase-order drafts (Telegram and/or email; not SMS).
-- Resend secrets stay in the environment. They are not columns.

ALTER TABLE suppliers
  ADD COLUMN IF NOT EXISTS email text;

ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS suppliers_email_check;
ALTER TABLE suppliers ADD CONSTRAINT suppliers_email_check
  CHECK (
    email IS NULL OR email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
  );

ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS suppliers_preferred_channel_check;
ALTER TABLE suppliers ADD CONSTRAINT suppliers_preferred_channel_check
  CHECK (preferred_channel IN ('none', 'whatsapp', 'telegram', 'email'));
