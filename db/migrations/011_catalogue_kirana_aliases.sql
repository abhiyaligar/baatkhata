-- Kirana speech alias depth (Hinglish / Kannada / common staples).
-- After 010 brand depth: deepen primary aliases so spoken variants land on the
-- right SKU and do not collide with brand alts. Add sugar + tea staples.
-- Does not revive QA junk (reaffirms 008 retirements).

-- Primary staples: spoken nicknames + script forms. Bare staple words stay on
-- primaries only (brand alts keep brand-specific aliases).
UPDATE products
SET aliases = ARRAY[
  'milk',
  'doodh',
  'dudh',
  'haalu',
  'haal',
  'amul milk',
  'amul taaza',
  'amul doodh',
  'amul',
  'milk packet',
  'milk pack',
  '1 litre milk',
  'litre milk',
  'दूध',
  'अमूल दूध',
  'अमूल ताजा',
  'दूध पैकेट',
  'ಹಾಲು'
]
WHERE sku = 'MILK-1L';

UPDATE products
SET aliases = ARRAY[
  'atta',
  'aata',
  'atta 5kg',
  'aata 5 kilo',
  'atta 5 kilo',
  '5kg atta',
  'flour',
  'wheat flour',
  'gehun atta',
  'aashirvaad',
  'aashirvad',
  'ashirvad atta',
  'aashirvaad atta',
  'आटा',
  'आटा 5 किलो',
  'आशीर्वाद आटा',
  'ಆಟಾ',
  'ಆಟ್ಟಾ'
]
WHERE sku = 'ATTA-5';

UPDATE products
SET aliases = ARRAY[
  'rice',
  'rice 1kg',
  'chawal',
  'chawal 1kg',
  'chaawal',
  'chaval',
  'akki',
  '1kg rice',
  'india gate',
  'india gate rice',
  'indiagate',
  'चावल',
  'इंडिया गेट',
  'ಅಕ್ಕಿ'
]
WHERE sku = 'RICE-1';

UPDATE products
SET aliases = ARRAY[
  'sunflower oil',
  'sunflower tel',
  'sun flower oil',
  'fortune oil',
  'fortune sunflower',
  'fortune tel',
  'सूरजमुखी तेल',
  'सूरजमुखी',
  'फॉर्च्यून तेल',
  'ಸೂರ್ಯಕಾಂತಿ ಎಣ್ಣೆ',
  'ಸನ್‌ಫ್ಲವರ್ ಆಯಿಲ್'
]
WHERE sku = 'OIL-SUN';

UPDATE products
SET aliases = ARRAY[
  'mustard oil',
  'sarson tel',
  'sarso oil',
  'sarso tel',
  'mustard tel',
  'engine oil mustard',
  'engine sarson',
  'engine tel',
  'सरसों तेल',
  'सरसों',
  'इंजन तेल',
  'ಸಾಸಿವೆ ಎಣ್ಣೆ'
]
WHERE sku = 'OIL-MUST';

UPDATE products
SET aliases = ARRAY[
  'lux',
  'lux soap',
  'sabun lux',
  'soap',
  'sabun',
  'saboon',
  'saboonu',
  'साबुन',
  'लक्स',
  'ಸಾಬೂನು',
  'ಸೋಪ್'
]
WHERE sku = 'SOAP-LUX';

UPDATE products
SET aliases = ARRAY[
  'Maggi 12 wala box',
  'maggi 12',
  'maggi',
  'maggie',
  'maggi noodles',
  'nestle maggi',
  'maggi masala',
  'मैगी 12',
  'मैगी',
  'ಮ್ಯಾಗಿ'
]
WHERE sku = 'MAGGI-12';

UPDATE products
SET aliases = ARRAY[
  'parle g',
  'parle-g',
  'parleg',
  'parle',
  'parleji',
  'biscuit',
  'biscuits',
  'parle g biscuit',
  'glucose biscuit',
  'बिस्किट',
  'पार्ले जी',
  'ಬಿಸ್ಕೆಟ್'
]
WHERE sku = 'BISCUIT';

UPDATE products
SET aliases = ARRAY[
  'toothbrush',
  'brush',
  'tooth brush',
  'brushes',
  'colgate brush',
  'colgate toothbrush',
  'टूथब्रश',
  'ब्रश',
  'कोलगेट ब्रश',
  'ಟೂತ್‌ಬ್ರಶ್'
]
WHERE sku = 'BRUSH';

UPDATE products
SET aliases = ARRAY[
  'toor dal',
  'dal',
  'arhar',
  'tuvar dal',
  'thuvar dal',
  'tata dal',
  'tata sampann',
  'sampann dal',
  'अरहर',
  'तूर दाल',
  'टाटा दाल',
  'ತೊಗರಿ ಬೇಳೆ'
]
WHERE sku = 'DAL-1';

UPDATE products
SET aliases = ARRAY[
  'colgate lal',
  'colgate red',
  'colgate',
  'toothpaste',
  'लाल कोलगेट',
  'ಕಾಲ್ಗೇಟ್'
]
WHERE sku = 'COLGATE-RED';

