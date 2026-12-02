-- BaatKhata schema for Postgres 16. Matches docs/database-schema.md.
-- Money is integer paise. Ids are uuid, default gen_random_uuid().
-- Timestamps are timestamptz, default now().
-- products.on_hand must equal the sum of stock_ledger.delta for that product.
-- The seed keeps that true; stock changes belong in one transaction with the ledger.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- shops
-- ---------------------------------------------------------------------------

CREATE TABLE shops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  owner_phone text NOT NULL,
  owner_language text NOT NULL DEFAULT 'hi',
  upi_vpa text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shops_owner_language_check CHECK (owner_language IN ('hi', 'hinglish'))
);

-- ---------------------------------------------------------------------------
-- suppliers
-- ---------------------------------------------------------------------------

CREATE TABLE suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL,
  name text NOT NULL,
  lead_time_days integer NOT NULL,
  CONSTRAINT suppliers_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  -- Target for shop-scoped foreign keys. id is already unique.
  CONSTRAINT suppliers_id_shop_unique UNIQUE (id, shop_id),
  CONSTRAINT suppliers_lead_time_days_check CHECK (lead_time_days >= 0)
);

-- ---------------------------------------------------------------------------
-- products
-- ---------------------------------------------------------------------------

CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  sku text NOT NULL,
  name text NOT NULL,
  aliases text[] NOT NULL,
  unit text NOT NULL,
  price_paise integer NOT NULL,
  on_hand numeric NOT NULL,
  safety_days integer NOT NULL,
  embedding vector(1024),
  active boolean NOT NULL DEFAULT true,
  CONSTRAINT products_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  CONSTRAINT products_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
  CONSTRAINT products_supplier_shop_fk FOREIGN KEY (supplier_id, shop_id)
    REFERENCES suppliers (id, shop_id),
  CONSTRAINT products_shop_sku_unique UNIQUE (shop_id, sku),
  CONSTRAINT products_id_shop_unique UNIQUE (id, shop_id),
  CONSTRAINT products_price_paise_check CHECK (price_paise >= 0),
  CONSTRAINT products_on_hand_check CHECK (on_hand >= 0),
  CONSTRAINT products_safety_days_check CHECK (safety_days >= 0),
  CONSTRAINT products_aliases_check CHECK (cardinality(aliases) >= 1)
);

-- ---------------------------------------------------------------------------
-- customers
-- Created only after a message includes a name. No placeholder rows.
-- ---------------------------------------------------------------------------

CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL,
  name text NOT NULL,
  phone text,
  language text NOT NULL,
  CONSTRAINT customers_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  CONSTRAINT customers_id_shop_unique UNIQUE (id, shop_id)
);

-- ---------------------------------------------------------------------------
-- orders
-- status: needs_name, needs_clarification, awaiting_payment_choice,
--         held_for_counter, upi_draft, rejected.
-- A short line is not an order status. Stock moves only on the payment step.
-- ---------------------------------------------------------------------------

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL,
  customer_id uuid,
  status text NOT NULL,
  pay_method text,
  subtotal_paise integer NOT NULL,
  total_paise integer NOT NULL,
  upi_link text,
  input_format text NOT NULL,
  language text,
  raw_text text NOT NULL,
  upload_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT orders_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  CONSTRAINT orders_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT orders_customer_shop_fk FOREIGN KEY (customer_id, shop_id)
    REFERENCES customers (id, shop_id),
  CONSTRAINT orders_id_shop_unique UNIQUE (id, shop_id),
  CONSTRAINT orders_status_check CHECK (status IN (
    'needs_name',
    'needs_clarification',
    'awaiting_payment_choice',
    'held_for_counter',
    'upi_draft',
    'rejected'
  )),
  CONSTRAINT orders_pay_method_check CHECK (
    pay_method IS NULL OR pay_method IN ('counter', 'upi')
  ),
  CONSTRAINT orders_input_format_check CHECK (
    input_format IN ('text', 'voice', 'image')
  ),
  CONSTRAINT orders_totals_check CHECK (
    subtotal_paise >= 0 AND total_paise = subtotal_paise
  ),
  CONSTRAINT orders_upi_link_check CHECK (
    upi_link IS NULL OR status = 'upi_draft'
  )
);

-- ---------------------------------------------------------------------------
-- order_lines
-- decision: accept, part_fill, hold, ask, no_match.
-- product_id is null when decision is ask or no_match.
-- ---------------------------------------------------------------------------

