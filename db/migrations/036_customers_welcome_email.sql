-- When the one-time "meet our Telegram bot" welcome email went to this customer.
-- NULL means it has not been sent. Set atomically before sending so a customer gets it once.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS welcome_email_sent_at timestamptz;
