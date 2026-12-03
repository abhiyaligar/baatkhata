-- Catalogue quality: richer staple aliases + retire Owner-QA junk SKUs.
-- Lexical matching uses aliases first; inactive rows drop out of match/shop lists.
-- Known live collisions: QA-TEST-PIN-001 ("pins"/"pack") and Parle-G Glucose duplicates.

-- Staples: milk, atta, rice, oils, biscuits, soap
UPDATE products
SET aliases = ARRAY[
  'milk',
  'doodh',
  'amul milk',
  'amul taaza',
  'milk packet',
  'milk pack',
  '1 litre milk',
  'litre milk',
  'दूध',
  'अमूल दूध',
  'दूध पैकेट'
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
  'आटा',
  'आटा 5 किलो'
]
WHERE sku = 'ATTA-5';

UPDATE products
SET aliases = ARRAY[
  'rice',
  'rice 1kg',
  'chawal',
  'chawal 1kg',
  'chaawal',
  '1kg rice',
  'चावल'
]
WHERE sku = 'RICE-1';

UPDATE products
SET aliases = ARRAY[
  'sunflower oil',
  'sunflower tel',
  'sun flower oil',
  'सूरजमुखी तेल',
  'सूरजमुखी'
]
WHERE sku = 'OIL-SUN';

UPDATE products
SET aliases = ARRAY[
  'mustard oil',
  'sarson tel',
  'sarso oil',
  'mustard tel',
  'सरसों तेल',
  'सरसों'
]
WHERE sku = 'OIL-MUST';

UPDATE products
SET aliases = ARRAY[
  'parle g',
  'parle-g',
  'parleg',
  'parle',
  'biscuit',
  'biscuits',
  'parle g biscuit',
  'बिस्किट',
  'पार्ले जी'
]
WHERE sku = 'BISCUIT';

UPDATE products
SET aliases = ARRAY[
  'lux',
  'lux soap',
  'sabun lux',
  'soap',
  'sabun',
  'साबुन',
  'लक्स'
]
WHERE sku = 'SOAP-LUX';

-- Retire Owner QA / live probe junk that steals matches (pins, Glucose, duplicate cookies).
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
