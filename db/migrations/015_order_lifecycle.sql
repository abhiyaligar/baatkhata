-- Owner order actions: confirm, mark paid, cancel, and expiry of orders stuck at "Choose payment".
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
  'cancelled',
  'rejected'
));

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS payment_reminded_at timestamptz;

-- Cancelling an order that already held stock returns the goods through the ledger.
ALTER TABLE stock_ledger DROP CONSTRAINT IF EXISTS stock_ledger_reason_check;
ALTER TABLE stock_ledger ADD CONSTRAINT stock_ledger_reason_check CHECK (
  reason IN ('order_hold', 'seed', 'delivery', 'owner_adjust', 'order_cancel')
);
