-- Placeholder costs so margin tools work on SKUs that never had a cost set.
-- Sets cost_paise = round(price_paise * 0.85) only where cost_paise IS NULL (never overwrites an owner-set cost),
-- marks those rows with cost_is_placeholder = true, and writes one action_log note per shop.
-- The flag is cleared by lib/products.ts whenever the owner saves a cost. Idempotent: a second run finds no
-- NULL costs, so it changes and logs nothing. Additive only. On a fresh database this runs before the seed
-- (no products yet), so scripts/seed.ts and the PGlite test harness apply it again after the seed.

ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_is_placeholder boolean NOT NULL DEFAULT false;

WITH filled AS (
  UPDATE products
  SET cost_paise = round(price_paise * 0.85)::integer, cost_is_placeholder = true
  WHERE cost_paise IS NULL AND price_paise IS NOT NULL
  RETURNING shop_id, sku
)
INSERT INTO action_log (shop_id, actor, action, detail)
SELECT shop_id, 'agent', 'placeholder_costs_set',
       jsonb_build_object('note', 'placeholder cost (85% of price)', 'count', count(*), 'skus', jsonb_agg(sku ORDER BY sku))
FROM filled
GROUP BY shop_id;
