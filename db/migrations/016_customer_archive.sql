-- Customers directory: hide test accounts (archive) and merge duplicates by phone.
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS merged_into uuid;

ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_merged_into_fk;
ALTER TABLE customers ADD CONSTRAINT customers_merged_into_fk
  FOREIGN KEY (merged_into) REFERENCES customers (id);

CREATE INDEX IF NOT EXISTS customers_shop_phone_idx ON customers (shop_id, phone) WHERE phone IS NOT NULL;
