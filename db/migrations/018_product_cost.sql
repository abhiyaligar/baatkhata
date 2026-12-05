-- Optional unit cost, so analytics can show margin where the owner has set it.
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS cost_paise integer;

ALTER TABLE products DROP CONSTRAINT IF EXISTS products_cost_paise_check;
ALTER TABLE products ADD CONSTRAINT products_cost_paise_check
  CHECK (cost_paise IS NULL OR cost_paise >= 0);
