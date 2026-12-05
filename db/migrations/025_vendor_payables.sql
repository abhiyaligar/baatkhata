-- Vendor payables: a vendor credit ledger (what the shop owes a vendor). Vendors are the suppliers table.
-- Not related to stock_ledger or customer_ledger. Append-only: a mistake is undone by a reversing entry
-- (reversed_of), never an edit. Balance owed = sum(sign * amount_paise): bill adds (sign 1), payment subtracts
-- (sign -1), adjustment is either. A negative balance means the shop paid in advance.
-- Additive and idempotent.

ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS credit_days integer;
ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS suppliers_credit_days_check;
ALTER TABLE suppliers ADD CONSTRAINT suppliers_credit_days_check CHECK (credit_days IS NULL OR (credit_days >= 0 AND credit_days <= 365));

CREATE TABLE IF NOT EXISTS vendor_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops (id),
  vendor_id uuid NOT NULL REFERENCES suppliers (id),
  reorder_id uuid REFERENCES reorder_drafts (id),
  kind text NOT NULL,
  sign smallint NOT NULL,
  amount_paise integer NOT NULL,
  method text,
  reference text,
  due_date date,
  note text,
  created_by text NOT NULL,
  reversed_of uuid REFERENCES vendor_ledger (id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT vendor_ledger_kind_check CHECK (kind IN ('bill', 'payment', 'adjustment')),
  CONSTRAINT vendor_ledger_amount_check CHECK (amount_paise > 0),
  CONSTRAINT vendor_ledger_method_check CHECK (method IS NULL OR method IN ('cash', 'upi', 'bank', 'cheque')),
  CONSTRAINT vendor_ledger_created_by_check CHECK (created_by IN ('owner', 'agent')),
  CONSTRAINT vendor_ledger_due_date_check CHECK (due_date IS NULL OR kind = 'bill'),
  CONSTRAINT vendor_ledger_sign_check CHECK (
    (kind = 'bill' AND sign = 1) OR (kind = 'payment' AND sign = -1) OR (kind = 'adjustment' AND sign IN (-1, 1))
  )
);

