-- Customer choice of pickup or delivery on an order.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS fulfillment text NOT NULL DEFAULT 'pickup',
  ADD COLUMN IF NOT EXISTS delivery_note text;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_fulfillment_check;
ALTER TABLE orders ADD CONSTRAINT orders_fulfillment_check
  CHECK (fulfillment IN ('pickup', 'delivery'));
