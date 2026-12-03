-- Add a milk staple so "one pack milk" / doodh resolve to dairy, not Maggi/pins via "pack".
-- Lexical aliases carry matching; embedding may stay null until the next seed encode.
-- Also expose bare "maggi" so pack-stripped "one pack maggi" still hits Maggi lexically.

UPDATE products
SET aliases = ARRAY['Maggi 12 wala box', 'maggi 12', 'maggi', 'मैगी 12', 'मैगी']
WHERE sku = 'MAGGI-12';

INSERT INTO products (
  id,
  shop_id,
  supplier_id,
  sku,
  name,
  aliases,
  unit,
  price_paise,
  on_hand,
  safety_days,
  embedding,
  active
)
SELECT
  '33333333-3333-4333-8333-33333333330b',
  s.id,
  sup.id,
  'MILK-1L',
  'Amul Taaza milk 1L',
  ARRAY['milk', 'doodh', 'amul milk', 'milk packet', 'milk pack', 'दूध', 'अमूल दूध'],
  'packet',
  6000,
  24,
  3,
  NULL,
  true
FROM shops s
JOIN suppliers sup ON sup.shop_id = s.id
WHERE s.id = '11111111-1111-4111-8111-111111111111'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.shop_id = s.id AND p.sku = 'MILK-1L'
  )
ORDER BY sup.id
LIMIT 1;

INSERT INTO stock_ledger (id, product_id, delta, reason)
SELECT
  '44444444-4444-4444-8444-44444444440b',
  p.id,
  24,
  'seed'
FROM products p
WHERE p.sku = 'MILK-1L'
  AND p.id = '33333333-3333-4333-8333-33333333330b'
  AND NOT EXISTS (
    SELECT 1 FROM stock_ledger sl WHERE sl.id = '44444444-4444-4444-8444-44444444440b'
  );