CREATE TABLE order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  product_id uuid,
  raw_phrase text NOT NULL,
  qty numeric NOT NULL,
  fulfilled_qty numeric NOT NULL DEFAULT 0,
  price_paise integer,
  line_total_paise integer,
  match_confidence numeric,
  match_reason text NOT NULL,
  decision text NOT NULL,
  CONSTRAINT order_lines_order_fk FOREIGN KEY (order_id) REFERENCES orders (id),
  CONSTRAINT order_lines_product_fk FOREIGN KEY (product_id) REFERENCES products (id),
  CONSTRAINT order_lines_decision_check CHECK (decision IN (
    'accept',
    'part_fill',
    'hold',
    'ask',
    'no_match'
  )),
  CONSTRAINT order_lines_product_decision_check CHECK (
    (decision IN ('ask', 'no_match') AND product_id IS NULL)
    OR (decision IN ('accept', 'part_fill', 'hold') AND product_id IS NOT NULL)
  ),
  CONSTRAINT order_lines_qty_check CHECK (qty >= 0 AND fulfilled_qty >= 0),
  CONSTRAINT order_lines_price_paise_check CHECK (
    price_paise IS NULL OR price_paise >= 0
  ),
  CONSTRAINT order_lines_line_total_check CHECK (
    line_total_paise IS NULL OR line_total_paise >= 0
  )
);

-- ---------------------------------------------------------------------------
-- stock_ledger
-- Append-only. delta is negative when an order holds goods.
-- ---------------------------------------------------------------------------

CREATE TABLE stock_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL,
  delta numeric NOT NULL,
  reason text NOT NULL,
  order_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_ledger_product_fk FOREIGN KEY (product_id) REFERENCES products (id),
  CONSTRAINT stock_ledger_order_fk FOREIGN KEY (order_id) REFERENCES orders (id),
  CONSTRAINT stock_ledger_reason_check CHECK (
    reason IN ('order_hold', 'seed', 'delivery')
  )
);

-- Append-only. Corrections are new rows, not updates.
CREATE FUNCTION stock_ledger_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'stock_ledger is append-only';
END;
$$;

CREATE TRIGGER stock_ledger_append_only
BEFORE UPDATE OR DELETE ON stock_ledger
FOR EACH ROW
EXECUTE FUNCTION stock_ledger_append_only();

-- At commit, products.on_hand equals sum(stock_ledger.delta).
-- Deferred so one transaction can write the product and the delta in either order.
CREATE FUNCTION products_on_hand_matches_ledger()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  product uuid;
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    product := COALESCE(NEW.id, OLD.id);
  ELSE
    product := COALESCE(NEW.product_id, OLD.product_id);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM products p
    LEFT JOIN stock_ledger l ON l.product_id = p.id
    WHERE p.id = product
    GROUP BY p.id, p.on_hand
    HAVING p.on_hand IS DISTINCT FROM COALESCE(sum(l.delta), 0)
  ) THEN
    RAISE EXCEPTION
      'products.on_hand must equal the sum of stock_ledger.delta for product %',
      product
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER products_on_hand_matches_ledger
AFTER INSERT OR UPDATE OR DELETE ON products
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION products_on_hand_matches_ledger();

CREATE CONSTRAINT TRIGGER stock_ledger_on_hand_matches_ledger
AFTER INSERT OR UPDATE OR DELETE ON stock_ledger
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION products_on_hand_matches_ledger();

-- ---------------------------------------------------------------------------
-- sales_daily
-- is_observed false means the day is missing, not a recorded zero-sale day.
-- Reorder confidence is observed days in the last 7, divided by 7.
-- ---------------------------------------------------------------------------

CREATE TABLE sales_daily (
  shop_id uuid NOT NULL,
  product_id uuid NOT NULL,
  day date NOT NULL,
  qty numeric NOT NULL,
  is_observed boolean NOT NULL,
  PRIMARY KEY (shop_id, product_id, day),
  CONSTRAINT sales_daily_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  CONSTRAINT sales_daily_product_fk FOREIGN KEY (product_id) REFERENCES products (id),
  CONSTRAINT sales_daily_product_shop_fk FOREIGN KEY (product_id, shop_id)
    REFERENCES products (id, shop_id),
  CONSTRAINT sales_daily_qty_check CHECK (qty >= 0)
);

-- ---------------------------------------------------------------------------
-- autonomy_rules
-- supplier_id null means any supplier. Seed one disabled row.
-- ---------------------------------------------------------------------------

CREATE TABLE autonomy_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL,
  supplier_id uuid,
  enabled boolean NOT NULL DEFAULT false,
  max_paise integer NOT NULL,
  min_confidence numeric NOT NULL,
  CONSTRAINT autonomy_rules_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  CONSTRAINT autonomy_rules_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
  CONSTRAINT autonomy_rules_supplier_shop_fk FOREIGN KEY (supplier_id, shop_id)
    REFERENCES suppliers (id, shop_id),
  CONSTRAINT autonomy_rules_max_paise_check CHECK (max_paise >= 0),
  CONSTRAINT autonomy_rules_min_confidence_check CHECK (
    min_confidence >= 0 AND min_confidence <= 1
  )
);

-- One rule per shop and supplier. Null supplier is the single "any supplier" rule.
CREATE UNIQUE INDEX autonomy_rules_shop_supplier_unique
  ON autonomy_rules (shop_id, supplier_id) NULLS NOT DISTINCT;

