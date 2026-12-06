-- Which Telegram bot the owner's chat id belongs to. A chat id from the owner bot only works with the owner bot
-- token, so the daily brief and owner notes must send through that bot. Existing rows keep the customer bot.
ALTER TABLE shop_channels
  ADD COLUMN IF NOT EXISTS telegram_bot text NOT NULL DEFAULT 'user' CHECK (telegram_bot IN ('user', 'owner'));
