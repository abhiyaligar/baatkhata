-- Counter purchases: stock the owner buys at the counter (a vendor visit, a cash-and-carry run). Saving one raises
-- on_hand through stock_ledger (reason 'counter_purchase'), sets products.cost_paise to the latest unit cost, and
-- either leaves a vendor due (payment 'credit': one vendor_ledger bill) or records bill plus payment (cash or upi).
-- vendor_id is null when the owner typed a supplier name and chose not to add it to the vendor list.
-- vendor_ledger_ids holds the vendor_ledger entries this purchase wrote (empty when there is no vendor).
-- Additive and idempotent.

ALTER TABLE stock_ledger DROP CONSTRAINT IF EXISTS stock_ledger_reason_check;
ALTER TABLE stock_ledger ADD CONSTRAINT stock_ledger_reason_check CHECK (
  reason IN ('order_hold', 'seed', 'delivery', 'owner_adjust', 'order_cancel', 'counter_purchase')
);

CREATE TABLE IF NOT EXISTS counter_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops (id),
  vendor_id uuid REFERENCES suppliers (id),
  supplier_name text NOT NULL,
  payment text NOT NULL,
  total_paise bigint NOT NULL,
  vendor_ledger_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text NOT NULL DEFAULT 'web',
  CONSTRAINT counter_purchases_payment_check CHECK (payment IN ('cash', 'upi', 'credit')),
  CONSTRAINT counter_purchases_total_check CHECK (total_paise >= 0),
  CONSTRAINT counter_purchases_created_by_check CHECK (created_by IN ('web', 'telegram', 'ai'))
);

CREATE INDEX IF NOT EXISTS counter_purchases_shop_created_idx ON counter_purchases (shop_id, created_at DESC);

CREATE TABLE IF NOT EXISTS counter_purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES counter_purchases (id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products (id),
  sku text NOT NULL,
  name text NOT NULL,
  qty numeric NOT NULL,
  unit_cost_paise integer NOT NULL,
  line_total_paise bigint NOT NULL,
  CONSTRAINT counter_purchase_items_qty_check CHECK (qty > 0),
  CONSTRAINT counter_purchase_items_cost_check CHECK (unit_cost_paise >= 0 AND line_total_paise >= 0)
);

CREATE INDEX IF NOT EXISTS counter_purchase_items_purchase_idx ON counter_purchase_items (purchase_id);
