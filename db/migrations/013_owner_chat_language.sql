-- Expand shop owner_language to the same chat preference set used by Owner AI
-- (Hindi, Hinglish, Kannada, Kanglish). Counter customers already store language
-- as free text on customers.language.

ALTER TABLE shops DROP CONSTRAINT IF EXISTS shops_owner_language_check;
ALTER TABLE shops ADD CONSTRAINT shops_owner_language_check
  CHECK (owner_language IN ('hi', 'hinglish', 'kn', 'kanglish'));
