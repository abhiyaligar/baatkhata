-- Re-base the migration 022 demo sales history onto the current shop week.
--
-- Migration 022 wrote seven days of sales_daily for its 202 SKUs on the FIXED dates 2026-11-25 .. 2026-12-01.
-- Analytics, weekly_sku_sales and the reorder planner all read the 7 days ending at the later of the newest
-- sales_daily day and the shop's today (Asia/Kolkata). Once the calendar moved past 2026-12-01 that window no
-- longer contained the fixed dates, so every new SKU showed 0 units in 7 days and reorder saw no demand.
--
-- This shifts those rows forward so the last day lands on the shop's today. Rows on a day that already has a
-- real sales row (a paid order) keep the real row. Idempotent: only SKUs that still have rows on both
-- 2026-11-25 and 2026-12-01 move, and a shifted SKU no longer has a 2026-11-25 row. On or before 2026-12-01 the
-- shift is zero and nothing changes.
-- Seed SKUs (21) and any non-022 product are not touched.

CREATE TEMP TABLE _rebase_022_sales AS
SELECT sd.shop_id, sd.product_id, sd.day, sd.qty, sd.is_observed,
       ((now() AT TIME ZONE 'Asia/Kolkata')::date - DATE '2026-12-01') AS shift_days
FROM sales_daily sd
WHERE sd.product_id::text LIKE '66666666-%'
  AND sd.day BETWEEN DATE '2026-11-25' AND DATE '2026-12-01'
  AND ((now() AT TIME ZONE 'Asia/Kolkata')::date - DATE '2026-12-01') > 0
  -- Only SKUs still holding the original first and last day. After the shift the first day is later, so a
  -- second run finds nothing to move.
  AND EXISTS (SELECT 1 FROM sales_daily f WHERE f.shop_id = sd.shop_id AND f.product_id = sd.product_id AND f.day = DATE '2026-11-25')
  AND EXISTS (SELECT 1 FROM sales_daily l WHERE l.shop_id = sd.shop_id AND l.product_id = sd.product_id AND l.day = DATE '2026-12-01');

DELETE FROM sales_daily sd
USING _rebase_022_sales r
WHERE sd.shop_id = r.shop_id AND sd.product_id = r.product_id AND sd.day = r.day;

INSERT INTO sales_daily (shop_id, product_id, day, qty, is_observed)
SELECT r.shop_id, r.product_id, r.day + r.shift_days, r.qty, r.is_observed
FROM _rebase_022_sales r
ON CONFLICT (shop_id, product_id, day) DO NOTHING;

DROP TABLE _rebase_022_sales;
