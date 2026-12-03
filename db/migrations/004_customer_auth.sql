-- Customer email/password auth and private chat threads.
-- Existing name-only customer rows stay valid (email null). Web accounts require email.
-- Telegram/WhatsApp peers map onto customers via telegram_chat_id / whatsapp_remote_id.

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS password_hash text,
  ADD COLUMN IF NOT EXISTS telegram_chat_id text,
  ADD COLUMN IF NOT EXISTS whatsapp_remote_id text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_email_check;
ALTER TABLE customers ADD CONSTRAINT customers_email_check CHECK (
  email IS NULL OR email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
);

ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_password_hash_check;
ALTER TABLE customers ADD CONSTRAINT customers_password_hash_check CHECK (
  (email IS NULL AND password_hash IS NULL)
  OR (email IS NOT NULL AND password_hash IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS customers_shop_email_unique
  ON customers (shop_id, lower(email))
  WHERE email IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS customers_shop_telegram_unique
  ON customers (shop_id, telegram_chat_id)
  WHERE telegram_chat_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS customers_shop_whatsapp_unique
  ON customers (shop_id, whatsapp_remote_id)
  WHERE whatsapp_remote_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- chat_threads
-- One customer may have many tabs/threads. Bot peers get one thread each.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS chat_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  title text NOT NULL DEFAULT 'Chat',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_threads_shop_fk FOREIGN KEY (shop_id) REFERENCES shops (id),
  CONSTRAINT chat_threads_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT chat_threads_customer_shop_fk FOREIGN KEY (customer_id, shop_id)
    REFERENCES customers (id, shop_id),
  CONSTRAINT chat_threads_id_shop_unique UNIQUE (id, shop_id),
  CONSTRAINT chat_threads_id_customer_unique UNIQUE (id, customer_id),
  CONSTRAINT chat_threads_title_check CHECK (char_length(trim(title)) >= 1)
);

CREATE INDEX IF NOT EXISTS chat_threads_customer_updated_idx
  ON chat_threads (customer_id, updated_at DESC);

-- ---------------------------------------------------------------------------
-- messages: scope customer audience rows to a customer + thread
-- ---------------------------------------------------------------------------

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS customer_id uuid,
  ADD COLUMN IF NOT EXISTS chat_thread_id uuid;

ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_customer_fk;
ALTER TABLE messages ADD CONSTRAINT messages_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers (id);

ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_customer_shop_fk;
ALTER TABLE messages ADD CONSTRAINT messages_customer_shop_fk
  FOREIGN KEY (customer_id, shop_id) REFERENCES customers (id, shop_id);

ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_chat_thread_fk;
ALTER TABLE messages ADD CONSTRAINT messages_chat_thread_fk
  FOREIGN KEY (chat_thread_id) REFERENCES chat_threads (id);

ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_chat_thread_shop_fk;
ALTER TABLE messages ADD CONSTRAINT messages_chat_thread_shop_fk
  FOREIGN KEY (chat_thread_id, shop_id) REFERENCES chat_threads (id, shop_id);

ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_chat_thread_customer_fk;
ALTER TABLE messages ADD CONSTRAINT messages_chat_thread_customer_fk
  FOREIGN KEY (chat_thread_id, customer_id) REFERENCES chat_threads (id, customer_id);

ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_customer_thread_audience_check;
ALTER TABLE messages ADD CONSTRAINT messages_customer_thread_audience_check CHECK (
  audience <> 'customer'
  OR (customer_id IS NOT NULL AND chat_thread_id IS NOT NULL)
  OR (customer_id IS NULL AND chat_thread_id IS NULL)
);

CREATE INDEX IF NOT EXISTS messages_customer_thread_created_idx
  ON messages (customer_id, chat_thread_id, created_at);

-- Orders created from an authenticated web session or bot peer also carry the thread.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS chat_thread_id uuid;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_chat_thread_fk;
ALTER TABLE orders ADD CONSTRAINT orders_chat_thread_fk
  FOREIGN KEY (chat_thread_id) REFERENCES chat_threads (id);

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_chat_thread_shop_fk;
ALTER TABLE orders ADD CONSTRAINT orders_chat_thread_shop_fk
  FOREIGN KEY (chat_thread_id, shop_id) REFERENCES chat_threads (id, shop_id);

CREATE INDEX IF NOT EXISTS orders_chat_thread_id_idx ON orders (chat_thread_id);