-- Brand alts: deepen brand nicknames only (still no bare rice/milk/soap/…).
UPDATE products
SET aliases = ARRAY[
  'daawat',
  'dawat',
  'dawat rice',
  'daawat rice',
  'daawat basmati',
  'दावत',
  'दावत चावल'
]
WHERE sku = 'RICE-DAAWAT';

UPDATE products
SET aliases = ARRAY[
  'mother dairy',
  'mother dairy milk',
  'md milk',
  'md doodh',
  'मदर डेयरी',
  'मदर डेयरी दूध'
]
WHERE sku = 'MILK-MD';

UPDATE products
SET aliases = ARRAY[
  'dove',
  'dove soap',
  'dove sabun',
  'dove beauty',
  'डव',
  'डव साबुन'
]
WHERE sku = 'SOAP-DOVE';

UPDATE products
SET aliases = ARRAY[
  'fortune atta',
  'fortune chakki',
  'fortune flour',
  'fortune aata',
  'फॉर्च्यून आटा'
]
WHERE sku = 'ATTA-FORTUNE';

UPDATE products
SET aliases = ARRAY[
  'yippee',
  'yippe',
  'sunfeast yippee',
  'yippee noodles',
  'यिप्पी',
  'सनफीस्ट यिप्पी'
]
WHERE sku = 'NOODLES-YIPPEE';

UPDATE products
SET aliases = ARRAY[
  'good day',
  'goodday',
  'britannia good day',
  'britannia biscuit',
  'britannia',
  'गुड डे',
  'ब्रिटानिया'
]
WHERE sku = 'BISCUIT-GD';

UPDATE products
SET aliases = ARRAY[
  'oral b',
  'oral-b',
  'oralb',
  'oral b brush',
  'oral-b toothbrush',
  'ओरल बी',
  'ओरल बी ब्रश'
]
WHERE sku = 'BRUSH-ORALB';

UPDATE products
SET aliases = ARRAY[
  'mtr dal',
  'mtr toor',
  'mtr toor dal',
  'mtr',
  'एमटीआर दाल',
  'एम टी आर दाल'
]
WHERE sku = 'DAL-MTR';

-- New staples: sugar + tea (common kirana speech).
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
      '33333333-3333-4333-8333-333333333314'::uuid,
      'SUGAR-1',
      'Madhur Sugar 1kg',
      ARRAY[
        'sugar',
        'chini',
        'cheeni',
        'sakkare',
        'sakkre',
        'madhur',
        'madhur sugar',
        'madhur chini',
        '1kg sugar',
        'चीनी',
        'शक्कर',
        'मधुर चीनी',
        'ಸಕ್ಕರೆ'
      ]::text[],
      'kg',
      5500,
      15,
      4,
      'sugar'
    ),
    (
      '33333333-3333-4333-8333-333333333315'::uuid,
      'TEA-TATA',
      'Tata Tea Gold 250g',
      ARRAY[
        'tea',
        'chai',
        'chaha',
        'chaya',
        'tata tea',
        'tata chai',
        'tea powder',
        'chai patti',
        'चाय',
        'टाटा चाय',
        'चहा',
        'ಚಹಾ',
        'ಟಾಟಾ ಟೀ'
      ]::text[],
      'pcs',
      12000,
      10,
      5,
      'tea'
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

INSERT INTO stock_ledger (id, product_id, delta, reason)
SELECT v.ledger_id, p.id, v.delta, 'seed'
FROM (
  VALUES
    ('44444444-4444-4444-8444-444444444414'::uuid, 'SUGAR-1', 15),
    ('44444444-4444-4444-8444-444444444415'::uuid, 'TEA-TATA', 10)
) AS v(ledger_id, sku, delta)
JOIN products p ON p.sku = v.sku AND p.shop_id = '11111111-1111-4111-8111-111111111111'
WHERE NOT EXISTS (SELECT 1 FROM stock_ledger sl WHERE sl.id = v.ledger_id);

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
  AND p.sku IN ('SUGAR-1', 'TEA-TATA')
ON CONFLICT DO NOTHING;

-- Keep QA / live-probe junk retired (do not revive).
UPDATE products
SET active = false
WHERE active = true
  AND (
    sku IN (
      'QA-TEST-PIN-001',
      'QA-LIVE-TATA-SALT-3510',
      'TATA-SALT-LIVE-77',
      'PARLE-G-LIVE-FIX-700',
      'PARLE-G-QA-01',
      'PARLE-G-QA-IMG-03',
      'PARLE-G-QA-TXT-04',
      'PARLE-G-QA-TXT-05',
      'PARLE-G-QA-TXT-06',
      'BRIT-GOODDAY-LIVE-09',
      'BRIT-GOODDAY-LIVE-10',
      'BRIT-GOODDAY-LIVE-11',
      'BRIT-GOODDAY-LIVE-12',
      'SUNFEAST-DARK-FANTASY-01'
    )
    OR sku LIKE 'QA-%'
    OR sku LIKE '%-QA-%'
    OR sku LIKE 'PARLE-G-QA-%'
    OR sku LIKE 'BRIT-GOODDAY-LIVE-%'
  );
