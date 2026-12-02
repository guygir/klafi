-- One article often carries several good quotes: a candidate is unique per
-- (source URL, quote text), not per URL.
ALTER TABLE kalpi_quote_candidates DROP CONSTRAINT IF EXISTS kalpi_quote_candidates_source_url_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_kalpi_quote_candidates_url_text
  ON kalpi_quote_candidates (source_url, display_text);

-- "quote" (a line) or "moment" (a notable event carried by a line said in it).
ALTER TABLE kalpi_quote_candidates ADD COLUMN IF NOT EXISTS card_kind TEXT NOT NULL DEFAULT 'quote';
ALTER TABLE kalpi_weekly_set_cards ADD COLUMN IF NOT EXISTS card_kind TEXT NOT NULL DEFAULT 'quote';
