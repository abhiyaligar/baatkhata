-- Autonomy: optional daily cap on auto-created reorder cost, and per-SKU rules.
ALTER TABLE autonomy_rules
  ADD COLUMN IF NOT EXISTS daily_cap_paise bigint;

ALTER TABLE autonomy_rules DROP CONSTRAINT IF EXISTS autonomy_rules_daily_cap_check;
ALTER TABLE autonomy_rules ADD CONSTRAINT autonomy_rules_daily_cap_check
  CHECK (daily_cap_paise IS NULL OR daily_cap_paise >= 0);

CREATE TABLE IF NOT EXISTS autonomy_sku_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops (id),
  product_id uuid NOT NULL,
  blocked boolean NOT NULL DEFAULT false,
  max_paise bigint,
  CONSTRAINT autonomy_sku_rules_product_fk FOREIGN KEY (product_id, shop_id)
    REFERENCES products (id, shop_id),
  CONSTRAINT autonomy_sku_rules_unique UNIQUE (shop_id, product_id),
  CONSTRAINT autonomy_sku_rules_max_check CHECK (max_paise IS NULL OR max_paise >= 0)
);
