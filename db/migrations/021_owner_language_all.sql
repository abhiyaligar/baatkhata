-- Owner chat language now accepts every reply language the bot supports
-- (English, Tamil, Tanglish, Telugu, Telgish, Malayalam, Malayalish in addition to
-- Hindi, Hinglish, Kannada, Kanglish). customers.language is free text and needs no change.

ALTER TABLE shops DROP CONSTRAINT IF EXISTS shops_owner_language_check;
ALTER TABLE shops ADD CONSTRAINT shops_owner_language_check
  CHECK (owner_language IN ('hi', 'hinglish', 'en', 'kn', 'kanglish', 'ta', 'tanglish', 'te', 'telgish', 'ml', 'malayalish'));
