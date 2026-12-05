-- Proactive daily brief: per-shop settings and a per-day send log.
-- The log primary key (shop_id, brief_day) is what makes the in-process scheduler send at most once per
-- shop per Asia/Kolkata day, across restarts and multiple instances. The send channel is not stored here:
-- the brief goes to the owner's saved channel in shop_channels (Owner > Channels).
-- Additive only.

CREATE TABLE IF NOT EXISTS shop_daily_brief_settings (
  shop_id uuid PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  send_time text NOT NULL DEFAULT '08:00' CHECK (send_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shop_daily_brief_log (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  brief_day date NOT NULL,
  status text NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'no_channel')),
  channel text,
  error text,
  attempts integer NOT NULL DEFAULT 1,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  PRIMARY KEY (shop_id, brief_day)
);
