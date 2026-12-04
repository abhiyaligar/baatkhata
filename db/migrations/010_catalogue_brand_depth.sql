-- Catalogue brand depth: real kirana brand names/aliases + substitute groups
-- so OOS holds can suggest in-stock brand alternatives.
-- Alternate SKUs intentionally omit bare staple words (rice/brush/biscuit/atta)
-- so demo lexical matches keep landing on the primary SKU.

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS substitute_group text;

CREATE INDEX IF NOT EXISTS products_substitute_group_idx
  ON products (shop_id, substitute_group)
  WHERE substitute_group IS NOT NULL AND active = true;

-- Enrich primary staples with spoken brand nicknames and display names.
UPDATE products
SET
  name = 'Aashirvaad Atta 5kg',
  aliases = ARRAY[
    'atta',
    'aata',
    'atta 5kg',
    'aata 5 kilo',
    'atta 5 kilo',
    '5kg atta',
    'flour',
    'aashirvaad',
    'aashirvad',
    'ashirvad atta',
    'aashirvaad atta',
    'आटा',
    'आटा 5 किलो',
    'आशीर्वाद आटा'
  ],
  substitute_group = 'atta'
WHERE sku = 'ATTA-5';

UPDATE products
SET
  name = 'India Gate Classic Rice 1kg',
  aliases = ARRAY[
    'rice',
    'rice 1kg',
    'chawal',
    'chawal 1kg',
    'chaawal',
    '1kg rice',
    'india gate',
    'india gate rice',
    'indiagate',
    'चावल',
    'इंडिया गेट'
  ],
  substitute_group = 'rice'
WHERE sku = 'RICE-1';

UPDATE products
SET
  name = 'Tata Sampann Toor Dal 1kg',
  aliases = ARRAY[
    'toor dal',
    'dal',
    'arhar',
    'tuvar dal',
    'tata dal',
    'tata sampann',
    'sampann dal',
    'अरहर',
    'तूर दाल',
    'टाटा दाल'
  ],
  substitute_group = 'dal'
WHERE sku = 'DAL-1';

UPDATE products
SET
  name = 'Fortune Sunflower Oil 1L',
  aliases = ARRAY[
    'sunflower oil',
    'sunflower tel',
    'sun flower oil',
    'fortune oil',
    'fortune sunflower',
    'fortune tel',
    'सूरजमुखी तेल',
    'सूरजमुखी',
    'फॉर्च्यून तेल'
  ],
  substitute_group = 'oil'
WHERE sku = 'OIL-SUN';

UPDATE products
SET
  name = 'Engine Mustard Oil 1L',
  aliases = ARRAY[
    'mustard oil',
    'sarson tel',
    'sarso oil',
    'mustard tel',
    'engine oil mustard',
    'engine sarson',
    'engine tel',
    'सरसों तेल',
    'सरसों',
    'इंजन तेल'
  ],
  substitute_group = 'oil'
WHERE sku = 'OIL-MUST';

UPDATE products
SET
  name = 'Colgate Soft Toothbrush',
  aliases = ARRAY[
    'toothbrush',
    'brush',
    'tooth brush',
    'brushes',
    'colgate brush',
    'colgate toothbrush',
    'टूथब्रश',
    'ब्रश',
    'कोलगेट ब्रश'
  ],
  substitute_group = 'brush'
WHERE sku = 'BRUSH';

UPDATE products
SET
  name = 'Amul Taaza milk 1L',
  aliases = ARRAY[
    'milk',
    'doodh',
    'amul milk',
    'amul taaza',
    'amul doodh',
    'milk packet',
    'milk pack',
    '1 litre milk',
    'litre milk',
    'दूध',
    'अमूल दूध',
    'अमूल ताजा',
    'दूध पैकेट'
  ],
  substitute_group = 'milk'
WHERE sku = 'MILK-1L';

UPDATE products
SET
  aliases = ARRAY[
    'parle g',
    'parle-g',
    'parleg',
    'parle',
    'biscuit',
    'biscuits',
    'parle g biscuit',
    'glucose biscuit',
    'बिस्किट',
    'पार्ले जी'
  ],
  substitute_group = 'biscuit'
WHERE sku = 'BISCUIT';

UPDATE products
SET
  aliases = ARRAY[
    'lux',
    'lux soap',
    'sabun lux',
    'soap',
    'sabun',
    'साबुन',
    'लक्स'
  ],
  substitute_group = 'soap'
WHERE sku = 'SOAP-LUX';

UPDATE products
SET
  aliases = ARRAY[
    'Maggi 12 wala box',
    'maggi 12',
    'maggi',
    'maggi noodles',
    'मैगी 12',
    'मैगी'
  ],
  substitute_group = 'noodles'
WHERE sku = 'MAGGI-12';

UPDATE products
SET substitute_group = 'toothpaste'
WHERE sku = 'COLGATE-RED';

-- In-stock brand alternatives (brand-specific aliases only — no bare staple words).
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
  active,
  substitute_group
)
SELECT
  v.id,
  '11111111-1111-4111-8111-111111111111',
  (
    SELECT id
    FROM suppliers
    WHERE shop_id = '11111111-1111-4111-8111-111111111111'
    ORDER BY id
    LIMIT 1
  ),
  v.sku,
  v.name,
  v.aliases,
  v.unit,
  v.price_paise,
  v.on_hand,
  v.safety_days,
  NULL,
  true,
  v.substitute_group
