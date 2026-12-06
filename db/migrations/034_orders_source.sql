-- Where each order came from, for the Analytics "Orders by channel" chart.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'unknown';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_source_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_source_check
      CHECK (source IN ('web', 'telegram', 'whatsapp', 'owner', 'unknown'));
  END IF;
END $$;

-- Backfill: bot orders carry payload.channel on their inbound message (set by bot-inbound).
-- Older orders with no tagged message stay 'unknown' (web and bot cannot be told apart for them).
UPDATE orders o
SET source = m.channel
FROM (
  SELECT DISTINCT ON (order_id) order_id, payload->>'channel' AS channel
  FROM messages
  WHERE order_id IS NOT NULL AND payload->>'channel' IN ('telegram', 'whatsapp')
  ORDER BY order_id, created_at
) m
WHERE o.id = m.order_id AND o.source = 'unknown';
