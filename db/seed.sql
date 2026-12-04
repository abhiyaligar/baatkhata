-- BaatKhata kirana seed. Apply with psql after db/migrations/001_init.sql.
-- Fixed ids so other branches can join on them. Embeddings stay null.
-- products.on_hand equals the sum of stock_ledger.delta (reason seed).
-- Sales window is the 7 days ending 2026-12-01 (2026-11-25 through 2026-12-01).
-- SOAP-LUX is observed only on 2026-11-25 and 2026-11-26.

BEGIN;

INSERT INTO shops (id, name, owner_phone, owner_language, upi_vpa)
VALUES (
  '11111111-1111-4111-8111-111111111111',
  'BaatKhata Kirana',
  '919800000000',
  'hi',
  'shop@upi'
);

INSERT INTO suppliers (id, shop_id, name, lead_time_days)
VALUES (
  '22222222-2222-4222-8222-222222222222',
  '11111111-1111-4111-8111-111111111111',
  'Sharma Wholesale',
  2
);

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
) VALUES
  (
    '33333333-3333-4333-8333-333333333301',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'MAGGI-12',
    'Maggi 12-pack',
    ARRAY['Maggi 12 wala box', 'maggi 12', 'maggi', 'maggie', 'maggi noodles', 'nestle maggi', 'maggi masala', 'मैगी 12', 'मैगी', 'ಮ್ಯಾಗಿ'],
    'box',
    4800,
    20,
    3,
    NULL,
    true,
    'noodles'
  ),
  (
    '33333333-3333-4333-8333-333333333302',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'COLGATE-RED',
    'Colgate Red 200g',
    ARRAY['colgate lal', 'colgate red', 'colgate', 'toothpaste', 'लाल कोलगेट', 'ಕಾಲ್ಗೇಟ್'],
    'pcs',
    5500,
    30,
    4,
    NULL,
    true,
    'toothpaste'
  ),
  (
    '33333333-3333-4333-8333-333333333303',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'ATTA-5',
    'Aashirvaad Atta 5kg',
    ARRAY['atta', 'aata', 'atta 5kg', 'aata 5 kilo', 'atta 5 kilo', '5kg atta', 'flour', 'wheat flour', 'gehun atta', 'aashirvaad', 'aashirvad', 'ashirvad atta', 'aashirvaad atta', 'आटा', 'आटा 5 किलो', 'आशीर्वाद आटा', 'ಆಟಾ', 'ಆಟ್ಟಾ'],
    'bag',
    25000,
    12,
    5,
    NULL,
    true,
    'atta'
  ),
  (
    '33333333-3333-4333-8333-333333333304',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'OIL-SUN',
    'Fortune Sunflower Oil 1L',
    ARRAY['sunflower oil', 'sunflower tel', 'sun flower oil', 'fortune oil', 'fortune sunflower', 'fortune tel', 'सूरजमुखी तेल', 'सूरजमुखी', 'फॉर्च्यून तेल', 'ಸೂರ್ಯಕಾಂತಿ ಎಣ್ಣೆ', 'ಸನ್‌ಫ್ಲವರ್ ಆಯಿಲ್'],
    'bottle',
    14000,
    8,
    3,
    NULL,
    true,
    'oil'
  ),
  (
    '33333333-3333-4333-8333-333333333305',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'OIL-MUST',
    'Engine Mustard Oil 1L',
    ARRAY['mustard oil', 'sarson tel', 'sarso oil', 'sarso tel', 'mustard tel', 'engine oil mustard', 'engine sarson', 'engine tel', 'सरसों तेल', 'सरसों', 'इंजन तेल', 'ಸಾಸಿವೆ ಎಣ್ಣೆ'],
    'bottle',
    15000,
    8,
    3,
    NULL,
    true,
    'oil'
  ),
  (
    '33333333-3333-4333-8333-333333333306',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'BRUSH',
    'Colgate Soft Toothbrush',
    ARRAY['toothbrush', 'brush', 'tooth brush', 'brushes', 'colgate brush', 'colgate toothbrush', 'टूथब्रश', 'ब्रश', 'कोलगेट ब्रश', 'ಟೂತ್‌ಬ್ರಶ್'],
    'pcs',
    2500,
    3,
    7,
    NULL,
    true,
    'brush'
  ),
  (
    '33333333-3333-4333-8333-333333333307',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'RICE-1',
    'India Gate Classic Rice 1kg',
    ARRAY['rice', 'rice 1kg', 'chawal', 'chawal 1kg', 'chaawal', 'chaval', 'akki', '1kg rice', 'india gate', 'india gate rice', 'indiagate', 'चावल', 'इंडिया गेट', 'ಅಕ್ಕಿ'],
    'kg',
    6000,
    0,
    4,
    NULL,
    true,
    'rice'
  ),
  (
    '33333333-3333-4333-8333-333333333308',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'DAL-1',
    'Tata Sampann Toor Dal 1kg',
    ARRAY['toor dal', 'dal', 'arhar', 'tuvar dal', 'thuvar dal', 'tata dal', 'tata sampann', 'sampann dal', 'अरहर', 'तूर दाल', 'टाटा दाल', 'ತೊಗರಿ ಬೇಳೆ'],
    'kg',
    9000,
    4,
    3,
    NULL,
    true,
    'dal'
  ),
  (
    '33333333-3333-4333-8333-333333333309',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'BISCUIT',
    'Parle-G',
    ARRAY['parle g', 'parle-g', 'parleg', 'parle', 'parleji', 'biscuit', 'biscuits', 'parle g biscuit', 'glucose biscuit', 'बिस्किट', 'पार्ले जी', 'ಬಿಸ್ಕೆಟ್'],
    'pcs',
    1000,
    2,
    3,
    NULL,
    true,
    'biscuit'
  ),
  (
    '33333333-3333-4333-8333-33333333330a',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'SOAP-LUX',
    'Lux soap',
    ARRAY['lux', 'lux soap', 'sabun lux', 'soap', 'sabun', 'saboon', 'saboonu', 'साबुन', 'लक्स', 'ಸಾಬೂನು', 'ಸೋಪ್'],
    'pcs',
    4000,
    12,
    3,
    NULL,
    true,
    'soap'
  ),
  (
    '33333333-3333-4333-8333-33333333330b',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'MILK-1L',
    'Amul Taaza milk 1L',
    ARRAY['milk', 'doodh', 'dudh', 'haalu', 'haal', 'amul milk', 'amul taaza', 'amul doodh', 'amul', 'milk packet', 'milk pack', '1 litre milk', 'litre milk', 'दूध', 'अमूल दूध', 'अमूल ताजा', 'दूध पैकेट', 'ಹಾಲು'],
    'packet',
    6000,
    24,
    3,
    NULL,
    true,
    'milk'
  ),
  (
    '33333333-3333-4333-8333-33333333330c',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'RICE-DAAWAT',
    'Daawat Traditional Basmati 1kg',
    ARRAY['daawat', 'dawat', 'dawat rice', 'daawat rice', 'daawat basmati', 'दावत', 'दावत चावल'],
    'kg',
    7500,
    10,
    4,
    NULL,
    true,
    'rice'
  ),
  (
    '33333333-3333-4333-8333-33333333330d',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'BRUSH-ORALB',
    'Oral-B CrissCross Toothbrush',
    ARRAY['oral b', 'oral-b', 'oralb', 'oral b brush', 'oral-b toothbrush', 'ओरल बी', 'ओरल बी ब्रश'],
    'pcs',
    3500,
    15,
    7,
    NULL,
    true,
    'brush'
  ),
  (
    '33333333-3333-4333-8333-33333333330e',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'ATTA-FORTUNE',
    'Fortune Chakki Fresh Atta 5kg',
    ARRAY['fortune atta', 'fortune chakki', 'fortune flour', 'fortune aata', 'फॉर्च्यून आटा'],
    'bag',
    24000,
    8,
    5,
    NULL,
    true,
    'atta'
  ),
  (
    '33333333-3333-4333-8333-33333333330f',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'SOAP-DOVE',
    'Dove Beauty Bar',
    ARRAY['dove', 'dove soap', 'dove sabun', 'dove beauty', 'डव', 'डव साबुन'],
    'pcs',
    4500,
    10,
    3,
    NULL,
    true,
    'soap'
  ),
  (
    '33333333-3333-4333-8333-333333333310',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'MILK-MD',
    'Mother Dairy Milk 1L',
    ARRAY['mother dairy', 'mother dairy milk', 'md milk', 'md doodh', 'मदर डेयरी', 'मदर डेयरी दूध'],
    'packet',
    5800,
    18,
    3,
    NULL,
    true,
    'milk'
  ),
  (
    '33333333-3333-4333-8333-333333333311',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'BISCUIT-GD',
    'Britannia Good Day',
    ARRAY['good day', 'goodday', 'britannia good day', 'britannia biscuit', 'britannia', 'गुड डे', 'ब्रिटानिया'],
    'pcs',
    2000,
    20,
    3,
    NULL,
    true,
    'biscuit'
  ),
  (
    '33333333-3333-4333-8333-333333333312',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'NOODLES-YIPPEE',
    'Sunfeast Yippee 12-pack',
    ARRAY['yippee', 'yippe', 'sunfeast yippee', 'yippee noodles', 'यिप्पी', 'सनफीस्ट यिप्पी'],
    'box',
    4500,
    12,
    3,
    NULL,
    true,
    'noodles'
  ),
  (
    '33333333-3333-4333-8333-333333333313',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'DAL-MTR',
    'MTR Toor Dal 1kg',
    ARRAY['mtr dal', 'mtr toor', 'mtr toor dal', 'mtr', 'एमटीआर दाल', 'एम टी आर दाल'],
    'kg',
    9500,
    6,
    3,
    NULL,
    true,
    'dal'
  ),
  (
    '33333333-3333-4333-8333-333333333314',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'SUGAR-1',
    'Madhur Sugar 1kg',
    ARRAY['sugar', 'chini', 'cheeni', 'sakkare', 'sakkre', 'madhur', 'madhur sugar', 'madhur chini', '1kg sugar', 'चीनी', 'शक्कर', 'मधुर चीनी', 'ಸಕ್ಕರೆ'],
    'kg',
    5500,
    15,
    4,
    NULL,
    true,
    'sugar'
  ),
  (
    '33333333-3333-4333-8333-333333333315',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'TEA-TATA',
    'Tata Tea Gold 250g',
    ARRAY['tea', 'chai', 'chaha', 'chaya', 'tata tea', 'tata chai', 'tea powder', 'chai patti', 'चाय', 'टाटा चाय', 'चहा', 'ಚಹಾ', 'ಟಾಟಾ ಟೀ'],
    'pcs',
    12000,
    10,
    5,
    NULL,
    true,
    'tea'
  );

