-- Owner Overview layout: ordered list of card ids chosen by the owner, stored per shop.
-- NULL means "use the default layout".
ALTER TABLE shops ADD COLUMN IF NOT EXISTS overview_layout jsonb NULL;
