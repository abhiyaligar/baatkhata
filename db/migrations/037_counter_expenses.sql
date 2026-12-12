-- Counter expenses: what the shop spends to run the counter (tea, transport, electricity, rent, salary, packing,
-- repairs). Not stock purchases and not vendor payables. Actual profit = counter profit (sales - cost of goods)
-- minus these expenses for the same period. spent_on is the shop-local (Asia/Kolkata) day the money was spent.
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops (id),
  amount_paise integer NOT NULL,
  category text NOT NULL,
  note text,
  paid_by text NOT NULL DEFAULT 'cash',
  spent_on date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text NOT NULL DEFAULT 'web',
  CONSTRAINT expenses_amount_check CHECK (amount_paise > 0),
  CONSTRAINT expenses_category_check CHECK (category IN ('tea_snacks', 'transport', 'electricity', 'rent', 'salary', 'packing', 'repairs', 'other')),
  CONSTRAINT expenses_paid_by_check CHECK (paid_by IN ('cash', 'upi')),
  CONSTRAINT expenses_created_by_check CHECK (created_by IN ('web', 'telegram', 'ai'))
);

CREATE INDEX IF NOT EXISTS expenses_shop_spent_on_idx ON expenses (shop_id, spent_on);