-- One ledger row per product. delta is the seeded on_hand, including 0 for rice.
INSERT INTO stock_ledger (id, product_id, delta, reason)
VALUES
  ('44444444-4444-4444-8444-444444444401', '33333333-3333-4333-8333-333333333301', 20, 'seed'),
  ('44444444-4444-4444-8444-444444444402', '33333333-3333-4333-8333-333333333302', 30, 'seed'),
  ('44444444-4444-4444-8444-444444444403', '33333333-3333-4333-8333-333333333303', 12, 'seed'),
  ('44444444-4444-4444-8444-444444444404', '33333333-3333-4333-8333-333333333304', 8, 'seed'),
  ('44444444-4444-4444-8444-444444444405', '33333333-3333-4333-8333-333333333305', 8, 'seed'),
  ('44444444-4444-4444-8444-444444444406', '33333333-3333-4333-8333-333333333306', 3, 'seed'),
  ('44444444-4444-4444-8444-444444444407', '33333333-3333-4333-8333-333333333307', 0, 'seed'),
  ('44444444-4444-4444-8444-444444444408', '33333333-3333-4333-8333-333333333308', 4, 'seed'),
  ('44444444-4444-4444-8444-444444444409', '33333333-3333-4333-8333-333333333309', 2, 'seed'),
  ('44444444-4444-4444-8444-44444444440a', '33333333-3333-4333-8333-33333333330a', 12, 'seed'),
  ('44444444-4444-4444-8444-44444444440b', '33333333-3333-4333-8333-33333333330b', 24, 'seed'),
  ('44444444-4444-4444-8444-44444444440c', '33333333-3333-4333-8333-33333333330c', 10, 'seed'),
  ('44444444-4444-4444-8444-44444444440d', '33333333-3333-4333-8333-33333333330d', 15, 'seed'),
  ('44444444-4444-4444-8444-44444444440e', '33333333-3333-4333-8333-33333333330e', 8, 'seed'),
  ('44444444-4444-4444-8444-44444444440f', '33333333-3333-4333-8333-33333333330f', 10, 'seed'),
  ('44444444-4444-4444-8444-444444444410', '33333333-3333-4333-8333-333333333310', 18, 'seed'),
  ('44444444-4444-4444-8444-444444444411', '33333333-3333-4333-8333-333333333311', 20, 'seed'),
  ('44444444-4444-4444-8444-444444444412', '33333333-3333-4333-8333-333333333312', 12, 'seed'),
  ('44444444-4444-4444-8444-444444444413', '33333333-3333-4333-8333-333333333313', 6, 'seed'),
  ('44444444-4444-4444-8444-444444444414', '33333333-3333-4333-8333-333333333314', 15, 'seed'),
  ('44444444-4444-4444-8444-444444444415', '33333333-3333-4333-8333-333333333315', 10, 'seed');

INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
SELECT
  p.shop_id,
  p.id,
  d.day,
  CASE
    WHEN p.sku IN ('BRUSH', 'BISCUIT') THEN 2
    WHEN p.sku = 'SOAP-LUX' AND d.day IN (DATE '2026-11-25', DATE '2026-11-26') THEN 1
    WHEN p.sku = 'SOAP-LUX' THEN 0
    ELSE 1
  END AS qty,
  CASE
    WHEN p.sku = 'SOAP-LUX' AND d.day NOT IN (DATE '2026-11-25', DATE '2026-11-26') THEN false
    ELSE true
  END AS is_observed
FROM products p
CROSS JOIN (
  SELECT generate_series(
    DATE '2026-11-25',
    DATE '2026-12-01',
    INTERVAL '1 day'
  )::date AS day
) d
WHERE p.shop_id = '11111111-1111-4111-8111-111111111111';

INSERT INTO autonomy_rules (
  id,
  shop_id,
  supplier_id,
  enabled,
  max_paise,
  min_confidence
) VALUES (
  '55555555-5555-4555-8555-555555555555',
  '11111111-1111-4111-8111-111111111111',
  NULL,
  false,
  20000,
  0.9
);

DO $$
DECLARE
  bad integer;
BEGIN
  IF (SELECT count(*) FROM shops) <> 1 THEN
    RAISE EXCEPTION 'expected exactly one shop';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM shops
    WHERE id = '11111111-1111-4111-8111-111111111111'
      AND name = 'BaatKhata Kirana'
      AND owner_phone = '919800000000'
      AND owner_language = 'hi'
      AND upi_vpa = 'shop@upi'
  ) THEN
    RAISE EXCEPTION 'shop row does not match the fixed seed';
  END IF;

  IF (SELECT count(*) FROM suppliers) <> 1 THEN
    RAISE EXCEPTION 'expected exactly one supplier';
  END IF;

  IF (SELECT count(*) FROM products) <> 21 THEN
    RAISE EXCEPTION 'expected 21 products';
  END IF;

  IF EXISTS (SELECT 1 FROM products WHERE embedding IS NOT NULL) THEN
    RAISE EXCEPTION 'embeddings must stay null';
  END IF;

  SELECT count(*) INTO bad
  FROM products p
  LEFT JOIN (
    SELECT product_id, sum(delta) AS delta
    FROM stock_ledger
    GROUP BY product_id
  ) ledger ON ledger.product_id = p.id
  WHERE p.on_hand IS DISTINCT FROM COALESCE(ledger.delta, 0);

  IF bad <> 0 THEN
    RAISE EXCEPTION 'on_hand does not match stock_ledger for % products', bad;
  END IF;

  IF (SELECT count(*) FROM sales_daily) <> 147 THEN
    RAISE EXCEPTION 'expected 147 sales_daily rows (21 products x 7 days)';
  END IF;

  IF (SELECT min(day) FROM sales_daily) <> DATE '2026-11-25'
     OR (SELECT max(day) FROM sales_daily) <> DATE '2026-12-01' THEN
    RAISE EXCEPTION 'sales window must be 2026-11-25 through 2026-12-01';
  END IF;

  IF (
    SELECT count(*)
    FROM sales_daily s
    JOIN products p ON p.id = s.product_id
    WHERE p.sku = 'BRUSH' AND s.qty = 2 AND s.is_observed
  ) <> 7 THEN
    RAISE EXCEPTION 'BRUSH must be qty 2 and observed on all 7 days';
  END IF;

  IF (
    SELECT count(*)
    FROM sales_daily s
    JOIN products p ON p.id = s.product_id
    WHERE p.sku = 'BISCUIT' AND s.qty = 2 AND s.is_observed
  ) <> 7 THEN
    RAISE EXCEPTION 'BISCUIT must be qty 2 and observed on all 7 days';
  END IF;

  IF (
    SELECT count(*)
    FROM sales_daily s
    JOIN products p ON p.id = s.product_id
    WHERE p.sku = 'SOAP-LUX' AND s.qty = 1 AND s.is_observed
  ) <> 2 THEN
    RAISE EXCEPTION 'SOAP-LUX must have 2 observed days at qty 1';
  END IF;

  IF (
    SELECT count(*)
    FROM sales_daily s
    JOIN products p ON p.id = s.product_id
    WHERE p.sku = 'SOAP-LUX' AND s.qty = 0 AND NOT s.is_observed
  ) <> 5 THEN
    RAISE EXCEPTION 'SOAP-LUX must have 5 missing days at qty 0';
  END IF;

  IF (
    SELECT count(*)
    FROM sales_daily s
    JOIN products p ON p.id = s.product_id
    WHERE p.sku NOT IN ('BRUSH', 'BISCUIT', 'SOAP-LUX')
      AND s.qty = 1
      AND s.is_observed
  ) <> 126 THEN
    RAISE EXCEPTION 'other SKUs must be qty 1 and observed on all 7 days';
  END IF;

  IF (
    SELECT count(*)
    FROM autonomy_rules
    WHERE id = '55555555-5555-4555-8555-555555555555'
      AND shop_id = '11111111-1111-4111-8111-111111111111'
      AND supplier_id IS NULL
      AND enabled = false
      AND max_paise = 20000
      AND min_confidence = 0.9
  ) <> 1 THEN
    RAISE EXCEPTION 'autonomy rule does not match the fixed seed';
  END IF;

  IF (SELECT count(*) FROM customers) <> 0
     OR (SELECT count(*) FROM orders) <> 0
     OR (SELECT count(*) FROM reorder_drafts) <> 0
     OR (SELECT count(*) FROM messages) <> 0 THEN
    RAISE EXCEPTION 'seed must not invent customers, orders, drafts, or messages';
  END IF;
END $$;

COMMIT;