-- ---------------------------------------------------------------------------
-- reorder_drafts
-- ---------------------------------------------------------------------------

CREATE TABLE reorder_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL,
  product_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  suggested_qty numeric NOT NULL,
  confidence numeric NOT NULL,
  explanation text NOT NULL,
  status text NOT NULL,
  autonomy_rule_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT reorder_drafts_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  CONSTRAINT reorder_drafts_product_fk FOREIGN KEY (product_id) REFERENCES products (id),
  CONSTRAINT reorder_drafts_product_shop_fk FOREIGN KEY (product_id, shop_id)
    REFERENCES products (id, shop_id),
  CONSTRAINT reorder_drafts_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
  CONSTRAINT reorder_drafts_supplier_shop_fk FOREIGN KEY (supplier_id, shop_id)
    REFERENCES suppliers (id, shop_id),
  CONSTRAINT reorder_drafts_rule_fk FOREIGN KEY (autonomy_rule_id)
    REFERENCES autonomy_rules (id),
  CONSTRAINT reorder_drafts_id_shop_unique UNIQUE (id, shop_id),
  CONSTRAINT reorder_drafts_status_check CHECK (status IN (
    'pending_owner',
    'auto_created',
    'rejected',
    'confirmed'
  )),
  CONSTRAINT reorder_drafts_suggested_qty_check CHECK (suggested_qty >= 0),
  CONSTRAINT reorder_drafts_confidence_check CHECK (
    confidence >= 0 AND confidence <= 1
  )
);

-- ---------------------------------------------------------------------------
-- messages
-- ---------------------------------------------------------------------------

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL,
  order_id uuid,
  reorder_id uuid,
  direction text NOT NULL,
  audience text NOT NULL,
  language text,
  body text NOT NULL,
  guard_verdict jsonb,
  blocked boolean NOT NULL DEFAULT false,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messages_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  CONSTRAINT messages_order_fk FOREIGN KEY (order_id) REFERENCES orders (id),
  CONSTRAINT messages_order_shop_fk FOREIGN KEY (order_id, shop_id)
    REFERENCES orders (id, shop_id),
  CONSTRAINT messages_reorder_fk FOREIGN KEY (reorder_id) REFERENCES reorder_drafts (id),
  CONSTRAINT messages_reorder_shop_fk FOREIGN KEY (reorder_id, shop_id)
    REFERENCES reorder_drafts (id, shop_id),
  CONSTRAINT messages_direction_check CHECK (direction IN ('in', 'out')),
  CONSTRAINT messages_audience_check CHECK (audience IN ('customer', 'owner'))
);

-- ---------------------------------------------------------------------------
-- action_log
-- ---------------------------------------------------------------------------

CREATE TABLE action_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL,
  actor text NOT NULL,
  action text NOT NULL,
  detail jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT action_log_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  CONSTRAINT action_log_actor_check CHECK (actor IN ('agent', 'owner'))
);

-- ---------------------------------------------------------------------------
-- Indexes
-- Postgres does not index foreign-key columns. The leading column of an
-- existing unique key is left alone.
-- Cosine distance on products.embedding is <=> (vector_cosine_ops).
-- ---------------------------------------------------------------------------

CREATE INDEX suppliers_shop_id_idx ON suppliers (shop_id);

CREATE INDEX products_supplier_id_idx ON products (supplier_id);
CREATE INDEX products_aliases_idx ON products USING gin (aliases);
CREATE INDEX products_embedding_idx
  ON products USING hnsw (embedding vector_cosine_ops);

CREATE INDEX customers_shop_id_idx ON customers (shop_id);

CREATE INDEX orders_shop_id_idx ON orders (shop_id);
CREATE INDEX orders_customer_id_idx ON orders (customer_id);

CREATE INDEX order_lines_order_id_idx ON order_lines (order_id);
CREATE INDEX order_lines_product_id_idx ON order_lines (product_id);

CREATE INDEX stock_ledger_product_id_idx ON stock_ledger (product_id);
CREATE INDEX stock_ledger_order_id_idx ON stock_ledger (order_id);

CREATE INDEX reorder_drafts_shop_id_idx ON reorder_drafts (shop_id);
CREATE INDEX reorder_drafts_product_id_idx ON reorder_drafts (product_id);
CREATE INDEX reorder_drafts_supplier_id_idx ON reorder_drafts (supplier_id);
CREATE INDEX reorder_drafts_autonomy_rule_id_idx ON reorder_drafts (autonomy_rule_id);

CREATE INDEX messages_shop_audience_created_idx
  ON messages (shop_id, audience, created_at);
CREATE INDEX messages_order_id_idx ON messages (order_id);
CREATE INDEX messages_reorder_id_idx ON messages (reorder_id);

CREATE INDEX action_log_shop_created_idx ON action_log (shop_id, created_at);
