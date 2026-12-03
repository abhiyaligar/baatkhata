-- Allow owner desk stock edits (Catalogue AI / product update) to use a distinct ledger reason.

ALTER TABLE stock_ledger DROP CONSTRAINT IF EXISTS stock_ledger_reason_check;
ALTER TABLE stock_ledger ADD CONSTRAINT stock_ledger_reason_check CHECK (
  reason IN ('order_hold', 'seed', 'delivery', 'owner_adjust')
);