FROM (
  VALUES
    (
      '33333333-3333-4333-8333-33333333330c'::uuid,
      'RICE-DAAWAT',
      'Daawat Traditional Basmati 1kg',
      ARRAY['daawat', 'dawat rice', 'daawat rice', 'daawat basmati', 'दावत', 'दावत चावल']::text[],
      'kg',
      7500,
      10,
      4,
      'rice'
    ),
    (
      '33333333-3333-4333-8333-33333333330d'::uuid,
      'BRUSH-ORALB',
      'Oral-B CrissCross Toothbrush',
      ARRAY['oral b', 'oral-b', 'oralb', 'oral b brush', 'oral-b toothbrush', 'ओरल बी', 'ओरल बी ब्रश']::text[],
      'pcs',
      3500,
      15,
      7,
      'brush'
    ),
    (
      '33333333-3333-4333-8333-33333333330e'::uuid,
      'ATTA-FORTUNE',
      'Fortune Chakki Fresh Atta 5kg',
      ARRAY['fortune atta', 'fortune chakki', 'fortune flour', 'फॉर्च्यून आटा']::text[],
      'bag',
      24000,
      8,
      5,
      'atta'
    ),
    (
      '33333333-3333-4333-8333-33333333330f'::uuid,
      'SOAP-DOVE',
      'Dove Beauty Bar',
      ARRAY['dove', 'dove soap', 'dove sabun', 'डव', 'डव साबुन']::text[],
      'pcs',
      4500,
      10,
      3,
      'soap'
    ),
    (
      '33333333-3333-4333-8333-333333333310'::uuid,
      'MILK-MD',
      'Mother Dairy Milk 1L',
      ARRAY['mother dairy', 'mother dairy milk', 'md milk', 'मदर डेयरी', 'मदर डेयरी दूध']::text[],
      'packet',
      5800,
      18,
      3,
      'milk'
    ),
    (
      '33333333-3333-4333-8333-333333333311'::uuid,
      'BISCUIT-GD',
      'Britannia Good Day',
      ARRAY['good day', 'goodday', 'britannia good day', 'britannia biscuit', 'गुड डे', 'ब्रिटानिया']::text[],
      'pcs',
      2000,
      20,
      3,
      'biscuit'
    ),
    (
      '33333333-3333-4333-8333-333333333312'::uuid,
      'NOODLES-YIPPEE',
      'Sunfeast Yippee 12-pack',
      ARRAY['yippee', 'yippe', 'sunfeast yippee', 'yippee noodles', 'यिप्पी', 'सनफीस्ट यिप्पी']::text[],
      'box',
      4500,
      12,
      3,
      'noodles'
    ),
    (
      '33333333-3333-4333-8333-333333333313'::uuid,
      'DAL-MTR',
      'MTR Toor Dal 1kg',
      ARRAY['mtr dal', 'mtr toor', 'mtr toor dal', 'एमटीआर दाल', 'एम टी आर दाल']::text[],
      'kg',
      9500,
      6,
      3,
      'dal'
    )
) AS v(id, sku, name, aliases, unit, price_paise, on_hand, safety_days, substitute_group)
WHERE EXISTS (
  SELECT 1 FROM shops WHERE id = '11111111-1111-4111-8111-111111111111'
)
AND EXISTS (
  SELECT 1
  FROM suppliers
  WHERE shop_id = '11111111-1111-4111-8111-111111111111'
)
AND NOT EXISTS (
  SELECT 1
  FROM products p
  WHERE p.shop_id = '11111111-1111-4111-8111-111111111111'
    AND p.sku = v.sku
);

-- Seed ledger for newly inserted brand alts (skip if already present).
INSERT INTO stock_ledger (id, product_id, delta, reason)
SELECT v.ledger_id, p.id, v.delta, 'seed'
FROM (
  VALUES
    ('44444444-4444-4444-8444-44444444440c'::uuid, 'RICE-DAAWAT', 10),
    ('44444444-4444-4444-8444-44444444440d'::uuid, 'BRUSH-ORALB', 15),
    ('44444444-4444-4444-8444-44444444440e'::uuid, 'ATTA-FORTUNE', 8),
    ('44444444-4444-4444-8444-44444444440f'::uuid, 'SOAP-DOVE', 10),
    ('44444444-4444-4444-8444-444444444410'::uuid, 'MILK-MD', 18),
    ('44444444-4444-4444-8444-444444444411'::uuid, 'BISCUIT-GD', 20),
    ('44444444-4444-4444-8444-444444444412'::uuid, 'NOODLES-YIPPEE', 12),
    ('44444444-4444-4444-8444-444444444413'::uuid, 'DAL-MTR', 6)
) AS v(ledger_id, sku, delta)
JOIN products p ON p.sku = v.sku AND p.shop_id = '11111111-1111-4111-8111-111111111111'
WHERE NOT EXISTS (SELECT 1 FROM stock_ledger sl WHERE sl.id = v.ledger_id);

-- Light sales history so shelf math stays defined for new SKUs (observed avg 1/day).
INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
SELECT
  p.shop_id,
  p.id,
  d.day,
  1,
  true
FROM products p
CROSS JOIN (
  SELECT generate_series(
    DATE '2026-11-25',
    DATE '2026-12-01',
    INTERVAL '1 day'
  )::date AS day
) d
WHERE p.shop_id = '11111111-1111-4111-8111-111111111111'
  AND p.sku IN (
    'RICE-DAAWAT',
    'BRUSH-ORALB',
    'ATTA-FORTUNE',
    'SOAP-DOVE',
    'MILK-MD',
    'BISCUIT-GD',
    'NOODLES-YIPPEE',
    'DAL-MTR'
  )
ON CONFLICT DO NOTHING;
