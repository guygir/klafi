CREATE TABLE IF NOT EXISTS kalpi_quote_candidates (
  id TEXT PRIMARY KEY,
  source_url TEXT NOT NULL UNIQUE,
  publisher TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  speaker_name_he TEXT NOT NULL,
  speaker_name_en TEXT NOT NULL DEFAULT '',
  party_id TEXT NOT NULL DEFAULT '',
  original_text TEXT NOT NULL,
  display_text TEXT NOT NULL,
  quote_status TEXT NOT NULL DEFAULT 'exact',
  context_he TEXT NOT NULL DEFAULT '',
  rationale_he TEXT NOT NULL DEFAULT '',
  suggested_rarity TEXT NOT NULL DEFAULT 'Common',
  suggested_scene TEXT NOT NULL DEFAULT '',
  coverage_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewer_notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_kalpi_quote_candidates_status_created
  ON kalpi_quote_candidates (status, created_at DESC);

CREATE TABLE IF NOT EXISTS kalpi_weekly_sets (
  id TEXT PRIMARY KEY,
  name_he TEXT NOT NULL,
  name_en TEXT NOT NULL DEFAULT '',
  order_index INTEGER NOT NULL DEFAULT 10,
  status TEXT NOT NULL DEFAULT 'draft',
  style_preset JSONB NOT NULL DEFAULT '{}'::jsonb,
  pack_weight INTEGER NOT NULL DEFAULT 30,
  rarities JSONB NOT NULL DEFAULT '{"Common":50,"Uncommon":32,"Rare":18}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS kalpi_weekly_set_cards (
  id TEXT PRIMARY KEY,
  set_id TEXT NOT NULL REFERENCES kalpi_weekly_sets(id) ON DELETE CASCADE,
  candidate_id TEXT REFERENCES kalpi_quote_candidates(id) ON DELETE SET NULL,
  display_code TEXT NOT NULL,
  speaker_name_he TEXT NOT NULL,
  speaker_name_en TEXT NOT NULL DEFAULT '',
  party_id TEXT NOT NULL DEFAULT '',
  rarity TEXT NOT NULL DEFAULT 'Common',
  quote_text TEXT NOT NULL,
  quote_status TEXT NOT NULL DEFAULT 'exact',
  source_url TEXT NOT NULL DEFAULT '',
  source_label TEXT NOT NULL DEFAULT '',
  context_he TEXT NOT NULL DEFAULT '',
  art_prompt TEXT NOT NULL DEFAULT '',
  art_url TEXT NOT NULL DEFAULT '',
  art_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  art_status TEXT NOT NULL DEFAULT 'pending',
  card_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kalpi_weekly_set_cards_set_order
  ON kalpi_weekly_set_cards (set_id, card_order ASC);

CREATE TABLE IF NOT EXISTS kalpi_scrape_runs (
  id TEXT PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  sources_fetched INTEGER NOT NULL DEFAULT 0,
  articles_scanned INTEGER NOT NULL DEFAULT 0,
  candidates_inserted INTEGER NOT NULL DEFAULT 0,
  duplicates_skipped INTEGER NOT NULL DEFAULT 0,
  errors JSONB NOT NULL DEFAULT '[]'::jsonb
);
