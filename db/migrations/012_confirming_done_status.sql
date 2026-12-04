-- Close-bill chat step: after lines settle, ask "Anything else?" before payment.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN (
  'needs_name',
  'needs_clarification',
  'confirming_done',
  'awaiting_payment_choice',
  'held_for_counter',
  'upi_draft',
  'rejected'
));
