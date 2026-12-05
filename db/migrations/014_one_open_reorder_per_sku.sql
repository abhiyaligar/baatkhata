-- One open reorder draft per SKU.
-- Open = pending_owner or auto_created. Collapse existing duplicates first, keeping the
-- newest draft per (shop_id, product_id), larger suggested_qty on a tie. The rest are
-- marked rejected (cancelled) so history stays and the partial unique index can be built.

UPDATE reorder_drafts d
SET status = 'rejected', resolved_at = COALESCE(d.resolved_at, now())
WHERE d.status IN ('pending_owner', 'auto_created')
  AND d.id <> (
    SELECT k.id
    FROM reorder_drafts k
    WHERE k.shop_id = d.shop_id
      AND k.product_id = d.product_id
      AND k.status IN ('pending_owner', 'auto_created')
    ORDER BY k.created_at DESC, k.suggested_qty DESC, k.id DESC
    LIMIT 1
  );

CREATE UNIQUE INDEX IF NOT EXISTS reorder_drafts_one_open_per_sku
  ON reorder_drafts (shop_id, product_id)
  WHERE status IN ('pending_owner', 'auto_created');

-- Password reset: emailed one-time tokens (hash only, short expiry, single use).
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS password_reset_tokens_hash_unique
  ON password_reset_tokens (token_hash);
CREATE INDEX IF NOT EXISTS password_reset_tokens_customer_idx
  ON password_reset_tokens (customer_id);
