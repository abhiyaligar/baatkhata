-- Shop profile fields and an owner PIN hash that overrides the OWNER_PIN login check once set.
ALTER TABLE shops
  ADD COLUMN IF NOT EXISTS hours text,
  ADD COLUMN IF NOT EXISTS gst_number text,
  ADD COLUMN IF NOT EXISTS owner_pin_hash text;
