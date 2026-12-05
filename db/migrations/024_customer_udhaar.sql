-- Udhaar: a customer credit ledger (what a customer owes the shop).
-- Not related to stock_ledger. Append-only: a mistake is undone by a reversing entry (reversed_of), never an edit.
-- Balance owed = sum(sign * amount_paise). credit adds (sign 1), payment subtracts (sign -1), adjustment is either.
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS customer_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops (id),
  customer_id uuid NOT NULL REFERENCES customers (id),
  order_id uuid REFERENCES orders (id),
  kind text NOT NULL,
  sign smallint NOT NULL,
  amount_paise integer NOT NULL,
  method text,
  note text,
  created_by text NOT NULL,
  reversed_of uuid REFERENCES customer_ledger (id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT customer_ledger_kind_check CHECK (kind IN ('credit', 'payment', 'adjustment')),
  CONSTRAINT customer_ledger_amount_check CHECK (amount_paise > 0),
  CONSTRAINT customer_ledger_method_check CHECK (method IS NULL OR method IN ('cash', 'upi')),
  CONSTRAINT customer_ledger_created_by_check CHECK (created_by IN ('owner', 'agent')),
  CONSTRAINT customer_ledger_sign_check CHECK (
    (kind = 'credit' AND sign = 1) OR (kind = 'payment' AND sign = -1) OR (kind = 'adjustment' AND sign IN (-1, 1))
  )
);

CREATE INDEX IF NOT EXISTS customer_ledger_customer_idx ON customer_ledger (shop_id, customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_ledger_order_idx ON customer_ledger (order_id) WHERE order_id IS NOT NULL;
-- An entry can be reversed once.
CREATE UNIQUE INDEX IF NOT EXISTS customer_ledger_reversed_of_uniq ON customer_ledger (reversed_of) WHERE reversed_of IS NOT NULL;
-- One credit and one payment entry per order.
CREATE UNIQUE INDEX IF NOT EXISTS customer_ledger_order_kind_uniq ON customer_ledger (order_id, kind)
  WHERE order_id IS NOT NULL AND kind IN ('credit', 'payment');

CREATE OR REPLACE FUNCTION customer_ledger_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'customer_ledger is append-only: add a reversing entry instead';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS customer_ledger_append_only ON customer_ledger;
CREATE TRIGGER customer_ledger_append_only
  BEFORE UPDATE OR DELETE ON customer_ledger
  FOR EACH ROW EXECUTE FUNCTION customer_ledger_append_only();

-- Order status on_credit (copied from 015, plus on_credit).
-- Operational notes: DROP/ADD CONSTRAINT takes an ACCESS EXCLUSIVE lock on orders and re-validates every row,
-- so run it in a quiet period on a large table. The list below must match the latest status list: if another
-- migration changes orders_status_check before this one runs, merge its statuses here first.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN (
  'needs_name',
  'needs_clarification',
  'confirming_done',
  'awaiting_payment_choice',
  'held_for_counter',
  'upi_draft',
  'confirmed',
  'paid',
  'on_credit',
  'cancelled',
  'rejected'
));

-- The append-only trigger means these demo rows can never be deleted later. They are only inserted where
-- migration 022 created the demo.customerNNN@baatkhata.invalid customers (a demo environment), never elsewhere.
-- Demo udhaar for 25 of the 100 demo customers from migration 022 (skipped when they do not exist).
-- Net balance per customer is Rs 50 to Rs 2500. Every third customer also has a part payment already.
-- Entries are dated 3 to 75 days back so the aging filters have data. Guarded so a re-run adds nothing.
INSERT INTO customer_ledger (shop_id, customer_id, kind, sign, amount_paise, method, note, created_by, created_at)
SELECT c.shop_id, c.id, 'credit', 1,
       (n.target_rs + CASE WHEN n.i % 3 = 0 THEN 200 ELSE 0 END) * 100,
       NULL, 'Demo udhaar (sample data)', 'owner', clock_timestamp() - make_interval(days => n.i * 3)
FROM (
  SELECT i, 50 + ((i * 937) % 2451) AS target_rs FROM generate_series(1, 25) AS i
) n
JOIN customers c ON c.email = 'demo.customer' || lpad(n.i::text, 3, '0') || '@baatkhata.invalid'
WHERE NOT EXISTS (SELECT 1 FROM customer_ledger l WHERE l.customer_id = c.id AND l.note = 'Demo udhaar (sample data)');

INSERT INTO customer_ledger (shop_id, customer_id, kind, sign, amount_paise, method, note, created_by, created_at)
SELECT c.shop_id, c.id, 'payment', -1, 200 * 100, 'cash', 'Demo part payment (sample data)', 'owner',
       clock_timestamp() - make_interval(days => n.i * 3 - 1)
FROM generate_series(1, 25) AS n(i)
JOIN customers c ON c.email = 'demo.customer' || lpad(n.i::text, 3, '0') || '@baatkhata.invalid'
WHERE n.i % 3 = 0
  AND EXISTS (SELECT 1 FROM customer_ledger l WHERE l.customer_id = c.id AND l.note = 'Demo udhaar (sample data)')
  AND NOT EXISTS (SELECT 1 FROM customer_ledger l WHERE l.customer_id = c.id AND l.note = 'Demo part payment (sample data)');