CREATE INDEX IF NOT EXISTS vendor_ledger_vendor_idx ON vendor_ledger (shop_id, vendor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vendor_ledger_reorder_idx ON vendor_ledger (reorder_id) WHERE reorder_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS vendor_ledger_due_idx ON vendor_ledger (shop_id, due_date) WHERE kind = 'bill';
-- An entry can be reversed once.
CREATE UNIQUE INDEX IF NOT EXISTS vendor_ledger_reversed_of_uniq ON vendor_ledger (reversed_of) WHERE reversed_of IS NOT NULL;

CREATE OR REPLACE FUNCTION vendor_ledger_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'vendor_ledger is append-only: add a reversing entry instead';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS vendor_ledger_append_only ON vendor_ledger;
CREATE TRIGGER vendor_ledger_append_only
  BEFORE UPDATE OR DELETE ON vendor_ledger
  FOR EACH ROW EXECUTE FUNCTION vendor_ledger_append_only();

-- The append-only trigger means these demo rows can never be deleted later. They are only inserted where
-- migration 022 created the demo vendors (a demo environment), never elsewhere.
-- Demo payables for 34 of the 100 demo vendors (every third one, in id order). Skipped when they do not exist.
-- One bill of Rs 500 to Rs 15000 each, in four rotating states: paid, partly paid, due (not yet late) and overdue.
-- Every third billed vendor also has a second, recent bill. Guarded by the DEMO bill_no so a re-run adds nothing.
WITH demo AS (
  SELECT s.id, s.shop_id, (row_number() OVER (ORDER BY s.id))::int AS n
  FROM suppliers s
  WHERE s.notes = 'Demo vendor (catalogue expansion)'
    AND s.id::text LIKE '77777777-7777-4777-8777-%'
), picked AS (
  SELECT id, shop_id, n, ((n - 1) / 3)::int AS k FROM demo WHERE (n - 1) % 3 = 0
), plan AS (
  SELECT id, shop_id, n, k, k % 4 AS state,
         (500 + ((k * 1237 + 311) % 14501)) AS bill_rs,
         CASE k % 4 WHEN 0 THEN 12 WHEN 1 THEN 20 WHEN 2 THEN 6 ELSE 55 + (k % 15) END AS bill_days_ago,
         CASE WHEN k % 2 = 0 THEN 15 ELSE 30 END AS credit
  FROM picked
)
INSERT INTO vendor_ledger (shop_id, vendor_id, kind, sign, amount_paise, reference, due_date, note, created_by, created_at)
SELECT p.shop_id, p.id, 'bill', 1, p.bill_rs * 100, 'DEMO-' || lpad(p.n::text, 3, '0') || '-1',
       (current_date - p.bill_days_ago + p.credit), 'Demo bill (sample data)', 'owner',
       clock_timestamp() - make_interval(days => p.bill_days_ago)
FROM plan p
WHERE NOT EXISTS (SELECT 1 FROM vendor_ledger l WHERE l.vendor_id = p.id AND l.reference = 'DEMO-' || lpad(p.n::text, 3, '0') || '-1');

WITH demo AS (
  SELECT s.id, s.shop_id, (row_number() OVER (ORDER BY s.id))::int AS n
  FROM suppliers s
  WHERE s.notes = 'Demo vendor (catalogue expansion)'
    AND s.id::text LIKE '77777777-7777-4777-8777-%'
), picked AS (
  SELECT id, shop_id, n, ((n - 1) / 3)::int AS k FROM demo WHERE (n - 1) % 3 = 0 AND ((n - 1) / 3) % 3 = 0
)
INSERT INTO vendor_ledger (shop_id, vendor_id, kind, sign, amount_paise, reference, due_date, note, created_by, created_at)
SELECT p.shop_id, p.id, 'bill', 1, (500 + ((p.k * 733 + 97) % 6001)) * 100, 'DEMO-' || lpad(p.n::text, 3, '0') || '-2',
       current_date - 2 + 30, 'Demo bill (sample data)', 'owner', clock_timestamp() - make_interval(days => 2)
FROM picked p
WHERE EXISTS (SELECT 1 FROM vendor_ledger l WHERE l.vendor_id = p.id AND l.reference = 'DEMO-' || lpad(p.n::text, 3, '0') || '-1')
  AND NOT EXISTS (SELECT 1 FROM vendor_ledger l WHERE l.vendor_id = p.id AND l.reference = 'DEMO-' || lpad(p.n::text, 3, '0') || '-2');

-- Payments: state 0 pays the first bill in full (UPI or bank), state 1 pays 40 percent of it (cash or cheque).
INSERT INTO vendor_ledger (shop_id, vendor_id, kind, sign, amount_paise, method, reference, note, created_by, created_at)
SELECT b.shop_id, b.vendor_id, 'payment', -1,
       CASE WHEN ((p.k % 4) = 0) THEN b.amount_paise ELSE (b.amount_paise * 40 / 100 / 100) * 100 + 100 END,
       CASE WHEN (p.k % 4) = 0 THEN (CASE WHEN p.k % 8 = 0 THEN 'upi' ELSE 'bank' END) ELSE (CASE WHEN p.k % 8 = 1 THEN 'cash' ELSE 'cheque' END) END,
       'DEMO-PAY-' || lpad(p.n::text, 3, '0'), 'Demo payment (sample data)', 'owner', clock_timestamp() - make_interval(days => 1)
FROM (
  SELECT s.id, (row_number() OVER (ORDER BY s.id))::int AS n
  FROM suppliers s
  WHERE s.notes = 'Demo vendor (catalogue expansion)' AND s.id::text LIKE '77777777-7777-4777-8777-%'
) d
CROSS JOIN LATERAL (SELECT d.id, d.n, ((d.n - 1) / 3)::int AS k) p
JOIN vendor_ledger b ON b.vendor_id = d.id AND b.reference = 'DEMO-' || lpad(d.n::text, 3, '0') || '-1'
WHERE (d.n - 1) % 3 = 0 AND ((d.n - 1) / 3) % 4 IN (0, 1)
  AND NOT EXISTS (SELECT 1 FROM vendor_ledger l WHERE l.vendor_id = d.id AND l.reference = 'DEMO-PAY-' || lpad(d.n::text, 3, '0'));
